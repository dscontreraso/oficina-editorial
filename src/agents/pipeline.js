// Flujos con Claude. Todos terminan en "pendiente_aprobacion": ningún agente puede aprobar ni publicar.
//  - pedirPieza: la persona pide una publicación sobre un tema → investigación → redacción (+ imagen de marca) → calidad.
//  - planificarSemana: parrilla automática de LinkedIn para una semana.
//  - aplicarAjustes: el redactor aplica los cambios que pidió la persona.
import { config, localToUtc, utcToLocal, nextMonday, mondayOf } from '../config.js';
import { getDb, getPost, listPosts, kvGet, kvSet, logEvent, addAlert, now } from '../db.js';
import { createPost, saveContent, submitForApproval, STATUS } from '../workflow.js';
import { renderPost } from '../render/render.js';
import { runQa } from '../qa.js';
import { runAgent } from './claude.js';
import { SISTEMA, ESQUEMA } from './prompts.js';

// Franjas de prueba (hora de Colombia). Son hipótesis iniciales: los estudios públicos discrepan entre sí
// y ninguno mide a esta audiencia. El analista las reemplaza con resultados propios (kv "horarios").
export const HORARIOS_PRUEBA = { linkedin: ['07:45', '12:15', '17:30'] };

// Prepara los archivos que se publican, corre el control de calidad y deja la pieza en revisión.
// Si la pieza tiene archivos subidos (imágenes, GIF o video), se publican tal cual; si no, se renderizan
// sus láminas de marca.
export async function prepararPieza(id, hallazgos = []) {
  let post = getPost(id);
  const archivos = post.visual?.archivos ?? [];
  const media = archivos.length ? archivos.map((a) => a.file) : await renderPost(post);
  saveContent(id, { media }, archivos.length ? 'sistema' : 'disenador');
  post = getPost(id);
  const qa = runQa(post);
  for (const h of hallazgos) (h.severidad === 'error' ? qa.errors : qa.warnings).push(`[Revisión editorial] ${h.mensaje}`);
  return submitForApproval(id, qa);
}

// ---------- Pieza a pedido ----------
// pedido: { tema, indicaciones, local_datetime 'AAAA-MM-DDTHH:mm' o vacío (se define al aprobar), imagen: 'una'|'carrusel'|'ninguna'|'archivos', archivos: [...] }
export async function pedirPieza(pedido, { log = () => {} } = {}) {
  const hoy = utcToLocal(new Date().toISOString()).slice(0, 10);
  const imagen = pedido.archivos?.length ? 'archivos' : (pedido.imagen ?? 'una');
  // Sin fecha: se guarda una provisional (en 7 días, solo para ordenar) y la persona la define al aprobar.
  const conFecha = Boolean(pedido.local_datetime);
  const local = conFecha ? pedido.local_datetime : utcToLocal(new Date(Date.now() + 7 * 86_400_000).toISOString());
  log('Investigando el tema…');
  const expediente = await runAgent({
    agent: 'investigador_pieza', webSearch: true, system: SISTEMA.investigador_pieza,
    user: `Hoy es ${hoy}. Tema pedido: ${pedido.tema}\n\nIndicaciones de la persona titular: ${pedido.indicaciones || '(ninguna)'}`,
  });
  log('Redactando la pieza…');
  const recientes = getDb().prepare(`SELECT title FROM posts WHERE platform = 'linkedin' AND status != 'rechazada' ORDER BY id DESC LIMIT 20`).all().map((r) => r.title);
  const p = await runAgent({
    agent: 'redactor_pieza', system: SISTEMA.redactor_pieza, schema: ESQUEMA.pieza,
    user: [
      `Tema: ${pedido.tema}`,
      `Indicaciones de la persona titular: ${pedido.indicaciones || '(ninguna)'}`,
      `Imagen de marca: ${imagen === 'archivos' ? 'ninguna (la persona adjunta sus propios archivos; devuelve slides vacío)' : imagen}`,
      `Fecha y hora de publicación (Colombia): ${conFecha ? pedido.local_datetime : 'por definir (escribe sin depender de un día concreto)'}`,
      `Títulos de piezas recientes (no repitas el ángulo): ${JSON.stringify(recientes)}`,
      `## Expediente de investigación\n${expediente}`,
    ].join('\n\n'),
  });
  const visual = imagen === 'archivos' ? { slides: [], archivos: pedido.archivos } : { slides: imagen === 'ninguna' ? [] : p.slides };
  const id = createPost({
    week: mondayOf(local), platform: 'linkedin', pillar: p.pillar, format: p.format,
    objective: p.objective, audience: p.audience, title: p.title, body: p.body,
    hashtags: p.hashtags.map((h) => h.replace(/^#/, '')), cta: p.cta, sources: p.sources, claims: p.claims,
    justification: p.justification, visual, scheduled_at: localToUtc(local), fecha_definida: conFecha, origin: 'claude', actor: 'redactor',
  });
  log('Control de calidad…');
  await prepararPieza(id);
  return id;
}

// Cola de encargos en segundo plano: el panel no queda esperando mientras Claude investiga y redacta.
// Un solo recorrido de la cola a la vez; quien llame mientras corre recibe esa misma ejecución.
let enCurso = null;
export function encolarPedidos(pedidos) {
  const ins = getDb().prepare('INSERT INTO jobs (created_at, status, request) VALUES (?,?,?)');
  const ids = pedidos.map((p) => Number(ins.run(now(), 'en_cola', JSON.stringify(p)).lastInsertRowid));
  procesarCola();
  return ids;
}
export function procesarCola() {
  enCurso ??= recorrerCola().finally(() => { enCurso = null; });
  return enCurso;
}
async function recorrerCola() {
  {
    for (;;) {
      const job = getDb().prepare(`SELECT * FROM jobs WHERE status = 'en_cola' ORDER BY id LIMIT 1`).get();
      if (!job) break;
      getDb().prepare(`UPDATE jobs SET status = 'en_curso' WHERE id = ?`).run(job.id);
      try {
        const postId = await pedirPieza(JSON.parse(job.request), { log: (m) => getDb().prepare('UPDATE jobs SET detail = ? WHERE id = ?').run(m, job.id) });
        getDb().prepare(`UPDATE jobs SET status = 'lista', post_id = ?, detail = NULL, finished_at = ? WHERE id = ?`).run(postId, now(), job.id);
        addAlert('info', `Claude terminó la pieza #${postId}: espera tu revisión.`, postId);
      } catch (err) {
        getDb().prepare(`UPDATE jobs SET status = 'fallida', detail = ?, finished_at = ? WHERE id = ?`).run(String(err.message).slice(0, 500), now(), job.id);
        addAlert('error', `Claude no pudo preparar la pieza pedida: ${err.message}`);
      }
    }
  }
}
// Al arrancar: un encargo que quedó "en_curso" se interrumpió con el proceso; vuelve a la cola.
export function reanudarCola() {
  getDb().prepare(`UPDATE jobs SET status = 'en_cola' WHERE status = 'en_curso'`).run();
  procesarCola();
}

// ---------- Parrilla semanal automática ----------
export async function planificarSemana(week = nextMonday(), { log = console.log } = {}) {
  if (listPosts({ week, platform: 'linkedin' }).some((p) => p.origin === 'agentes')) throw new Error(`Ya existe una parrilla para la semana del ${week}. Rechaza sus piezas antes de regenerarla.`);
  const horarios = kvGet('horarios', HORARIOS_PRUEBA);
  const recomendaciones = kvGet('recomendaciones', []);
  const hoy = utcToLocal(new Date().toISOString()).slice(0, 10);

  log('1/6 Inteligencia de actualidad…');
  const actualidad = await runAgent({
    agent: 'inteligencia', week, webSearch: true, system: SISTEMA.inteligencia,
    user: `Hoy es ${hoy}. La semana objetivo empieza el lunes ${week}. Investiga y entrega el expediente.`,
  });
  log('2/6 Investigación académica…');
  const academico = await runAgent({
    agent: 'academico', week, webSearch: true, system: SISTEMA.academico,
    user: `Hoy es ${hoy}. Semana objetivo: ${week}. Estos son los hallazgos de actualidad, para que busques literatura que les dé profundidad:\n\n${actualidad}`,
  });
  kvSet(`investigacion:${week}`, { actualidad, academico });
  const expedientes = `## Expediente de actualidad\n${actualidad}\n\n## Expediente académico\n${academico}`;

  log('3/6 Parrilla editorial…');
  const recientes = getDb().prepare(`SELECT pillar, format, title FROM posts WHERE platform = 'linkedin' AND status != 'rechazada' ORDER BY id DESC LIMIT 40`).all();
  const ocupadas = listPosts({ week, platform: 'linkedin' }).map((p) => utcToLocal(p.scheduled_at));
  const parrilla = await runAgent({
    agent: 'estratega', week, system: SISTEMA.estratega, schema: ESQUEMA.parrilla,
    user: [
      `Semana objetivo: lunes ${week} a domingo. Hoy es ${hoy}.`,
      `Piezas de LinkedIn para la semana: ${config.frequency.linkedin}.`,
      `Franjas horarias a usar y rotar (hora de Colombia): ${JSON.stringify(horarios.linkedin ?? HORARIOS_PRUEBA.linkedin)}.`,
      `Horas ya ocupadas por otras piezas de la semana (no las repitas): ${JSON.stringify(ocupadas)}.`,
      `Recomendaciones vigentes del analista de desempeño: ${recomendaciones.length ? recomendaciones.join(' | ') : 'aún no hay datos propios.'}`,
      `Piezas recientes (evita repetir): ${JSON.stringify(recientes)}`,
      expedientes,
    ].join('\n\n'),
  });

  log('4/6 Redacción…');
  const ids = [];
  const espacios = parrilla.espacios;
  if (espacios.length) {
    const textos = await runAgent({
      agent: 'redactor', week, system: SISTEMA.redactor, schema: ESQUEMA.textos,
      user: `Espacios:\n${JSON.stringify(espacios.map((e, i) => ({ espacio: i, ...e })), null, 1)}\n\n${expedientes}`,
    });
    for (const t of textos.piezas) {
      const e = espacios[t.espacio];
      if (!e) continue;
      ids.push(createPost({
        week, platform: 'linkedin', pillar: e.pillar, format: e.format, objective: e.objective, audience: e.audience,
        title: t.title || e.title, body: t.body, hashtags: t.hashtags.map((h) => h.replace(/^#/, '')),
        cta: t.cta, sources: t.sources, claims: t.claims, justification: e.justification,
        scheduled_at: localToUtc(e.local_datetime), origin: 'agentes', actor: 'redactor',
      }));
    }
  }
  if (!ids.length) throw new Error('Los agentes no produjeron ninguna pieza.');
  const piezas = () => ids.map(getPost).map((p) => ({
    id: p.id, format: p.format, pillar: p.pillar, title: p.title, body: p.body,
    sources: p.sources, claims: p.claims, slides: p.visual.slides, publica: utcToLocal(p.scheduled_at),
  }));

  log('5/6 Diseño de piezas gráficas…');
  const disenos = await runAgent({
    agent: 'disenador', week, system: SISTEMA.disenador, schema: ESQUEMA.disenos,
    user: `Define las láminas de cada pieza (referénciala por "id").\n\n${JSON.stringify(piezas(), null, 1)}`,
  });
  for (const d of disenos.piezas) if (ids.includes(d.id)) saveContent(d.id, { visual: { slides: d.slides } }, 'disenador');

  log('6/6 Control de calidad…');
  const calidad = await runAgent({
    agent: 'calidad', week, system: SISTEMA.calidad, schema: ESQUEMA.calidad,
    user: `Revisa estas piezas contra los expedientes.\n\nPiezas:\n${JSON.stringify(piezas(), null, 1)}\n\n${expedientes}`,
  });
  const porId = Object.fromEntries(calidad.piezas.map((p) => [p.id, p.hallazgos]));
  const resumen = {};
  for (const id of ids) {
    const st = await prepararPieza(id, porId[id] ?? []);
    resumen[st] = (resumen[st] ?? 0) + 1;
  }
  kvSet(`parrilla:${week}`, { resumen: parrilla.resumen, creada: new Date().toISOString() });
  addAlert('info', `Parrilla de la semana del ${week} lista: ${ids.length} piezas esperan tu revisión.`);
  return { week, ids, resumen };
}

// Aplica los ajustes pedidos por la persona titular y devuelve la pieza a revisión.
export async function aplicarAjustes(id) {
  const post = getPost(id);
  if (post.status !== STATUS.AJUSTES) throw new Error('La pieza no tiene ajustes solicitados');
  const r = await runAgent({
    agent: 'revisor', week: post.week, system: SISTEMA.revisor, schema: ESQUEMA.revision,
    user: `Ajuste solicitado: "${post.review_comment}"\n\nPieza actual de LinkedIn:\n${JSON.stringify({ title: post.title, body: post.body, hashtags: post.hashtags, cta: post.cta, sources: post.sources, slides: post.visual.slides }, null, 1)}`,
  });
  const cambios = { title: r.title, body: r.body, hashtags: r.hashtags, cta: r.cta };
  // Las láminas solo se reemplazan si el redactor devolvió la misma cantidad (evita perder láminas por error).
  if (r.slides?.length === post.visual.slides.length && post.visual.slides.length) cambios.visual = { ...post.visual, slides: r.slides };
  saveContent(id, cambios, 'revisor');
  logEvent(id, 'revisor', 'ajustes_aplicados', { comentario: post.review_comment });
  return prepararPieza(id);
}
