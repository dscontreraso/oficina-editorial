// Series oficiales descargadas directamente de la fuente (sin transcripción manual ni de Claude).
//  - Inflación: índices del IPC (serie de empalme) del anexo que publica el DANE cada mes. La inflación anual
//    de cada mes se calcula como el DANE: índice del mes / índice del mismo mes del año anterior − 1.
//  - Salario mínimo: serie anual del Banco de la República (fuente: Ministerio del Trabajo y Presidencia).
// Cada descarga se guarda en data/datos/ con su URL y fecha de consulta, para poder rastrear cada cifra.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { readXlsx } from './xlsx.js';

const DANE_IPC = 'https://www.dane.gov.co/index.php/estadisticas-por-tema/precios-y-costos/indice-de-precios-al-consumidor-ipc';
const BANREP = 'https://suameca.banrep.gov.co/estadisticas-economicas-back/rest/estadisticaEconomicaRestService';
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const UA = { 'User-Agent': 'Mozilla/5.0 (oficina-editorial)' };

async function bajar(url, tipo = 'buffer') {
  const r = await fetch(url, { headers: { ...UA, Accept: tipo === 'json' ? 'application/json' : '*/*' }, signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`No se pudo descargar ${url}: HTTP ${r.status}`);
  return tipo === 'json' ? r.json() : tipo === 'text' ? r.text() : Buffer.from(await r.arrayBuffer());
}
const guardar = (nombre, obj) => {
  const dir = path.join(config.dataDir, 'datos'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, nombre), JSON.stringify(obj, null, 1));
};
const hoy = () => new Date().toISOString().slice(0, 10);

// Convierte la hoja de índices del DANE (filas = meses, columnas = años) en { 'AAAA-MM': índice }.
export function indicesDesdeAnexo(buf) {
  const hoja = readXlsx(buf).find((h) => h.rows.some((r) => /^mes$/i.test(String(r[0]).trim())));
  if (!hoja) throw new Error('El anexo del DANE no tiene la tabla de índices esperada.');
  const iHead = hoja.rows.findIndex((r) => /^mes$/i.test(String(r[0]).trim()));
  const anios = hoja.rows[iHead].map((c) => (/^\d{4}$/.test(String(c).trim()) ? String(c).trim() : null));
  const out = {};
  for (const r of hoja.rows.slice(iHead + 1)) {
    const m = MESES.indexOf(String(r[0]).trim().toLowerCase());
    if (m < 0) continue;
    anios.forEach((a, j) => { const v = Number(String(r[j]).replace(',', '.')); if (a && r[j] !== '' && Number.isFinite(v)) out[`${a}-${String(m + 1).padStart(2, '0')}`] = v; });
  }
  if (!Object.keys(out).length) throw new Error('El anexo del DANE no trae índices.');
  return out;
}

// Inflación anual mensual (%), redondeada a 2 decimales como la publica el DANE.
export function inflacionAnual(indices) {
  return Object.keys(indices).sort().flatMap((k) => {
    const [a, m] = k.split('-'); const prev = indices[`${Number(a) - 1}-${m}`];
    return prev ? [{ mes: k, valor: Math.round((indices[k] / prev - 1) * 10000) / 100 }] : [];
  });
}

export async function descargarIPC() {
  const html = await bajar(DANE_IPC, 'text');
  const rel = /href="([^"]*anex-IPC-Indices-[a-z]+\d{4}\.xlsx)"/i.exec(html)?.[1];
  if (!rel) throw new Error('No encontré el anexo de índices del IPC en la página del DANE.');
  const url = new URL(rel, 'https://www.dane.gov.co').href;
  const indices = indicesDesdeAnexo(await bajar(url));
  const serie = inflacionAnual(indices);
  if (serie.length < 12) throw new Error('El anexo del DANE trae menos de un año de variaciones anuales.');
  const res = { fuente: 'DANE, Índice de Precios al Consumidor (IPC), índices serie de empalme', url, pagina: DANE_IPC, consultado: hoy(), metodo: 'Variación anual = índice del mes / índice del mismo mes del año anterior − 1', serie };
  guardar('ipc-inflacion-anual.json', res);
  return res;
}

export async function descargarSalarioMinimo() {
  const url = `${BANREP}/consultaInformacionSerie?idSerie=15416`;
  const d = await bajar(url, 'json');
  const s = Array.isArray(d) ? d[0] : d;
  if (!s?.data?.length) throw new Error('El Banco de la República no devolvió la serie del salario mínimo.');
  // Cada punto viene fechado el 31 de diciembre (hora de Colombia) del año al que corresponde.
  const valores = s.data.map(([ms, v]) => ({ anio: new Date(ms - 5 * 3_600_000).getUTCFullYear(), valor: v })).sort((a, b) => a.anio - b.anio);
  const serie = valores.slice(1).map((p, i) => ({ anio: p.anio, salario: p.valor, aumento: Math.round((p.valor / valores[i].valor - 1) * 10000) / 100 }));
  const res = { fuente: `Banco de la República, serie «${s.nombre}» (fuente primaria: ${s.fuente})`, url, consultado: hoy(), ultimo_cargue: s.fechaUltimoCargue, serie };
  guardar('salario-minimo.json', res);
  return res;
}

// Lámina animada: inflación anual mensual de los últimos `meses` meses frente al aumento del salario mínimo
// vigente en cada año. Todas las cifras salen de las series descargadas (nada se escribe a mano).
export function laminaInflacionYSalario(ipc, sm, { meses = 120, titulo, subtitulo } = {}) {
  const serie = ipc.serie.slice(-meses);
  const aumento = Object.fromEntries(sm.serie.map((p) => [p.anio, p.aumento]));
  const valoresSM = serie.map((p) => aumento[Number(p.mes.slice(0, 4))] ?? null);
  const todos = [...serie.map((p) => p.valor), ...valoresSM.filter((v) => v != null)];
  const max = Math.ceil(Math.max(...todos) / 5) * 5; const min = Math.min(0, Math.floor(Math.min(...todos) / 5) * 5);
  const [ini, fin] = [serie[0].mes, serie.at(-1).mes];
  return {
    kind: 'grafico_animado',
    kicker: 'Inflación y salario mínimo',
    title: titulo ?? 'Diez años de inflación frente al aumento del salario mínimo',
    subtitle: subtitulo ?? `Colombia, ${ini.slice(0, 4)}–${fin.slice(0, 4)} (%)`,
    source: `DANE, IPC, índices serie de empalme (anexo ${ipc.url.split('/').pop()}); Banco de la República, serie salario mínimo mensual (Ministerio del Trabajo y Presidencia)`,
    chart: {
      type: 'animado', unit: '%', consulted: ipc.consultado,
      methodology: 'Inflación: variación anual del IPC calculada con los índices del DANE. Salario mínimo: aumento porcentual del año, vigente de enero a diciembre',
      y: { min, max, paso: 5 },
      meses: serie.map((p) => p.mes),
      series: [
        { nombre: 'Inflación anual', color: 'pizarra', valores: serie.map((p) => p.valor), decimales: 2 },
        { nombre: 'Aumento del salario mínimo', color: 'bermellon', valores: valoresSM, escalonada: true },
      ],
    },
  };
}
