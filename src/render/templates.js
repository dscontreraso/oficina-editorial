// Sistema de plantillas. Cada lámina se describe con datos ({kind, title, ...}) y aquí se convierte en SVG.
// La identidad (colores, tipografías, escala) viene de brand/brand.json; la firma visual es constante:
// filete bermellón sobre el antetítulo, cuadrado bermellón + nombre al pie, numeración a la derecha.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, config, PILLARS } from '../config.js';

const brand = JSON.parse(fs.readFileSync(path.join(ROOT, 'brand', 'brand.json'), 'utf8'));
const C = Object.fromEntries(Object.entries(brand.colors).map(([k, v]) => [k, v.hex]));
const F = brand.fonts;

export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Ajuste de línea por ancho estimado (em medio por carácter). Conservador para no desbordar.
export function wrap(text, size, maxWidth, em = 0.54) {
  const maxChars = Math.max(6, Math.floor(maxWidth / (size * em)));
  const lines = [];
  for (const para of String(text ?? '').split(/\n+/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (line && (line + ' ' + word).length > maxChars) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
    }
    if (line) lines.push(line);
  }
  return lines;
}

// Reduce el cuerpo de letra hasta que el texto quepa en `maxLines`.
function fit(text, size, maxWidth, maxLines, em, min = 0.55) {
  let s = size; let lines = wrap(text, s, maxWidth, em);
  while (lines.length > maxLines && s > size * min) { s *= 0.94; lines = wrap(text, s, maxWidth, em); }
  if (lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] = lines[maxLines - 1].replace(/.{0,2}$/, '…'); }
  return { size: s, lines };
}

function text(lines, x, y, size, { fill, font = F.texto, weight = 400, lh = 1.3, anchor = 'start', italic = false, spacing = 0 } = {}) {
  const t = lines.map((l, i) => `<tspan x="${x}" dy="${i === 0 ? 0 : size * lh}">${esc(l)}</tspan>`).join('');
  return `<text x="${x}" y="${y}" font-family="${esc(font)}" font-size="${size.toFixed(1)}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${italic ? ' font-style="italic"' : ''}${spacing ? ` letter-spacing="${spacing}"` : ''}>${t}</text>`;
}

const fmt = (n) => new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 }).format(n);

function frame({ W, H, s, m, dark, kicker, index, total }) {
  const fg = dark ? C.papel : C.tinta; const mute = C.niebla;
  const sz = brand.escala;
  let out = `<rect width="${W}" height="${H}" fill="${dark ? C.tinta : C.papel}"/>`;
  // Antetítulo con filete de firma
  out += `<rect x="${m}" y="${m}" width="${64 * s}" height="${6 * s}" fill="${C.bermellon}"/>`;
  if (kicker) out += text([kicker.toUpperCase()], m, m + 46 * s, sz.kicker * s, { fill: dark ? C.niebla : C.pizarra, weight: 600, spacing: 3 * s });
  // Pie: firma
  const by = H - m;
  out += `<rect x="${m}" y="${by - 26 * s}" width="${26 * s}" height="${26 * s}" fill="${C.bermellon}"/>`;
  out += text([config.brandName], m + 42 * s, by - 5 * s, sz.firma * s, { fill: fg, weight: 600 });
  const nameW = config.brandName.length * sz.firma * s * 0.56;
  out += text([config.brandHandle], m + 42 * s + nameW + 14 * s, by - 5 * s, sz.firma * s, { fill: mute });
  if (total > 1) out += text([`${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`], W - m, by - 5 * s, sz.firma * s, { fill: mute, anchor: 'end' });
  return out;
}

function sourceNote(slide, { W, H, s, m, dark }) {
  const parts = [];
  if (slide.source) parts.push(`Fuente: ${slide.source}`);
  const ch = slide.chart;
  if (ch?.unit) parts.push(`Unidad: ${ch.unit}`);
  if (ch?.consulted) parts.push(`Consulta: ${ch.consulted}`);
  if (ch?.methodology) parts.push(ch.methodology);
  if (!parts.length) return { svg: '', h: 0 };
  // Nunca se recorta la nota de fuente en silencio: primero se reduce la letra para que quepa en 3 líneas.
  let size = brand.escala.nota * s;
  let lines = wrap(parts.join(' · '), size, W - 2 * m, 0.5);
  while (lines.length > 3 && size > 17 * s) { size *= 0.94; lines = wrap(parts.join(' · '), size, W - 2 * m, 0.5); }
  lines = lines.slice(0, 4);
  const y = H - m - 60 * s - (lines.length - 1) * size * 1.3;
  return { svg: text(lines, m, y, size, { fill: dark ? C.niebla : C.niebla }), h: lines.length * size * 1.3 + 30 * s };
}

const KINDS = {
  portada(sl, g) {
    const { W, H, s, m } = g; const sz = brand.escala; const w = W - 2 * m;
    const t = fit(sl.title, sz.titulo * s, w, 6, 0.5);
    const sub = sl.subtitle ? wrap(sl.subtitle, sz.subtitulo * s, w, 0.5).slice(0, 4) : [];
    const block = t.lines.length * t.size * 1.12 + (sub.length ? 40 * s + sub.length * sz.subtitulo * s * 1.35 : 0);
    let y = Math.max(m + 150 * s, (H - block) / 2 + t.size * 0.8);
    let out = text(t.lines, m, y, t.size, { fill: C.papel, font: F.titulares, weight: 700, lh: 1.12 });
    y += (t.lines.length - 1) * t.size * 1.12 + 40 * s + sz.subtitulo * s;
    if (sub.length) out += text(sub, m, y, sz.subtitulo * s, { fill: C.niebla, lh: 1.35 });
    if (g.total > 1) out += text(['Desliza →'], W - m, m + 46 * s, sz.kicker * s, { fill: C.bermellon, weight: 600, anchor: 'end' });
    return out;
  },

  lamina(sl, g) {
    const { W, H, s, m } = g; const sz = brand.escala; const w = W - 2 * m;
    let y = m + 190 * s; let out = '';
    if (sl.value) { out += text([sl.value], m, y, 110 * s, { fill: C.bermellon, font: F.titulares, weight: 700 }); y += 110 * s; }
    const t = fit(sl.title, 62 * s, w, 4, 0.5);
    out += text(t.lines, m, y, t.size, { fill: C.tinta, font: F.titulares, weight: 700, lh: 1.15 });
    y += t.lines.length * t.size * 1.15 + 34 * s;
    const maxBody = Math.max(3, Math.floor((H - m - 110 * s - y) / (sz.cuerpo * s * 1.4)));
    const b = fit(sl.body, sz.cuerpo * s, w, maxBody, 0.5, 0.7);
    out += text(b.lines, m, y, b.size, { fill: C.tinta, lh: 1.4 });
    return out;
  },

  dato(sl, g) {
    const { W, H, s, m } = g; const sz = brand.escala; const w = W - 2 * m;
    const note = sourceNote(sl, g);
    const v = fit(sl.value, sz.dato * s, w, 1, 0.7, 0.3);
    const label = wrap(sl.title, 56 * s, w, 0.5).slice(0, 3);
    const ctx = sl.body ? wrap(sl.body, 36 * s, w, 0.5).slice(0, 5) : [];
    const block = v.size + 30 * s + label.length * 56 * s * 1.2 + (ctx.length ? 30 * s + ctx.length * 36 * s * 1.4 : 0);
    let y = Math.max(m + 120 * s + v.size * 0.8, (H - note.h - block) / 2 + v.size * 0.85);
    let out = text(v.lines, m, y, v.size, { fill: C.bermellon, font: F.titulares, weight: 700 });
    y += 40 * s + 56 * s;
    out += text(label, m, y, 56 * s, { fill: C.papel, font: F.titulares, weight: 700, lh: 1.2 });
    y += (label.length - 1) * 56 * s * 1.2 + 34 * s + 36 * s;
    if (ctx.length) out += text(ctx, m, y, 36 * s, { fill: C.niebla, lh: 1.4 });
    return out + note.svg;
  },

  cita(sl, g) {
    const { W, H, s, m } = g; const w = W - 2 * m;
    const q = fit(sl.body || sl.title, 64 * s, w, 9, 0.5, 0.6);
    const block = q.lines.length * q.size * 1.3;
    let y = Math.max(m + 300 * s, (H - block) / 2 + q.size);
    let out = text(['“'], m - 8 * s, y - q.size * 0.9, 260 * s, { fill: C.bermellon, font: F.titulares, weight: 700 });
    out += text(q.lines, m, y, q.size, { fill: C.tinta, font: F.titulares, italic: true, lh: 1.3 });
    y += block + 30 * s;
    if (sl.author) out += text([`— ${sl.author}`], m, y, 34 * s, { fill: C.pizarra, weight: 600 });
    if (sl.source) out += text(wrap(sl.source, 26 * s, w, 0.5).slice(0, 2), m, y + 48 * s, 26 * s, { fill: C.niebla });
    return out;
  },

  actualidad(sl, g) {
    const { W, H, s, m } = g; const w = W - 2 * m;
    const t = fit(sl.title, 66 * s, w, 4, 0.5);
    let y = m + 150 * s;
    let out = text(t.lines, m, y, t.size, { fill: C.tinta, font: F.titulares, weight: 700, lh: 1.14 });
    y += t.lines.length * t.size * 1.14 + 20 * s;
    const rows = (sl.rows ?? []).slice(0, 3);
    const note = sourceNote(sl, g);
    const avail = H - m - 70 * s - note.h - y;
    const rowH = rows.length ? avail / rows.length : 0;
    const bodySize = Math.min(36 * s, rowH / 5.2);
    rows.forEach((r, i) => {
      const ry = y + i * rowH;
      out += `<rect x="${m}" y="${ry}" width="${w}" height="${1.5 * s}" fill="${C.linea}"/>`;
      out += text([String(r.label).toUpperCase()], m, ry + 44 * s, 24 * s, { fill: C.bermellon, weight: 700, spacing: 2.5 * s });
      const maxL = Math.max(1, Math.floor((rowH - 70 * s) / (bodySize * 1.38)));
      out += text(fit(r.text, bodySize, w, maxL, 0.5, 0.75).lines, m, ry + 44 * s + bodySize * 1.5, bodySize, { fill: C.tinta, lh: 1.38 });
    });
    return out + note.svg;
  },

  grafico(sl, g) {
    const { W, H, s, m } = g; const w = W - 2 * m;
    // Títulos largos (hasta ~5 líneas): la letra se reduce antes de recortar el texto.
    const t = fit(sl.title, 54 * s, w, 5, 0.52, 0.6);
    let y = m + 140 * s;
    let out = text(t.lines, m, y, t.size, { fill: C.tinta, font: F.titulares, weight: 700, lh: 1.15 });
    y += (t.lines.length - 1) * t.size * 1.15 + 20 * s;
    if (sl.subtitle) { y += 34 * s; out += text(wrap(sl.subtitle, 30 * s, w, 0.5).slice(0, 2), m, y, 30 * s, { fill: C.pizarra }); y += 30 * s; }
    const note = sourceNote(sl, g);
    const top = y + 40 * s; const bottom = H - m - 80 * s - note.h;
    const series = (sl.chart?.series ?? []).filter((p) => Number.isFinite(Number(p.value))).map((p) => ({ label: String(p.label), value: Number(p.value), destacar: p.destacar === true }));
    if (series.length) out += sl.chart.type === 'line' ? lineChart(series, m, top, w, bottom - top, s) : barChart(series.slice(0, 10), m, top, w, bottom - top, s);
    return out + note.svg;
  },

  cierre(sl, g) {
    const { W, H, s, m } = g; const w = W - 2 * m;
    const t = fit(sl.title, 72 * s, w, 5, 0.5);
    const b = sl.body ? wrap(sl.body, 38 * s, w, 0.5).slice(0, 4) : [];
    const block = t.lines.length * t.size * 1.15 + (b.length ? 40 * s + b.length * 38 * s * 1.4 : 0);
    let y = (H - block) / 2 + t.size * 0.8;
    let out = text(t.lines, m, y, t.size, { fill: C.papel, font: F.titulares, weight: 700, lh: 1.15 });
    y += (t.lines.length - 1) * t.size * 1.15 + 40 * s + 38 * s;
    if (b.length) out += text(b, m, y, 38 * s, { fill: C.niebla, lh: 1.4 });
    return out;
  },
};

// Barras horizontales con etiqueta directa: se leen sin leyenda ni ejes.
function barChart(series, x, y, w, h, s) {
  const labelW = w * 0.34; const valW = 150 * s; const barMax = w - labelW - valW;
  const rowH = Math.min(h / series.length, 110 * s); const barH = rowH * 0.52;
  const max = Math.max(...series.map((p) => p.value), 0); const min = Math.min(...series.map((p) => p.value), 0);
  const span = max - min || 1; const zero = x + labelW + (-min / span) * barMax;
  // Se destacan las barras marcadas con `destacar: true`; si no hay ninguna, la de mayor magnitud.
  const marcadas = series.filter((p) => p.destacar);
  const top = series.reduce((a, b) => (Math.abs(b.value) > Math.abs(a.value) ? b : a));
  const isHi = (p) => (marcadas.length ? marcadas.includes(p) : p === top);
  // Mismo número de decimales en todas las cifras (11 → «11,0» si otras llevan un decimal).
  const dec = Math.min(2, Math.max(0, ...series.map((p) => (String(p.value).split('.')[1] || '').length)));
  const fmtB = (n) => new Intl.NumberFormat('es-CO', { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(n);
  let out = `<rect x="${zero}" y="${y}" width="${1.5 * s}" height="${rowH * series.length}" fill="${C.linea}"/>`;
  series.forEach((p, i) => {
    const cy = y + i * rowH + rowH / 2; const len = (Math.abs(p.value) / span) * barMax;
    const bx = p.value >= 0 ? zero : zero - len; const hi = isHi(p);
    out += text(fit(p.label, 28 * s, labelW - 16 * s, 2, 0.5, 0.75).lines, x, cy + 4 * s, 28 * s, { fill: C.tinta, lh: 1.15 });
    out += `<rect x="${bx}" y="${cy - barH / 2}" width="${Math.max(len, 2)}" height="${barH}" fill="${hi ? C.bermellon : C.pizarra}"/>`;
    const vx = p.value >= 0 ? bx + len + 12 * s : bx - 12 * s;
    out += text([fmtB(p.value)], vx, cy + 11 * s, 30 * s, { fill: C.tinta, weight: 700, anchor: p.value >= 0 ? 'start' : 'end' });
  });
  return out;
}

function lineChart(series, x, y, w, h, s) {
  const padR = 130 * s; const padB = 50 * s; const pw = w - padR; const ph = h - padB;
  const vals = series.map((p) => p.value); const max = Math.max(...vals); const min = Math.min(...vals);
  const span = max - min || 1; const lo = min - span * 0.12; const hiV = max + span * 0.12;
  const px = (i) => x + (series.length === 1 ? pw / 2 : (i / (series.length - 1)) * pw);
  const py = (v) => y + ph - ((v - lo) / (hiV - lo)) * ph;
  let out = '';
  for (const v of [min, max]) {
    out += `<rect x="${x}" y="${py(v)}" width="${pw}" height="${1.5 * s}" fill="${C.linea}"/>`;
  }
  out += `<polyline fill="none" stroke="${C.pizarra}" stroke-width="${5 * s}" stroke-linejoin="round" stroke-linecap="round" points="${series.map((p, i) => `${px(i).toFixed(1)},${py(p.value).toFixed(1)}`).join(' ')}"/>`;
  const last = series.length - 1;
  out += `<circle cx="${px(0)}" cy="${py(series[0].value)}" r="${8 * s}" fill="${C.pizarra}"/>`;
  out += `<circle cx="${px(last)}" cy="${py(series[last].value)}" r="${11 * s}" fill="${C.bermellon}"/>`;
  out += text([fmt(series[0].value)], px(0), py(series[0].value) - 22 * s, 28 * s, { fill: C.pizarra, weight: 700 });
  out += text([fmt(series[last].value)], px(last) + 20 * s, py(series[last].value) + 12 * s, 38 * s, { fill: C.bermellon, weight: 700 });
  out += text([series[0].label], x, y + h - 6 * s, 26 * s, { fill: C.niebla });
  if (last > 0) out += text([series[last].label], x + pw, y + h - 6 * s, 26 * s, { fill: C.niebla, anchor: 'end' });
  return out;
}

const DARK = new Set(['portada', 'dato', 'cierre']);
// Plantillas que Claude puede usar. El gráfico animado queda fuera a propósito: solo se arma con series
// oficiales descargadas por el aplicativo (src/datos.js), nunca con cifras transcritas.
export const SLIDE_KINDS = Object.keys(KINDS);

export function slideSvg(slide, { W, H, index = 0, total = 1, pillar, hasta }) {
  const s = Math.min(W, H) / 1080; const m = brand.margen * s;
  if (slide.kind === 'grafico_animado') {
    const g = { W, H, s, m, dark: false, index, total, kicker: slide.kicker || PILLARS[pillar] || '' };
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${frame(g)}${graficoAnimado(slide, g, hasta)}</svg>`;
  }
  const kind = KINDS[slide.kind] ? slide.kind : 'lamina';
  const g = { W, H, s, m, dark: DARK.has(kind), index, total, kicker: slide.kicker || PILLARS[pillar] || '' };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${frame(g)}${KINDS[kind](slide, g)}</svg>`;
}

// ---------- Gráfico animado (un cuadro del GIF) ----------
// slide.chart = { unit, consulted, methodology, y: {min, max, paso}, meses: ['AAAA-MM', …],
//   series: [{ nombre, color: 'pizarra'|'bermellon', valores: [número por mes], escalonada }] }
// `hasta` = índice del último mes visible en este cuadro (la línea se dibuja progresivamente).
const MES_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const etiquetaMes = (k) => `${MES_CORTO[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`;
function graficoAnimado(sl, g, hasta) {
  const { W, H, s, m } = g; const w = W - 2 * m; const ch = sl.chart;
  // Cifras con los decimales de cada serie (p. ej. la inflación del DANE siempre con dos: 6,30).
  const num = (se, v) => (se.decimales == null ? fmt(v) : new Intl.NumberFormat('es-CO', { minimumFractionDigits: se.decimales, maximumFractionDigits: se.decimales }).format(v));
  const n = ch.meses.length; const k = Math.max(0, Math.min(hasta ?? n - 1, n - 1));
  const t = fit(sl.title, 54 * s, w, 3, 0.52, 0.6);
  let y = m + 140 * s;
  let out = text(t.lines, m, y, t.size, { fill: C.tinta, font: F.titulares, weight: 700, lh: 1.15 });
  y += (t.lines.length - 1) * t.size * 1.15 + 20 * s;
  if (sl.subtitle) { y += 34 * s; out += text(wrap(sl.subtitle, 30 * s, w, 0.5).slice(0, 2), m, y, 30 * s, { fill: C.pizarra }); y += 30 * s; }
  // Fecha del cuadro y valores vigentes (la "leyenda viva")
  y += 70 * s;
  out += text([etiquetaMes(ch.meses[k])], m, y, 60 * s, { fill: C.tinta, font: F.titulares, weight: 700 });
  y += 20 * s;
  ch.series.forEach((se, i) => {
    const v = se.valores[k]; const cy = y + 32 * s + i * 44 * s;
    out += `<rect x="${m}" y="${cy - 20 * s}" width="${30 * s}" height="${8 * s}" fill="${C[se.color] ?? C.pizarra}"/>`;
    out += text([`${se.nombre}: ${v == null ? 's/d' : num(se, v) + ' ' + (ch.unit === '%' ? '%' : ch.unit)}`], m + 44 * s, cy - 6 * s, 30 * s, { fill: C.tinta, weight: 600 });
  });
  y += 20 * s + ch.series.length * 44 * s + 20 * s;
  // Área del gráfico
  const note = sourceNote(sl, g);
  const left = m + 60 * s; const right = W - m - 110 * s; const top = y + 10 * s; const bottom = H - m - 80 * s - note.h - 40 * s;
  const { min: lo, max: hi, paso } = ch.y;
  const px = (i) => left + (i / (n - 1)) * (right - left);
  const py = (v) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  for (let v = lo; v <= hi + 1e-9; v += paso) {
    out += `<rect x="${left}" y="${py(v)}" width="${right - left}" height="${1.5 * s}" fill="${C.linea}"/>`;
    out += text([fmt(v)], left - 14 * s, py(v) + 8 * s, 22 * s, { fill: C.niebla, anchor: 'end' });
  }
  ch.meses.forEach((mes, i) => { if (mes.endsWith('-01')) out += text([mes.slice(0, 4)], px(i), bottom + 34 * s, 22 * s, { fill: C.niebla, anchor: 'middle' }); });
  for (const se of ch.series) {
    const col = C[se.color] ?? C.pizarra; const pts = [];
    for (let i = 0; i <= k; i++) {
      const v = se.valores[i]; if (v == null) continue;
      // Serie escalonada: el valor cambia de golpe (p. ej. el salario mínimo cada enero).
      if (se.escalonada && pts.length && se.valores[i - 1] != null && se.valores[i - 1] !== v) pts.push(`${px(i).toFixed(1)},${py(se.valores[i - 1]).toFixed(1)}`);
      pts.push(`${px(i).toFixed(1)},${py(v).toFixed(1)}`);
    }
    if (pts.length > 1) out += `<polyline fill="none" stroke="${col}" stroke-width="${(se.escalonada ? 4 : 5) * s}" stroke-linejoin="round" stroke-linecap="round" points="${pts.join(' ')}"/>`;
    const v = se.valores[k];
    if (v != null) {
      out += `<circle cx="${px(k)}" cy="${py(v)}" r="${10 * s}" fill="${col}"/>`;
      out += text([num(se, v)], px(k) + 16 * s, py(v) + 9 * s, 28 * s, { fill: col, weight: 700 });
    }
  }
  return out + note.svg;
}

export { brand };
