// Control de calidad determinista. Un "error" bloquea la aprobación; una "advertencia" se muestra en el panel
// para que la persona decida.
import fs from 'node:fs';
import path from 'node:path';
import { config, LIMITS, PILLARS, MEDIA } from './config.js';
import { getDb } from './db.js';
import { mediaKind, mediaRules } from './media.js';

const EMOJI_RE = /\p{Extended_Pictographic}/gu;
const PLACEHOLDER_RE = /\[[^\]]*\]|XX+\s?%|\bTODO\b|lorem ipsum|\bPENDIENTE\b/i;
const FORMATS_SIN_FUENTE = new Set(['reflexion', 'pregunta', 'cita']);

export function runQa(post, { nowMs = Date.now() } = {}) {
  const errors = []; const warnings = [];
  const lim = LIMITS.linkedin;
  const tags = post.hashtags ?? [];
  const tagLine = tags.map((h) => `#${String(h).replace(/^#/, '')}`).join(' ');
  const manual = post.origin === 'manual';

  if (post.platform !== 'linkedin') errors.push('El aplicativo solo publica en LinkedIn');
  if (!PILLARS[post.pillar]) errors.push(`Pilar temático desconocido: ${post.pillar}`);
  if (!post.body?.trim()) errors.push('El texto está vacío');
  if (PLACEHOLDER_RE.test(post.body ?? '')) errors.push('El texto contiene marcadores de posición sin resolver ([…], TODO, XX %)');

  const n = [...((post.body ?? '') + (tagLine ? '\n\n' + tagLine : ''))].length;
  if (n > lim.chars) errors.push(`${n} caracteres con hashtags (máximo ${lim.chars})`);

  if (tags.length > lim.hashtags) warnings.push(`${tags.length} hashtags (recomendado: máximo ${lim.hashtags})`);
  if (tags.some((h) => /\s/.test(h))) errors.push('Hay hashtags con espacios');
  const emojis = ((post.body ?? '').match(EMOJI_RE) ?? []).length;
  if (emojis > 3) warnings.push(`${emojis} emojis: la línea editorial pide uso mínimo`);

  // Fuentes y afirmaciones. En las piezas escritas a mano la persona responde por su texto:
  // la falta de fuentes es una advertencia, no un bloqueo.
  const sources = post.sources ?? [];
  for (const s of sources) {
    if (!/^https?:\/\//.test(s.url ?? '')) errors.push(`Fuente sin enlace válido: ${s.title ?? '(sin título)'}`);
  }
  for (const c of post.claims ?? []) {
    if (c.type === 'hecho' && !c.source_url) errors.push(`Afirmación presentada como hecho sin fuente: "${String(c.text).slice(0, 80)}"`);
  }
  const conCifras = /\d/.test((post.body ?? '').replace(/https?:\/\/\S+/g, ''));
  if (manual) {
    if (conCifras && !sources.length) warnings.push('El texto contiene cifras y no declara fuentes. Si citas datos, agrega la fuente en el texto o en el campo de fuentes.');
  } else {
    if (!sources.length && !FORMATS_SIN_FUENTE.has(post.format)) errors.push('La pieza no declara ninguna fuente verificable');
    if (conCifras && !sources.length) errors.push('El texto contiene cifras pero no hay fuentes');
  }

  // Láminas de marca
  const slides = post.visual?.slides ?? [];
  slides.forEach((sl, i) => {
    if (['dato', 'grafico'].includes(sl.kind) && !sl.source?.trim()) errors.push(`Lámina ${i + 1} (${sl.kind}): falta la fuente del dato`);
    if (sl.kind === 'grafico_animado') {
      const ch = sl.chart ?? {};
      if (!sl.source?.trim()) errors.push(`Lámina ${i + 1} (gráfico animado): falta la fuente de los datos`);
      if (!(ch.meses?.length >= 2) || !ch.series?.length || ch.series.some((se) => se.valores?.length !== ch.meses.length)) errors.push(`Lámina ${i + 1}: el gráfico animado tiene series incompletas`);
    }
    if (sl.kind === 'grafico') {
      const ch = sl.chart ?? {};
      if (!(ch.series?.length >= 2)) errors.push(`Lámina ${i + 1}: el gráfico necesita al menos dos observaciones`);
      if (!ch.unit) errors.push(`Lámina ${i + 1}: el gráfico no indica unidad de medida`);
      if (!ch.consulted) warnings.push(`Lámina ${i + 1}: el gráfico no indica fecha de consulta`);
    }
  });

  // Archivos que se publican (imágenes de marca o archivos subidos)
  for (const e of mediaRules(post.media ?? [])) errors.push(e);
  for (const rel of post.media ?? []) {
    const abs = path.join(config.dataDir, rel);
    if (!fs.existsSync(abs)) { errors.push(`Falta el archivo ${rel}`); continue; }
    if (mediaKind(rel) === 'video') {
      const b = fs.statSync(abs).size;
      if (b < MEDIA.video.minBytes || b > MEDIA.video.maxBytes) errors.push(`${path.basename(rel)}: el video debe pesar entre 75 KB y 500 MB`);
    }
  }
  const archivos = post.visual?.archivos ?? [];
  if (archivos.some((a) => a.kind === 'video')) warnings.push('Video: LinkedIn exige que dure entre 3 segundos y 30 minutos. El sistema no mide la duración; confírmala antes de aprobar.');
  const sinAlt = archivos.filter((a) => a.kind !== 'video' && !String(a.alt ?? '').trim()).length;
  if (sinAlt) warnings.push(`${sinAlt} imagen(es) sin texto alternativo (descripción para personas que usan lector de pantalla).`);

  // Programación y duplicados
  if (post.fecha_definida !== 0 && Date.parse(post.scheduled_at) <= nowMs) warnings.push('La fecha programada ya pasó: reprograma antes de aprobar (si apruebas así, sale en menos de un minuto)');
  const dup = getDb().prepare(
    `SELECT id FROM posts WHERE platform = 'linkedin' AND id != ? AND body = ? AND status NOT IN ('rechazada') LIMIT 1`,
  ).get(post.id ?? -1, post.body);
  if (dup) errors.push(`Texto idéntico al de la publicación #${dup.id}`);

  return { errors, warnings, checked_at: new Date(nowMs).toISOString() };
}
