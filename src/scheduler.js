// Publicador de LinkedIn. Es código determinista, no un modelo: revisa cada 30 segundos qué piezas
// APROBADAS llegaron a su hora y las publica. Reglas de seguridad:
//  - Solo toma piezas en estado "aprobada" cuya aprobación coincide con el contenido actual.
//  - Reintenta únicamente fallos ocurridos antes de crear la publicación (seguros). Si el resultado es
//    incierto, se detiene y alerta: nunca arriesga un duplicado.
//  - Si el equipo estuvo apagado y la hora pasó hace más de GRACE_MINUTES, marca "vencida" y avisa.
import { config } from './config.js';
import { getDb, hydrate, getPost, addAlert } from './db.js';
import { claimForPublish, saveProgress, markPublished, markVerified, markRetry, markFailed, markExpired, STATUS } from './workflow.js';
import { getPublishers } from './publishers/index.js';
import { collectMetrics } from './analytics.js';

// Al arrancar: una pieza que quedó en "publicando" significa que el proceso murió a mitad de envío.
export function recoverInterrupted() {
  const rows = getDb().prepare(`SELECT id, title, platform FROM posts WHERE status = 'publicando'`).all();
  for (const r of rows) {
    markFailed(r.id, 'El proceso se interrumpió durante la publicación; el resultado es incierto.');
    addAlert('error', `Publicación #${r.id} (${r.platform}) interrumpida a mitad de envío. Revisa en la red si alcanzó a salir antes de reabrirla.`, r.id);
  }
  return rows.length;
}

export async function tick({ nowMs = Date.now(), publishers = getPublishers() } = {}) {
  const nowIso = new Date(nowMs).toISOString();
  const due = getDb().prepare(
    `SELECT * FROM posts WHERE platform = 'linkedin' AND status = 'aprobada' AND scheduled_at <= ? AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY scheduled_at`,
  ).all(nowIso, nowIso).map(hydrate);
  const results = [];

  for (const p of due) {
    if (p.attempts === 0 && nowMs - Date.parse(p.scheduled_at) > config.graceMinutes * 60_000) {
      markExpired(p.id);
      addAlert('warn', `Publicación #${p.id} (${p.platform}) venció: su hora pasó hace más de ${config.graceMinutes} min sin que el sistema estuviera activo. Reprograma y aprueba de nuevo.`, p.id);
      results.push({ id: p.id, result: 'vencida' });
      continue;
    }
    const post = claimForPublish(p.id);
    if (!post) { results.push({ id: p.id, result: 'no_reclamada' }); continue; }
    const pub = publishers.linkedin;
    try {
      const out = await pub.publish(post, { saveProgress: (pr) => saveProgress(post.id, pr) });
      markPublished(post.id, out);
      results.push({ id: post.id, result: 'publicada' });
      try {
        const v = await pub.verify(getPost(post.id));
        if (v) {
          if (v.permalink) getDb().prepare('UPDATE posts SET permalink = ? WHERE id = ?').run(v.permalink, post.id);
          markVerified(post.id);
        } else addAlert('warn', `Publicación #${post.id} (${post.platform}) enviada pero no se pudo verificar. Compruébala en la red.`, post.id);
      } catch (err) {
        addAlert('warn', `Publicación #${post.id} (${post.platform}) enviada; la verificación falló: ${err.message}`, post.id);
      }
    } catch (err) {
      const attempts = post.attempts + 1;
      const msg = String(err.message ?? err).slice(0, 600);
      if (err.retryable && attempts < config.maxAttempts) {
        const wait = config.backoffMinutes[Math.min(attempts - 1, config.backoffMinutes.length - 1)];
        markRetry(post.id, msg, new Date(nowMs + wait * 60_000).toISOString(), attempts);
        results.push({ id: post.id, result: 'reintento', en_min: wait });
      } else {
        markFailed(post.id, msg, attempts);
        addAlert('error', err.ambiguous
          ? `Publicación #${post.id} (${post.platform}): resultado INCIERTO. Revisa en la red si salió antes de reabrirla. Detalle: ${msg}`
          : `Publicación #${post.id} (${post.platform}) falló tras ${attempts} intento(s): ${msg}`, post.id);
        results.push({ id: post.id, result: 'fallida' });
      }
    }
  }
  return results;
}

let timer; let busy = false;
export function startScheduler({ onPlan } = {}) {
  recoverInterrupted();
  let lastHourly = 0;
  const loop = async () => {
    if (busy) return; busy = true;
    try {
      await tick();
      if (Date.now() - lastHourly > 3_600_000) { lastHourly = Date.now(); await collectMetrics().catch((e) => addAlert('warn', `Recolección de métricas: ${e.message}`)); await onPlan?.(); }
    } catch (err) { addAlert('error', `Error del programador: ${err.message}`); } finally { busy = false; }
  };
  timer = setInterval(loop, 30_000);
  loop();
}
export function stopScheduler() { clearInterval(timer); }
export { STATUS };
