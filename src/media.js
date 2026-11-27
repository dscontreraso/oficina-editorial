// Archivos que la persona sube para publicar tal cual: imágenes (JPG, PNG), animaciones (GIF) y video (MP4).
// Se guardan en data/uploads/<lote>/ y se inspeccionan al recibirlos: el tipo se determina por el contenido
// (firma del archivo), no solo por la extensión. Los límites vienen de la documentación oficial de LinkedIn (config.MEDIA).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { config, MEDIA } from './config.js';

export class MediaError extends Error {}

const UPLOADS = () => path.join(config.dataDir, 'uploads');

// Tipo real según los primeros bytes del archivo.
export function sniff(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { kind: 'image', ext: 'jpg', mime: 'image/jpeg' };
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { kind: 'image', ext: 'png', mime: 'image/png' };
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.subarray(0, 6).toString('latin1'))) return { kind: 'gif', ext: 'gif', mime: 'image/gif' };
  if (buf.length >= 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp') return { kind: 'video', ext: 'mp4', mime: 'video/mp4' };
  return null;
}

// Guarda un archivo recibido (flujo de bytes) y devuelve su ficha. Rechaza lo que LinkedIn no acepta.
export async function saveUpload(stream, originalName = 'archivo') {
  const lote = crypto.randomBytes(8).toString('hex');
  const dir = path.join(UPLOADS(), lote);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, 'recibido.part');
  let size = 0; const head = [];
  try {
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(tmp);
      stream.on('data', (c) => {
        size += c.length;
        if (size > MEDIA.video.maxBytes) { stream.destroy(); out.destroy(); reject(new MediaError('El archivo supera 500 MB, el máximo que acepta LinkedIn para video.')); return; }
        if (head.reduce((a, b) => a + b.length, 0) < 16) head.push(c);
        out.write(c);
      });
      stream.on('end', () => out.end(resolve));
      stream.on('error', reject); out.on('error', reject);
    });
    const tipo = sniff(Buffer.concat(head));
    if (!tipo) throw new MediaError('Formato no admitido. LinkedIn acepta imágenes JPG o PNG, animaciones GIF y video MP4.');
    const base = path.basename(String(originalName)).replace(/\.[^.]*$/, '').replace(/[^\w\-áéíóúñÁÉÍÓÚÑ ]+/g, '').trim().slice(0, 60) || 'archivo';
    const finalName = `${base}.${tipo.ext}`;
    fs.renameSync(tmp, path.join(dir, finalName));
    const file = path.posix.join('uploads', lote, finalName);
    return await inspect(file);
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

// Ficha de un archivo ya guardado: tipo, tamaño, dimensiones y cuadros (GIF). Lanza MediaError si no cumple.
export async function inspect(file) {
  const abs = resolveUpload(file);
  const size = fs.statSync(abs).size;
  const fd = fs.openSync(abs, 'r'); const head = Buffer.alloc(16); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
  const tipo = sniff(head);
  if (!tipo) throw new MediaError(`${path.basename(file)}: formato no admitido.`);
  const ficha = { file, kind: tipo.kind, mime: tipo.mime, bytes: size, name: path.basename(file) };
  if (tipo.kind === 'video') {
    if (size < MEDIA.video.minBytes) throw new MediaError(`${ficha.name}: el video pesa menos de 75 KB, el mínimo que acepta LinkedIn.`);
    return ficha;
  }
  const meta = await sharp(abs, { animated: true }).metadata().catch(() => null);
  if (!meta) throw new MediaError(`${ficha.name}: la imagen está dañada o no se pudo leer.`);
  const frames = meta.pages ?? 1;
  const height = meta.pageHeight ?? meta.height;
  Object.assign(ficha, { width: meta.width, height, frames });
  if (meta.width * height >= MEDIA.image.maxPixels) throw new MediaError(`${ficha.name}: ${meta.width}×${height} px supera el máximo de LinkedIn (menos de 36.152.320 píxeles).`);
  if (tipo.kind === 'gif' && frames > MEDIA.gif.maxFrames) throw new MediaError(`${ficha.name}: el GIF tiene ${frames} cuadros; LinkedIn admite hasta 250.`);
  return ficha;
}

// Solo rutas dentro de data/uploads (evita leer otros archivos del equipo).
export function resolveUpload(file) {
  const abs = path.resolve(config.dataDir, String(file));
  if (!abs.startsWith(UPLOADS() + path.sep) || !fs.existsSync(abs)) throw new MediaError(`Archivo no encontrado: ${file}`);
  return abs;
}

export const mediaKind = (file) => {
  const ext = path.extname(file).slice(1).toLowerCase();
  if (MEDIA.video.ext.includes(ext)) return 'video';
  if (MEDIA.gif.ext.includes(ext)) return 'gif';
  return 'image';
};

// Tipo de publicación según sus archivos: texto, imagen, varias imágenes (carrusel), GIF o video.
export function postMediaType(media = []) {
  if (!media.length) return 'texto';
  const kinds = media.map(mediaKind);
  if (kinds.includes('video')) return 'video';
  if (media.length > 1) return 'varias imagenes';
  return kinds[0] === 'gif' ? 'gif' : 'imagen';
}

// Reglas de combinación de LinkedIn: un video va solo; las imágenes (incluidos GIF) van de 1 a 20.
export function mediaRules(media = []) {
  const errors = [];
  const kinds = media.map(mediaKind);
  const videos = kinds.filter((k) => k === 'video').length;
  if (videos > 1) errors.push('LinkedIn admite un solo video por publicación.');
  if (videos && media.length > 1) errors.push('Un video no se puede combinar con imágenes en la misma publicación.');
  if (!videos && media.length > MEDIA.maxImages) errors.push(`${media.length} imágenes: LinkedIn admite hasta ${MEDIA.maxImages} por publicación.`);
  return errors;
}

export const contentType = (file) => ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', mp4: 'video/mp4' }[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream');
