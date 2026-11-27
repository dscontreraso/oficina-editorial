// Importa el Excel de estadísticas que LinkedIn deja exportar a cualquier miembro
// (Análisis → publicaciones → Exportar). Formato verificado con una exportación real en español (nov. 2026):
//  - Hoja con encabezado "URL de la publicación" + métricas completas ("Publicaciones más recientes"):
//    cifras acumuladas de cada publicación reciente.
//  - Hoja "Publicaciones principales": dos listas (por interacciones y por impresiones) con cifras del PERIODO
//    exportado; solo se usan si el periodo cubre la publicación completa (empieza antes de su fecha).
//  - "Total de seguidores el DD/MM/AAAA": se registra en el historial de seguidores.
// Cada fila se empareja con una pieza por el identificador que trae la URL (…-share-<ID>-…), que es el
// mismo que LinkedIn devolvió al publicar (urn:li:share:<ID>). Las publicaciones que no salieron del
// aplicativo se cuentan pero no se importan.
import { getDb, kvGet, kvSet } from './db.js';
import { readXlsx } from './xlsx.js';
import { saveMetrics } from './analytics.js';

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
// Encabezados en español (verificados). Los equivalentes en inglés son una suposición razonable, no verificada.
const COLUMNAS = {
  url: ['url de la publicacion', 'post url'],
  fecha: ['fecha de publicacion', 'post publish date'],
  impressions: ['impresiones', 'impressions'],
  reach: ['miembros alcanzados', 'members reached'],
  followers_gained: ['seguidores obtenidos', 'followers gained'],
  profile_views: ['visualizaciones del perfil', 'profile viewers from this post', 'profile views'],
  reactions: ['reacciones', 'reactions'],
  comments: ['comentarios', 'comments'],
  shares: ['veces compartido', 'reposts', 'shares'],
  saves: ['veces guardado', 'saves'],
  sends: ['envios', 'sends on linkedin', 'sends'],
  interactions: ['interacciones', 'engagements'],
};
const numero = (v) => { const s = String(v ?? '').replace(/[\s ]/g, '').replace(/\./g, '').replace(',', '.'); return s === '' || !Number.isFinite(Number(s)) ? null : Number(s); };
const shareId = (url) => /(?:share|ugcPost|activity)[-:](\d{15,})/i.exec(decodeURIComponent(String(url ?? '')))?.[1] ?? null;
const fechaDMY = (s) => { const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(s ?? '')); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; };

function columnas(header) {
  const h = header.map(norm); const out = {};
  for (const [k, names] of Object.entries(COLUMNAS)) { const i = h.findIndex((x) => names.includes(x)); if (i >= 0) out[k] = i; }
  return out;
}

export function analizarExportacion(buf) {
  const hojas = readXlsx(buf);
  let periodo = null; let seguidores = null;
  const completas = new Map(); const delPeriodo = new Map();
  for (const { rows } of hojas) {
    for (const r of rows) {
      const a = norm(r[0]);
      if (!periodo && /^\d{1,2}\/\d{1,2}\/\d{4}\s*-\s*\d{1,2}\/\d{1,2}\/\d{4}$/.test(String(r[1] ?? '').trim())) {
        const [ini, fin] = String(r[1]).split('-').map(fechaDMY); periodo = { inicio: ini, fin };
      }
      if (/^(total de seguidores|total followers)/.test(a)) seguidores = { fecha: fechaDMY(r[0]), total: numero(r[1]) };
    }
    // Tablas con columna de URL (puede haber dos tablas lado a lado en la misma hoja).
    const iHead = rows.findIndex((r) => r.some((c) => COLUMNAS.url.includes(norm(c))));
    if (iHead < 0) continue;
    const head = rows[iHead];
    const inicios = head.map((c, i) => (COLUMNAS.url.includes(norm(c)) ? i : -1)).filter((i) => i >= 0);
    inicios.forEach((ini, k) => {
      const fin = inicios[k + 1] ?? head.length;
      const col = columnas(head.slice(ini, fin));
      const metricas = Object.keys(col).filter((x) => !['url', 'fecha'].includes(x));
      const completa = metricas.includes('reactions') && metricas.includes('comments');
      for (const r of rows.slice(iHead + 1)) {
        const fila = r.slice(ini, fin); const id = shareId(fila[col.url]);
        if (!id) continue;
        const datos = Object.fromEntries(metricas.map((m) => [m, numero(fila[col[m]])]));
        const destino = completa ? completas : delPeriodo;
        destino.set(id, { ...(destino.get(id) ?? {}), ...datos, fecha: fechaDMY(fila[col.fecha]), url: fila[col.url] });
      }
    });
  }
  if (!completas.size && !delPeriodo.size) throw new Error('No encontré publicaciones en el archivo. ¿Es la exportación de estadísticas de publicaciones de LinkedIn?');
  return { periodo, seguidores, completas, delPeriodo };
}

export function importarExportacion(buf) {
  const { periodo, seguidores, completas, delPeriodo } = analizarExportacion(buf);
  const piezas = getDb().prepare(`SELECT id, title, external_id, published_at FROM posts WHERE platform = 'linkedin' AND status IN ('publicada','verificada') AND external_id IS NOT NULL`).all();
  const porId = new Map(piezas.map((p) => [shareId(p.external_id) ?? p.external_id, p]));
  const corte = `export:${periodo?.fin ?? new Date().toISOString().slice(0, 10)}`;
  const importadas = []; const parciales = []; const omitidas = []; const sinCubrir = [];
  const ids = new Set([...completas.keys(), ...delPeriodo.keys()]);
  for (const id of ids) {
    const p = porId.get(id);
    if (!p) { omitidas.push(id); continue; }
    let data; let tipo;
    if (completas.has(id)) { const { fecha, url, ...m } = completas.get(id); data = m; tipo = 'completa'; }
    else {
      // Cifras del periodo: solo valen como acumuladas si el periodo empezó antes de la publicación.
      const { fecha, url, impressions = null, interactions = null } = delPeriodo.get(id);
      if (!periodo?.inicio || periodo.inicio > (fecha ?? p.published_at.slice(0, 10))) { sinCubrir.push({ id: p.id, title: p.title }); continue; }
      data = { impressions, interactions_total: interactions }; tipo = 'parcial';
    }
    const previa = getDb().prepare('SELECT data FROM metrics WHERE post_id = ? AND checkpoint = ? ORDER BY id DESC LIMIT 1').get(p.id, corte);
    if (previa && previa.data === JSON.stringify(data)) { (tipo === 'completa' ? importadas : parciales).push({ id: p.id, title: p.title, repetida: true }); continue; }
    saveMetrics(p.id, corte, 'exportacion', data);
    (tipo === 'completa' ? importadas : parciales).push({ id: p.id, title: p.title, impresiones: data.impressions });
  }
  if (seguidores?.total != null) {
    const list = kvGet('seguidores', []).filter((s) => s.fecha !== seguidores.fecha);
    list.push({ fecha: seguidores.fecha, linkedin: seguidores.total });
    list.sort((a, b) => a.fecha.localeCompare(b.fecha));
    kvSet('seguidores', list.slice(-200));
  }
  return { periodo, seguidores, importadas, parciales, sin_cubrir: sinCubrir, otras_publicaciones: omitidas.length };
}
