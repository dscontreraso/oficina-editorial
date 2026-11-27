// Láminas de muestra del manual de identidad. Los textos y cifras son marcadores de posición
// explícitos (no son datos reales): sirven solo para revisar la composición.
import path from 'node:path';
import { ROOT, SIZES } from '../config.js';
import { slideSvg } from './templates.js';
import { svgToJpeg } from './render.js';

export const MUESTRAS = [
  { kind: 'portada', title: 'Título de portada de carrusel en dos o tres líneas', subtitle: 'Subtítulo que promete qué va a entender quien deslice.' },
  { kind: 'lamina', value: '02', title: 'Idea central de la lámina', body: 'Texto de desarrollo: una sola idea por lámina, en frases cortas. Marcador de posición para revisar jerarquía, interlineado y márgenes del sistema.' },
  { kind: 'dato', value: '00,0 %', title: 'Etiqueta del indicador (marcador)', body: 'Contexto de una o dos líneas que explica por qué importa la cifra.', source: 'Entidad emisora, nombre del informe (marcador de posición)' },
  { kind: 'cita', body: 'Texto de una cita o reflexión breve, compuesto en cursiva serif para diferenciarlo del análisis.', author: 'Autor o autora', source: 'Obra o documento de origen (marcador)' },
  { kind: 'actualidad', title: 'Titular del acontecimiento analizado', rows: [
    { label: 'El hecho', text: 'Qué ocurrió, cuándo y quién lo informó. Marcador de posición.' },
    { label: 'Por qué importa', text: 'El mecanismo económico o institucional detrás del hecho.' },
    { label: 'Qué implica', text: 'Lectura propia: implicaciones para Colombia o el contexto internacional.' }], source: 'Fuente original (marcador)' },
  { kind: 'grafico', title: 'Título que enuncia la conclusión del gráfico', subtitle: 'Serie de ejemplo sin valor informativo', source: 'DATOS FICTICIOS DE MUESTRA',
    chart: { type: 'bar', unit: 'unidades de muestra', consulted: 'n/a', methodology: 'Solo para revisar la plantilla', series: [
      { label: 'Categoría A', value: 42 }, { label: 'Categoría B', value: 31 }, { label: 'Categoría C', value: 24 }, { label: 'Categoría D', value: 12 }, { label: 'Categoría E', value: -8 }] } },
  { kind: 'grafico', title: 'Plantilla de serie de tiempo', subtitle: 'Serie de ejemplo sin valor informativo', source: 'DATOS FICTICIOS DE MUESTRA',
    chart: { type: 'line', unit: 'índice de muestra', consulted: 'n/a', methodology: '', series: [3, 4, 6, 5, 7, 9, 8, 11, 12, 10, 13, 15].map((v, i) => ({ label: `t${i + 1}`, value: v })) } },
  { kind: 'cierre', title: '¿Tú cómo lo ves?', body: 'Pregunta de cierre o llamado a la conversación. Guarda, comenta o comparte.' },
];

export async function renderMuestras() {
  const dir = path.join(ROOT, 'brand', 'muestras');
  const files = [];
  for (const [name, size] of Object.entries(SIZES)) {
    for (let i = 0; i < MUESTRAS.length; i++) {
      const f = path.join(dir, `${name}-${String(i + 1).padStart(2, '0')}-${MUESTRAS[i].kind}.jpg`);
      await svgToJpeg(slideSvg(MUESTRAS[i], { W: size.w, H: size.h, index: i, total: MUESTRAS.length, pillar: 'economia' }), f);
      files.push(f);
    }
  }
  return files;
}
