// Analítica de las publicaciones de LinkedIn. Las métricas llegan por dos vías:
//  - API: en tres cortes (24 h, 72 h, 7 días) si LinkedIn aprobó el permiso r_member_postAnalytics.
//  - Manual: la persona copia en el panel las cifras que LinkedIn muestra en cada publicación.
//  - Exportación: el Excel de estadísticas que LinkedIn deja descargar (ver importar.js).
// El análisis compara tasas (no solo totales) por tipo de contenido, pilar, día, franja horaria y origen,
// y señala cuándo la muestra es demasiado pequeña para sacar conclusiones.
import fs from 'node:fs';
import path from 'node:path';
import { config, utcToLocal, PILLARS } from './config.js';
import { getDb, hydrate, now, kvSet, kvGet } from './db.js';
import { getPublishers } from './publishers/index.js';
import { postMediaType } from './media.js';

const CHECKPOINTS = [['24h', 24], ['72h', 72], ['7d', 168]];
export const CAMPOS = ['impressions', 'reach', 'reactions', 'comments', 'shares', 'saves', 'sends', 'clicks', 'followers_gained', 'profile_views'];
export const NOMBRES = { impressions: 'Impresiones', reach: 'Alcance (miembros)', reactions: 'Reacciones', comments: 'Comentarios', shares: 'Compartidos', saves: 'Guardados', sends: 'Envíos', clicks: 'Clics en enlaces', followers_gained: 'Seguidores ganados', profile_views: 'Visitas al perfil' };
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MUESTRA_MINIMA = 5; // por debajo de esto, una diferencia entre grupos no permite concluir nada

export function saveMetrics(postId, checkpoint, source, data) {
  getDb().prepare('INSERT INTO metrics (post_id, captured_at, checkpoint, source, data) VALUES (?,?,?,?,?)').run(postId, now(), checkpoint, source, JSON.stringify(data));
}

const publicadas = (since) => getDb().prepare(`SELECT * FROM posts WHERE platform = 'linkedin' AND status IN ('publicada','verificada') ${since ? 'AND published_at >= ?' : ''} ORDER BY published_at DESC`).all(...(since ? [since] : [])).map(hydrate);

// Cortes automáticos por API (24 h, 72 h, 7 días). Sin el permiso de analítica no hace nada.
export async function collectMetrics({ nowMs = Date.now(), publishers = getPublishers() } = {}) {
  let n = 0;
  for (const p of publicadas(new Date(nowMs - 9 * 86_400_000).toISOString())) {
    const ageH = (nowMs - Date.parse(p.published_at)) / 3_600_000;
    for (const [cp, hours] of CHECKPOINTS) {
      if (ageH < hours) continue;
      if (getDb().prepare('SELECT 1 FROM metrics WHERE post_id = ? AND checkpoint = ?').get(p.id, cp)) continue;
      const data = await publishers.linkedin.metrics?.(p);
      if (data) { saveMetrics(p.id, cp, 'api', data); n++; }
    }
  }
  return n;
}

// Actualización a pedido desde el panel (todas las publicaciones de los últimos `days` días).
export async function refreshMetrics({ days = 90, publishers = getPublishers() } = {}) {
  if (!config.linkedin.analytics) return { actualizadas: 0, motivo: 'Sin permiso de analítica de LinkedIn (LINKEDIN_ANALYTICS=false): registra las métricas a mano en cada publicación.' };
  let n = 0; const errores = [];
  for (const p of publicadas(new Date(Date.now() - days * 86_400_000).toISOString())) {
    try { const data = await publishers.linkedin.metrics(p); if (data) { saveMetrics(p.id, 'actual', 'api', data); n++; } } catch (e) { errores.push(`#${p.id}: ${e.message}`); }
  }
  return { actualizadas: n, errores };
}

// Interacciones = reacciones + comentarios + compartidos + guardados + envíos. Si solo se conoce el total
// (exportación de LinkedIn con cifras parciales), se usa ese total.
const PARTES = ['reactions', 'comments', 'shares', 'saves', 'sends'];
// Si no se conoce ninguna de las dos cosas, devuelve null (la tasa queda «sin dato», no 0 %).
const interacciones = (m) => (PARTES.every((k) => m[k] == null) ? (m.interactions_total ?? null) : PARTES.reduce((a, k) => a + (m[k] ?? 0), 0));

// Última medición de cada publicación, con tasas y atributos para agrupar.
export function postResults({ since } = {}) {
  return publicadas(since).map((p) => {
    const row = getDb().prepare('SELECT data, checkpoint, source, captured_at FROM metrics WHERE post_id = ? ORDER BY captured_at DESC, id DESC LIMIT 1').get(p.id);
    const m = row ? JSON.parse(row.data) : null;
    const local = utcToLocal(p.published_at);
    const inter = m ? interacciones(m) : null;
    return {
      id: p.id, title: p.title, permalink: p.permalink, pillar: p.pillar, format: p.format, origen: p.origin,
      tipo: postMediaType(p.media), published_local: local,
      dia: DIAS[new Date(`${local.slice(0, 10)}T12:00:00Z`).getUTCDay()], franja: franja(local.slice(11, 13)),
      caracteres: [...p.body].length, hashtags: p.hashtags.length,
      metrics: m, medido: row ? { corte: row.checkpoint, fuente: row.source, fecha: utcToLocal(row.captured_at) } : null,
      interactions: inter,
      rate: m?.impressions && inter != null ? inter / m.impressions : null,
      comment_rate: m?.impressions && m.comments != null ? m.comments / m.impressions : null,
      click_rate: m?.impressions && m.clicks != null ? m.clicks / m.impressions : null,
    };
  });
}
const franja = (hh) => { const h = Number(hh); return h < 9 ? 'madrugada y temprano (antes de 9:00)' : h < 12 ? 'mañana (9:00–11:59)' : h < 14 ? 'mediodía (12:00–13:59)' : h < 18 ? 'tarde (14:00–17:59)' : 'noche (18:00 en adelante)'; };

function group(results, key) {
  const g = {};
  for (const r of results) {
    const k = r[key]; g[k] ??= { n: 0, medidas: 0, impressions: 0, imp_con_tasa: 0, interactions: 0, comments: 0, shares: 0, saves: 0, clicks: 0 };
    g[k].n++;
    if (!r.metrics) continue;
    g[k].medidas++; g[k].impressions += r.metrics.impressions ?? 0;
    // La tasa del grupo solo usa las publicaciones cuyas interacciones se conocen.
    if (r.interactions != null) { g[k].interactions += r.interactions; g[k].imp_con_tasa += r.metrics.impressions ?? 0; }
    for (const f of ['comments', 'shares', 'saves', 'clicks']) g[k][f] += r.metrics[f] ?? 0;
  }
  for (const v of Object.values(g)) {
    v.rate = v.imp_con_tasa ? v.interactions / v.imp_con_tasa : null;
    v.imp_promedio = v.medidas ? Math.round(v.impressions / v.medidas) : null;
  }
  return g;
}

// Hallazgos automáticos, siempre con el tamaño de la muestra. Describen lo observado; no afirman causas.
function hallazgos(results, grupos) {
  const out = [];
  const medidos = results.filter((r) => r.metrics?.impressions);
  if (!medidos.length) return ['Todavía no hay publicaciones con métricas. Importa el Excel de estadísticas de LinkedIn o regístralas a mano en cada publicación.'];
  const tasa = (x) => `${(x * 100).toFixed(2)} %`;
  const tot = medidos.reduce((a, r) => ({ imp: a.imp + r.metrics.impressions, impT: a.impT + (r.rate != null ? r.metrics.impressions : 0), int: a.int + (r.interactions ?? 0) }), { imp: 0, impT: 0, int: 0 });
  out.push(`${medidos.length} publicación(es) con métricas: ${tot.imp.toLocaleString('es-CO')} impresiones${tot.impT ? ` y tasa de interacción global de ${tasa(tot.int / tot.impT)}` : ''}.`);
  const conTasa = medidos.filter((r) => r.rate != null);
  const mejor = [...conTasa].sort((a, b) => b.rate - a.rate)[0];
  if (mejor) out.push(`Mayor tasa de interacción: #${mejor.id} «${mejor.title}» (${tasa(mejor.rate)}, ${mejor.tipo}, ${mejor.dia} ${mejor.published_local.slice(11)}).`);
  for (const [nombre, g] of [['tipo de contenido', grupos.por_tipo], ['franja horaria', grupos.por_franja], ['día', grupos.por_dia], ['pilar', grupos.por_pilar]]) {
    const con = Object.entries(g).filter(([, v]) => v.medidas && v.rate != null);
    if (con.length < 2) continue;
    con.sort((a, b) => b[1].rate - a[1].rate);
    const [k1, v1] = con[0]; const [k2, v2] = con.at(-1);
    const chica = v1.medidas < MUESTRA_MINIMA || v2.medidas < MUESTRA_MINIMA;
    out.push(`Por ${nombre}: «${PILLARS[k1] ?? k1}» tiene la tasa más alta (${tasa(v1.rate)}, n=${v1.medidas}) y «${PILLARS[k2] ?? k2}» la más baja (${tasa(v2.rate)}, n=${v2.medidas}).${chica ? ` Muestra pequeña (menos de ${MUESTRA_MINIMA} por grupo): trátalo como pista para seguir probando, no como conclusión.` : ''}`);
  }
  const sin = results.filter((r) => !r.metrics).length;
  if (sin) out.push(`${sin} publicación(es) del periodo aún no tienen métricas registradas.`);
  const soloImp = medidos.filter((r) => r.rate == null).length;
  if (soloImp) out.push(`${soloImp} publicación(es) solo tienen impresiones (la exportación de LinkedIn no traía sus interacciones); no entran en las tasas.`);
  return out;
}

export function dashboard({ days = 30 } = {}) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const results = postResults({ since });
  const grupos = {
    por_tipo: group(results, 'tipo'), por_pilar: group(results, 'pillar'), por_formato: group(results, 'format'),
    por_dia: group(results, 'dia'), por_franja: group(results, 'franja'), por_origen: group(results, 'origen'),
  };
  const medidos = results.filter((r) => r.metrics);
  const total = medidos.reduce((a, r) => { for (const k of CAMPOS) a[k] = (a[k] ?? 0) + (r.metrics[k] ?? 0); if (r.interactions != null) { a.interactions += r.interactions; a.imp_con_tasa += r.metrics.impressions ?? 0; } return a; }, { interactions: 0, imp_con_tasa: 0 });
  return {
    periodo_dias: days, publicaciones: results.length, con_metricas: medidos.length,
    total, tasa: total.imp_con_tasa ? total.interactions / total.imp_con_tasa : null,
    ...grupos,
    top: [...medidos].sort((a, b) => (b.metrics.impressions ?? 0) - (a.metrics.impressions ?? 0)).slice(0, 5),
    conversacion: [...medidos].sort((a, b) => (b.metrics.comments ?? 0) - (a.metrics.comments ?? 0)).slice(0, 5),
    evolucion: [...medidos].reverse().map((r) => ({ id: r.id, fecha: r.published_local.slice(0, 10), impressions: r.metrics.impressions ?? 0, rate: r.rate })),
    hallazgos: hallazgos(results, grupos),
    resultados: results, seguidores: kvGet('seguidores', []), pilares: PILLARS, campos: NOMBRES,
    api_metricas: config.linkedin.analytics,
    recomendaciones: kvGet('recomendaciones', []),
  };
}

const pct = (x) => (x == null ? 's/d' : `${(x * 100).toFixed(2)} %`);
const table = (title, g, nombres = {}) => `### ${title}\n\n| Grupo | Piezas | Con medición | Impresiones | Impresiones promedio | Interacciones | Tasa |\n|---|---:|---:|---:|---:|---:|---:|\n${Object.entries(g).map(([k, v]) => `| ${nombres[k] ?? k} | ${v.n} | ${v.medidas} | ${v.impressions} | ${v.imp_promedio ?? 's/d'} | ${v.interactions} | ${pct(v.rate)} |`).join('\n')}\n`;

// Informe semanal o mensual. Con credenciales de Claude, el analista añade lectura y recomendaciones.
export async function buildReport({ days = 7, withAnalyst = true } = {}) {
  const d = dashboard({ days });
  let md = `# Informe de LinkedIn: últimos ${days} días\n\nGenerado: ${utcToLocal(now())} (${config.timezone}). Publicaciones: ${d.publicaciones} (con métricas: ${d.con_metricas}).\n\n`;
  md += `## Hallazgos\n\n${d.hallazgos.map((h) => `- ${h}`).join('\n')}\n\n`;
  md += table('Por tipo de contenido', d.por_tipo) + '\n' + table('Por pilar temático', d.por_pilar, PILLARS) + '\n' + table('Por día', d.por_dia) + '\n' + table('Por franja horaria', d.por_franja) + '\n' + table('Por origen', d.por_origen);
  md += `\n### Mayor alcance\n\n${d.top.map((r) => `- #${r.id} ${r.title}: ${r.metrics.impressions ?? 's/d'} impresiones, tasa ${pct(r.rate)}`).join('\n') || 'Sin mediciones todavía.'}\n`;
  const claude = await import('./agents/claude.js');
  if (withAnalyst && d.con_metricas && claude.hayClaude()) {
    try {
      const { runAgent } = claude;
      const { SISTEMA, ESQUEMA } = await import('./agents/prompts.js');
      const a = await runAgent({ agent: 'analista', system: SISTEMA.analista, schema: ESQUEMA.analisis, user: `Periodo: ${days} días.\n\n${JSON.stringify({ ...d, resultados: d.resultados.map(({ permalink, ...r }) => r) }, null, 1)}` });
      md += `\n## Lectura del analista (Claude)\n\n${a.informe_markdown}\n\n### Recomendaciones\n\n${a.recomendaciones.map((r) => `- ${r}`).join('\n')}\n`;
      kvSet('recomendaciones', a.recomendaciones);
      if (a.horarios.linkedin.length) kvSet('horarios', { linkedin: a.horarios.linkedin });
    } catch (err) { md += `\n> El analista no pudo ejecutarse: ${err.message}\n`; }
  }
  const dir = path.join(config.dataDir, 'informes');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `informe-${days}d-${now().slice(0, 10)}.md`);
  fs.writeFileSync(file, md);
  return { file, markdown: md };
}
