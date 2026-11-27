// Convierte las láminas de marca de una publicación en imágenes JPEG para LinkedIn.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { config, SIZES, LIMITS } from '../config.js';
import { slideSvg } from './templates.js';

export async function svgToJpeg(svg, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await sharp(Buffer.from(svg)).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toFile(file);
}

// GIF animado: la línea avanza mes a mes y el último cuadro se queda en pantalla unos segundos.
// LinkedIn admite GIF de hasta 250 cuadros; se usan como máximo ~100.
export async function gifAnimado(slide, opts, file, { maxCuadros = 100, ms = 90, pausaFinal = 4000 } = {}) {
  const n = slide.chart.meses.length;
  const paso = Math.max(1, Math.ceil(n / maxCuadros));
  const idx = []; for (let k = 0; k < n; k += paso) idx.push(k);
  if (idx.at(-1) !== n - 1) idx.push(n - 1);
  const cuadros = [];
  for (const k of idx) cuadros.push(await sharp(Buffer.from(slideSvg(slide, { ...opts, hasta: k }))).png().toBuffer());
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await sharp(cuadros, { join: { animated: true } })
    .gif({ delay: idx.map((_, i) => (i === idx.length - 1 ? pausaFinal : ms)), loop: 0, effort: 7 })
    .toFile(file);
  return { cuadros: idx.length };
}

export function sizeFor() {
  return SIZES.linkedin;
}

// Genera las imágenes de una publicación y devuelve sus rutas relativas a data/.
export async function renderPost(post) {
  const { w: W, h: H } = sizeFor(post);
  const max = LIMITS.linkedin.images;
  const slides = (post.visual?.slides ?? []).slice(0, max);
  const dir = path.join(config.dataDir, 'media', String(post.id));
  fs.rmSync(dir, { recursive: true, force: true });
  const out = [];
  for (let i = 0; i < slides.length; i++) {
    if (slides[i].kind === 'grafico_animado') {
      const rel = path.posix.join('media', String(post.id), `${String(i + 1).padStart(2, '0')}.gif`);
      await gifAnimado(slides[i], { W, H, index: i, total: slides.length, pillar: post.pillar }, path.join(config.dataDir, rel));
      out.push(rel);
      continue;
    }
    const rel = path.posix.join('media', String(post.id), `${String(i + 1).padStart(2, '0')}.jpg`);
    await svgToJpeg(slideSvg(slides[i], { W, H, index: i, total: slides.length, pillar: post.pillar }), path.join(config.dataDir, rel));
    out.push(rel);
  }
  return out;
}
