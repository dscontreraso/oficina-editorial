// Servidor local del panel. Escucha solo en 127.0.0.1: no es accesible desde la red.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT, config, utcToLocal, localToUtc, nextMonday, mondayOf, PILLARS, LIMITS, MEDIA } from './config.js';
import { getDb, getPost, listPosts, kvGet, kvSet, addAlert } from './db.js';
import * as wf from './workflow.js';
import { prepararPieza, planificarSemana, aplicarAjustes, encolarPedidos, HORARIOS_PRUEBA } from './agents/pipeline.js';
import { dashboard, buildReport, saveMetrics, refreshMetrics, CAMPOS } from './analytics.js';
import { tokenStatus, pkce } from './publishers/common.js';
import * as linkedin from './publishers/linkedin.js';
import { saveUpload, inspect, MediaError, contentType, postMediaType } from './media.js';
import { importarExportacion } from './importar.js';

const oauthPending = new Map(); // state → { verifier }
let planning = null; // { week, log[], error, done }

const view = (p) => ({ ...p, scheduled_local: utcToLocal(p.scheduled_at), published_local: p.published_at ? utcToLocal(p.published_at) : null, current_hash: wf.computeHash(p), tipo: postMediaType(p.media) });
import { hayClaude, credencialesClaude } from './agents/claude.js';

class BadRequest extends Error {}

async function readJson(req) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 1_000_000) throw new BadRequest('Cuerpo demasiado grande'); chunks.push(c); }
  try { return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; } catch { throw new BadRequest('JSON inválido'); }
}
const send = (res, code, body, type = 'application/json; charset=utf-8') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(type.startsWith('application/json') ? JSON.stringify(body) : body); };

// Sirve un archivo de data/<carpeta>, con soporte de rangos (para reproducir video en el navegador).
function serveFile(req, res, base, rel) {
  const root = path.join(config.dataDir, base);
  const file = path.normalize(path.join(config.dataDir, rel));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return send(res, 404, { error: 'No existe' });
  const size = fs.statSync(file).size; const type = contentType(file);
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
  if (m) {
    const start = m[1] ? Number(m[1]) : 0; const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': 'no-store' });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

function systemStatus() {
  return {
    modo: config.publishMode, zona: config.timezone, marca: { nombre: config.brandName, usuario: config.brandHandle },
    claude: hayClaude(), claude_fuente: credencialesClaude(), modelo: config.claude.model,
    frecuencia: config.frequency, horarios: kvGet('horarios', HORARIOS_PRUEBA), limites: LIMITS, pilares: PILLARS, media: MEDIA,
    linkedin: { configurada: linkedin.configured(), analitica: config.linkedin.analytics, version: config.linkedin.version, ...safe(() => tokenStatus('linkedin')) },
    planificando: planning && !planning.done ? { week: planning.week, log: planning.log } : null,
    ultimo_error_plan: planning?.error ?? null,
    encargos: getDb().prepare(`SELECT id, status, request, post_id, detail, created_at FROM jobs WHERE status IN ('en_cola','en_curso') OR finished_at >= ? ORDER BY id DESC LIMIT 20`)
      .all(new Date(Date.now() - 86_400_000).toISOString()).map((j) => ({ ...j, request: JSON.parse(j.request) })),
    alertas: getDb().prepare('SELECT * FROM alerts WHERE seen = 0 ORDER BY id DESC LIMIT 30').all(),
    proxima_semana: nextMonday(),
  };
}
const safe = (f) => { try { return f(); } catch (e) { return { connected: false, error: e.message }; } };

export function startPlan(week) {
  if (planning && !planning.done) throw new Error('Ya hay una planificación en curso');
  planning = { week, log: [], done: false, error: null };
  planificarSemana(week, { log: (m) => planning.log.push(m) })
    .catch((err) => { planning.error = err.message; addAlert('error', `La planificación de la semana ${week} falló: ${err.message}`); })
    .finally(() => { planning.done = true; });
}

// Listado para el panel: próximas (por publicar o en revisión), publicadas o todas. Solo LinkedIn.
function piezas(vista = 'proximas') {
  const todas = listPosts({ platform: 'linkedin' });
  const cerradas = ['publicada', 'verificada', 'rechazada'];
  if (vista === 'publicadas') return todas.filter((p) => ['publicada', 'verificada'].includes(p.status)).reverse();
  if (vista === 'todas') return todas.reverse();
  return todas.filter((p) => !cerradas.includes(p.status));
}

// Valida los archivos elegidos para una pieza y conserva su texto alternativo y título.
async function fichas(lista = []) {
  if (!Array.isArray(lista)) throw new BadRequest('Lista de archivos inválida');
  const out = [];
  for (const a of lista) {
    const f = await inspect(a.file);
    out.push({ ...f, alt: String(a.alt ?? '').slice(0, 4086), title: String(a.title ?? '').slice(0, 200) });
  }
  return out;
}
const hashtags = (h) => (Array.isArray(h) ? h : String(h ?? '').split(/[\s,]+/)).map((x) => String(x).replace(/^#/, '').trim()).filter(Boolean);
const fuentes = (txt) => String(txt ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
  const url = (l.match(/https?:\/\/\S+/) ?? [''])[0];
  const title = l.replace(url, '').replace(/[|:–-]\s*$/, '').trim() || url;
  return { title, publisher: '', date: '', url };
});
const fechaLocal = (s) => { if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(s ?? ''))) throw new BadRequest(`Fecha y hora inválida: ${s ?? '(vacía)'}`); return s; };

async function handle(req, res) {
  const url = new URL(req.url, `http://localhost:${config.port}`);
  const p = url.pathname;

  if (req.method === 'GET' && p === '/') return send(res, 200, fs.readFileSync(path.join(ROOT, 'src', 'panel', 'index.html'), 'utf8'), 'text/html; charset=utf-8');
  if (req.method === 'GET' && p.startsWith('/media/')) return serveFile(req, res, 'media', decodeURIComponent(p));
  if (req.method === 'GET' && p.startsWith('/uploads/')) return serveFile(req, res, 'uploads', decodeURIComponent(p));

  // ---- OAuth de LinkedIn ----
  const mo = /^\/oauth\/linkedin\/(start|callback)$/.exec(p);
  if (req.method === 'GET' && mo) {
    if (mo[1] === 'start') {
      const state = crypto.randomBytes(16).toString('hex');
      oauthPending.set(state, { verifier: pkce().verifier });
      res.writeHead(302, { Location: linkedin.authUrl(state) }); return res.end();
    }
    const state = url.searchParams.get('state');
    if (!oauthPending.has(state) || !url.searchParams.get('code')) return send(res, 400, `Autorización inválida o cancelada: ${url.searchParams.get('error_description') ?? ''}`, 'text/plain; charset=utf-8');
    oauthPending.delete(state);
    await linkedin.exchangeCode(url.searchParams.get('code'));
    res.writeHead(302, { Location: '/#sistema' }); return res.end();
  }

  if (!p.startsWith('/api/')) return send(res, 404, { error: 'No existe' });

  // Las acciones que cambian estado exigen una cabecera propia y origen local (protección contra CSRF).
  if (req.method !== 'GET') {
    const origin = req.headers.origin;
    if (req.headers['x-oficina'] !== '1' || (origin && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))) return send(res, 403, { error: 'Solicitud no permitida' });
  }

  if (req.method === 'GET' && p === '/api/estado') return send(res, 200, systemStatus());
  if (req.method === 'GET' && p === '/api/piezas') return send(res, 200, piezas(url.searchParams.get('vista') ?? 'proximas').map(view));
  if (req.method === 'GET' && p === '/api/analitica') return send(res, 200, dashboard({ days: Number(url.searchParams.get('dias')) || 30 }));
  if (req.method === 'POST' && p === '/api/planificar') { const b = await readJson(req); startPlan(b.semana || nextMonday()); return send(res, 202, { ok: true }); }
  if (req.method === 'POST' && p === '/api/informe') { const b = await readJson(req); return send(res, 200, await buildReport({ days: Number(b.dias) || 7 })); }
  if (req.method === 'POST' && p === '/api/metricas/actualizar') return send(res, 200, await refreshMetrics());
  // Excel de estadísticas exportado desde LinkedIn (cuerpo binario).
  if (req.method === 'POST' && p === '/api/metricas/importar') {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 20 * 1024 * 1024) throw new BadRequest('El archivo supera 20 MB; no parece una exportación de LinkedIn.'); chunks.push(c); }
    try { return send(res, 200, importarExportacion(Buffer.concat(chunks))); } catch (e) { throw new BadRequest(e.message); }
  }
  if (req.method === 'POST' && p === '/api/alertas/vistas') { getDb().exec('UPDATE alerts SET seen = 1'); return send(res, 200, { ok: true }); }
  if (req.method === 'POST' && p === '/api/seguidores') {
    const b = await readJson(req); const list = kvGet('seguidores', []);
    list.push({ fecha: new Date().toISOString().slice(0, 10), linkedin: Number(b.linkedin) || null });
    kvSet('seguidores', list.slice(-200)); return send(res, 200, { ok: true });
  }

  // Carga de un archivo (cuerpo binario). Devuelve su ficha para usarla al crear la pieza.
  if (req.method === 'POST' && p === '/api/archivos') return send(res, 200, await saveUpload(req, url.searchParams.get('nombre') ?? 'archivo'));

  // Pieza escrita a mano.
  if (req.method === 'POST' && p === '/api/piezas') {
    const b = await readJson(req);
    const local = fechaLocal(b.local_datetime);
    if (!String(b.body ?? '').trim()) throw new BadRequest('Escribe el texto de la publicación');
    const archivos = await fichas(b.archivos);
    const id = wf.createPost({
      week: mondayOf(local), platform: 'linkedin', pillar: PILLARS[b.pillar] ? b.pillar : 'innovacion', format: b.format || 'comentario',
      objective: b.objective ?? '', audience: b.audience ?? '',
      title: String(b.title ?? '').trim() || String(b.body).trim().split('\n')[0].slice(0, 90),
      body: String(b.body).trim(), hashtags: hashtags(b.hashtags), cta: '', sources: fuentes(b.fuentes), claims: [],
      justification: 'Pieza escrita por la persona titular.', visual: { slides: [], archivos },
      scheduled_at: localToUtc(local), origin: 'manual', actor: 'titular',
    });
    await prepararPieza(id);
    return send(res, 201, view(getPost(id)));
  }

  // Piezas pedidas a Claude (una o varias, cada una con su fecha y hora). Se preparan en segundo plano.
  if (req.method === 'POST' && p === '/api/claude') {
    if (!hayClaude()) throw new BadRequest('Claude no está conectado: inicia sesión con `ant auth login` (o define ANTHROPIC_API_KEY en .env) y reinicia el servidor.');
    const b = await readJson(req);
    const pedidos = (b.pedidos ?? []).filter((x) => String(x.tema ?? '').trim());
    if (!pedidos.length) throw new BadRequest('Escribe al menos un tema');
    if (pedidos.length > 10) throw new BadRequest('Máximo 10 piezas por encargo');
    const listos = [];
    for (const x of pedidos) {
      listos.push({ tema: String(x.tema).trim(), indicaciones: String(x.indicaciones ?? '').trim(), local_datetime: x.local_datetime ? fechaLocal(x.local_datetime) : '',
        imagen: ['una', 'carrusel', 'ninguna'].includes(x.imagen) ? x.imagen : 'una', archivos: await fichas(x.archivos ?? []) });
    }
    return send(res, 202, { encargos: encolarPedidos(listos) });
  }

  const m = /^\/api\/piezas\/(\d+)(?:\/(\w+))?$/.exec(p);
  if (m) {
    const id = Number(m[1]); const action = m[2];
    if (!getPost(id)) return send(res, 404, { error: 'Publicación inexistente' });
    if (req.method === 'GET' && !action) return send(res, 200, view(getPost(id)));
    if (req.method === 'GET' && action === 'historial') return send(res, 200, getDb().prepare('SELECT * FROM events WHERE post_id = ? ORDER BY id').all(id));
    if (req.method === 'GET' && action === 'metricas') return send(res, 200, getDb().prepare('SELECT * FROM metrics WHERE post_id = ? ORDER BY captured_at DESC').all(id).map((r) => ({ ...r, data: JSON.parse(r.data) })));
    if (req.method === 'POST') {
      const b = await readJson(req);
      let aviso = null;
      switch (action) {
        case 'aprobar':
          // La fecha y hora se pueden definir (o cambiar) en el mismo momento de aprobar.
          if (b.scheduled_local) { const l = fechaLocal(b.scheduled_local); wf.definirFecha(id, localToUtc(l), mondayOf(l)); }
          wf.approve(id, b.hash); break;
        case 'rechazar': wf.reject(id, b.comentario); break;
        case 'retirar': wf.revoke(id); break;
        case 'reabrir': wf.reopen(id); await prepararPieza(id); break;
        case 'ajustes':
          wf.requestChanges(id, b.comentario);
          if (hayClaude()) {
            aplicarAjustes(id).catch((e) => addAlert('error', `No se pudieron aplicar los ajustes de la pieza #${id}: ${e.message}`, id));
            aviso = 'Pedido enviado a Claude. La pieza volverá a revisión en un par de minutos.';
          } else {
            aviso = 'Pedido registrado, pero NO se aplicó: Claude no está conectado (inicia sesión con `ant auth login`). Haz el cambio tú en «Editar».';
          }
          break;
        case 'editar': {
          const cur = getPost(id);
          const f = {};
          for (const k of ['title', 'body']) if (typeof b[k] === 'string') f[k] = b[k];
          if (b.hashtags !== undefined) f.hashtags = hashtags(b.hashtags);
          // La fecha va aparte: no es contenido, así que cambiarla nunca retira la aprobación.
          if (b.scheduled_local) { const l = fechaLocal(b.scheduled_local); if (localToUtc(l) !== cur.scheduled_at || !cur.fecha_definida) { wf.definirFecha(id, localToUtc(l), mondayOf(l)); aviso = 'Fecha de publicación guardada.'; } }
          if (b.fuentes !== undefined && cur.origin === 'manual') f.sources = fuentes(b.fuentes);
          if (b.visual?.slides || b.archivos) {
            f.visual = { ...cur.visual };
            if (b.visual?.slides) f.visual.slides = b.visual.slides;
            if (b.archivos) f.visual.archivos = await fichas(b.archivos);
          }
          // Solo cuentan los campos de contenido que realmente cambiaron.
          for (const k of Object.keys(f)) if (JSON.stringify(f[k]) === JSON.stringify(cur[k])) delete f[k];
          if (!Object.keys(f).length) {
            aviso = aviso ? (cur.status === wf.STATUS.APROBADA ? 'Fecha actualizada; la aprobación sigue vigente.' : 'Fecha guardada. Todavía NO está aprobada: pulsa «Aprobar esta publicación» para programarla.') : 'No había cambios que guardar.';
            break;
          }
          if (cur.status === wf.STATUS.APROBADA) wf.revoke(id);
          wf.saveContent(id, f, 'titular');
          await prepararPieza(id);
          aviso = cur.status === wf.STATUS.APROBADA ? 'Cambios guardados. La aprobación se retiró: pulsa «Aprobar esta publicación» para volver a programarla.' : 'Cambios guardados. Todavía NO está aprobada: pulsa «Aprobar esta publicación» para programarla.';
          break;
        }
        case 'metricas': {
          if (!['publicada', 'verificada'].includes(getPost(id).status)) throw new BadRequest('Solo se registran métricas de publicaciones ya publicadas');
          const data = Object.fromEntries(CAMPOS.map((k) => [k, b[k] === '' || b[k] == null ? null : Number(b[k])]));
          if (Object.values(data).some((v) => v != null && (!Number.isFinite(v) || v < 0))) throw new BadRequest('Las métricas deben ser números positivos');
          saveMetrics(id, 'manual', 'manual', data); aviso = 'Métricas guardadas.'; break;
        }
        default: return send(res, 404, { error: 'Acción desconocida' });
      }
      return send(res, 200, { ...view(getPost(id)), ...(aviso ? { aviso } : {}) });
    }
  }
  return send(res, 404, { error: 'No existe' });
}

export function startServer() {
  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      const code = err instanceof wf.WorkflowError ? 409 : (err instanceof BadRequest || err instanceof MediaError) ? 400 : 500;
      if (!res.headersSent) send(res, code, { error: err.message }); else res.end();
    });
  });
  return new Promise((resolve) => server.listen(config.port, '127.0.0.1', () => resolve(server)));
}
