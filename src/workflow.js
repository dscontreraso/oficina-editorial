// Máquina de estados de una publicación. Aquí vive la regla central del sistema:
// NADA se publica sin una aprobación explícita, individual y vigente.
//
//   borrador ─▶ pendiente_aprobacion ─▶ aprobada ─▶ publicando ─▶ publicada ─▶ verificada
//        │              │  ▲               │              │
//        ▼              ▼  │               ▼              ▼
//   qa_fallida   ajustes_solicitados    vencida        fallida
//                       rechazada
//
// La aprobación queda atada al hash del contenido que la persona vio. Si el contenido cambia
// después (texto, hashtags, imágenes, GIF, video o su texto alternativo), la aprobación deja de valer y la pieza vuelve a revisión.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { getDb, getPost, logEvent, now } from './db.js';

export const STATUS = {
  BORRADOR: 'borrador', QA_FALLIDA: 'qa_fallida', PENDIENTE: 'pendiente_aprobacion',
  AJUSTES: 'ajustes_solicitados', RECHAZADA: 'rechazada', APROBADA: 'aprobada',
  PUBLICANDO: 'publicando', PUBLICADA: 'publicada', VERIFICADA: 'verificada',
  FALLIDA: 'fallida', VENCIDA: 'vencida',
};

export class WorkflowError extends Error {}

export function computeHash(post) {
  const h = crypto.createHash('sha256');
  h.update(JSON.stringify([post.platform, post.body, post.thread, post.hashtags]));
  // Texto alternativo y título de los archivos subidos también se publican: forman parte de lo aprobado.
  const archivos = post.visual?.archivos ?? [];
  if (archivos.length) h.update(JSON.stringify(archivos.map((a) => [a.file, a.alt ?? '', a.title ?? ''])));
  for (const rel of post.media) {
    const file = path.join(config.dataDir, rel);
    h.update(rel);
    if (fs.existsSync(file)) h.update(fs.readFileSync(file));
  }
  return h.digest('hex');
}

function setStatus(id, status, extra = {}) {
  const cols = Object.keys(extra);
  const sql = `UPDATE posts SET status = ?, updated_at = ?${cols.map((c) => `, ${c} = ?`).join('')} WHERE id = ?`;
  getDb().prepare(sql).run(status, now(), ...cols.map((c) => extra[c]), id);
}

export function createPost(p) {
  const t = now();
  const r = getDb().prepare(`INSERT INTO posts
    (week, platform, pillar, format, objective, audience, title, body, thread, hashtags, cta, sources, claims,
     justification, visual, scheduled_at, status, origin, fecha_definida, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    p.week, p.platform, p.pillar, p.format, p.objective ?? '', p.audience ?? '', p.title, p.body,
    JSON.stringify(p.thread ?? []), JSON.stringify(p.hashtags ?? []), p.cta ?? '',
    JSON.stringify(p.sources ?? []), JSON.stringify(p.claims ?? []), p.justification ?? '',
    JSON.stringify(p.visual ?? { slides: [] }), p.scheduled_at, STATUS.BORRADOR, p.origin ?? 'agentes', p.fecha_definida === false ? 0 : 1, t, t,
  );
  const id = Number(r.lastInsertRowid);
  logEvent(id, p.actor ?? 'sistema', 'creada', { platform: p.platform, title: p.title, origen: p.origin ?? 'agentes' });
  return id;
}

// Guarda contenido nuevo. Cualquier cambio anula la aprobación previa.
export function saveContent(id, fields, actor) {
  const post = getPost(id);
  if (!post) throw new WorkflowError('Publicación inexistente');
  if ([STATUS.PUBLICANDO, STATUS.PUBLICADA, STATUS.VERIFICADA].includes(post.status)) {
    throw new WorkflowError('No se puede modificar una pieza en publicación o ya publicada');
  }
  const allowed = ['title', 'body', 'thread', 'hashtags', 'cta', 'sources', 'claims', 'visual', 'media', 'scheduled_at'];
  const sets = []; const args = [];
  for (const k of allowed) {
    if (fields[k] === undefined) continue;
    sets.push(`${k} = ?`);
    args.push(typeof fields[k] === 'string' ? fields[k] : JSON.stringify(fields[k]));
  }
  if (!sets.length) return;
  getDb().prepare(`UPDATE posts SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...args, now(), id);
  const after = getPost(id);
  const hash = computeHash(after);
  const contentChanged = hash !== post.content_hash;
  getDb().prepare('UPDATE posts SET content_hash = ? WHERE id = ?').run(hash, id);
  if (contentChanged && post.approved_hash) {
    setStatus(id, STATUS.BORRADOR, { approved_hash: null, approved_at: null });
    logEvent(id, actor, 'aprobacion_anulada', { motivo: 'el contenido cambió después de aprobar' });
  }
  logEvent(id, actor, 'contenido_modificado', { campos: Object.keys(fields) });
}

// Fija la fecha y hora de publicación (por ejemplo, al aprobar). No toca el contenido: no anula aprobaciones.
export function definirFecha(id, scheduledAt, week, actor = 'titular') {
  const post = getPost(id);
  if (!post) throw new WorkflowError('Publicación inexistente');
  if ([STATUS.PUBLICANDO, STATUS.PUBLICADA, STATUS.VERIFICADA].includes(post.status)) throw new WorkflowError('La pieza ya está publicada o en publicación');
  if (post.fecha_definida && post.scheduled_at === scheduledAt) return;
  getDb().prepare('UPDATE posts SET scheduled_at = ?, week = ?, fecha_definida = 1, next_attempt_at = NULL, updated_at = ? WHERE id = ?').run(scheduledAt, week, now(), id);
  logEvent(id, actor, 'fecha_definida', { scheduled_at: scheduledAt });
}

// Resultado del control de calidad: deja la pieza lista para revisión humana o la bloquea.
export function submitForApproval(id, qa) {
  const post = getPost(id);
  if (![STATUS.BORRADOR, STATUS.QA_FALLIDA, STATUS.AJUSTES, STATUS.PENDIENTE].includes(post.status)) {
    throw new WorkflowError(`No se puede enviar a aprobación desde "${post.status}"`);
  }
  const status = qa.errors.length ? STATUS.QA_FALLIDA : STATUS.PENDIENTE;
  setStatus(id, status, { qa: JSON.stringify(qa), content_hash: computeHash(post) });
  logEvent(id, 'control_calidad', status, { errores: qa.errors.length, advertencias: qa.warnings.length });
  return status;
}

// Aprobación explícita de UNA pieza. `hashSeen` es el hash que mostraba el panel al aprobar.
export function approve(id, hashSeen, actor = 'titular') {
  const post = getPost(id);
  if (!post) throw new WorkflowError('Publicación inexistente');
  if (post.status !== STATUS.PENDIENTE) throw new WorkflowError(`Solo se aprueba desde "pendiente_aprobacion" (estado actual: ${post.status})`);
  if (!post.fecha_definida) throw new WorkflowError('Define la fecha y hora de publicación antes de aprobar.');
  const current = computeHash(post);
  if (!hashSeen || hashSeen !== current || current !== post.content_hash) {
    throw new WorkflowError('El contenido cambió desde que se mostró. Recarga y revisa de nuevo antes de aprobar.');
  }
  setStatus(id, STATUS.APROBADA, { approved_hash: current, approved_at: now(), attempts: 0, next_attempt_at: null, last_error: null });
  logEvent(id, actor, 'aprobada', { hash: current, scheduled_at: post.scheduled_at });
}

export function reject(id, comment, actor = 'titular') {
  const post = getPost(id);
  if ([STATUS.PUBLICANDO, STATUS.PUBLICADA, STATUS.VERIFICADA].includes(post.status)) throw new WorkflowError('La pieza ya está publicada o en publicación');
  setStatus(id, STATUS.RECHAZADA, { approved_hash: null, approved_at: null, review_comment: comment ?? '' });
  logEvent(id, actor, 'rechazada', { comentario: comment });
}

export function requestChanges(id, comment, actor = 'titular') {
  const post = getPost(id);
  if ([STATUS.PUBLICANDO, STATUS.PUBLICADA, STATUS.VERIFICADA].includes(post.status)) throw new WorkflowError('La pieza ya está publicada o en publicación');
  if (!comment?.trim()) throw new WorkflowError('Indica qué ajustes necesitas');
  setStatus(id, STATUS.AJUSTES, { approved_hash: null, approved_at: null, review_comment: comment });
  logEvent(id, actor, 'ajustes_solicitados', { comentario: comment });
}

// Retira una aprobación (antes de la hora de publicación).
export function revoke(id, actor = 'titular') {
  const post = getPost(id);
  if (post.status !== STATUS.APROBADA) throw new WorkflowError('Solo se puede retirar la aprobación de una pieza aprobada y aún no publicada');
  setStatus(id, STATUS.PENDIENTE, { approved_hash: null, approved_at: null });
  logEvent(id, actor, 'aprobacion_retirada');
}

// Toma una pieza para publicar. Atómico: solo una ejecución puede ganar, y solo si la aprobación sigue vigente.
export function claimForPublish(id) {
  const post = getPost(id);
  if (!post || post.status !== STATUS.APROBADA || !post.approved_hash) return null;
  if (computeHash(post) !== post.approved_hash) {
    setStatus(id, STATUS.PENDIENTE, { approved_hash: null, approved_at: null });
    logEvent(id, 'publicador', 'aprobacion_anulada', { motivo: 'el contenido no coincide con lo aprobado' });
    return null;
  }
  const r = getDb().prepare(
    `UPDATE posts SET status = 'publicando', updated_at = ? WHERE id = ? AND status = 'aprobada' AND approved_hash = ?`,
  ).run(now(), id, post.approved_hash);
  if (r.changes !== 1) return null;
  logEvent(id, 'publicador', 'publicando', { intento: post.attempts + 1 });
  return getPost(id);
}

export function saveProgress(id, progress) {
  getDb().prepare('UPDATE posts SET progress = ? WHERE id = ?').run(JSON.stringify(progress), id);
}

export function markPublished(id, { externalId, permalink }) {
  setStatus(id, STATUS.PUBLICADA, { external_id: externalId, permalink: permalink ?? null, published_at: now(), last_error: null });
  logEvent(id, 'publicador', 'publicada', { externalId, permalink });
}

export function markVerified(id) {
  setStatus(id, STATUS.VERIFICADA, { verified_at: now() });
  logEvent(id, 'publicador', 'verificada');
}

export function markRetry(id, error, nextAttemptAt, attempts) {
  setStatus(id, STATUS.APROBADA, { attempts, next_attempt_at: nextAttemptAt, last_error: error });
  logEvent(id, 'publicador', 'reintento_programado', { error, nextAttemptAt, attempts });
}

export function markFailed(id, error, attempts) {
  setStatus(id, STATUS.FALLIDA, { last_error: error, ...(attempts != null ? { attempts } : {}) });
  logEvent(id, 'publicador', 'fallida', { error });
}

export function markExpired(id) {
  setStatus(id, STATUS.VENCIDA, { approved_hash: null, approved_at: null });
  logEvent(id, 'publicador', 'vencida');
}

// Reintento manual tras un fallo: exige volver a aprobar (no se republica solo).
export function reopen(id, actor = 'titular') {
  const post = getPost(id);
  if (![STATUS.FALLIDA, STATUS.VENCIDA, STATUS.RECHAZADA].includes(post.status)) throw new WorkflowError('Solo se reabren piezas fallidas, vencidas o rechazadas');
  setStatus(id, STATUS.BORRADOR, { approved_hash: null, approved_at: null, attempts: 0, next_attempt_at: null, progress: '{}' });
  logEvent(id, actor, 'reabierta');
}
