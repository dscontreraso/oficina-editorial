// Piezas de PRUEBA para recorrer el flujo completo sin credenciales ni costo.
// No contienen cifras ni hechos de actualidad: son reflexiones conceptuales rotuladas como prueba.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { config, localToUtc, nextMonday } from './config.js';
import { listPosts } from './db.js';
import { createPost } from './workflow.js';
import { prepararPieza } from './agents/pipeline.js';
import { inspect } from './media.js';

const dia = (week, offset, hhmm) => {
  const d = new Date(`${week}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + offset);
  return localToUtc(`${d.toISOString().slice(0, 10)}T${hhmm}`);
};
const manual = { title: 'Manual de identidad y línea editorial del proyecto', publisher: 'Oficina editorial', date: '', url: 'https://www.dane.gov.co/index.php/estadisticas-por-tema' };

// Imagen de prueba "subida por la persona" (un PNG liso con un texto).
async function archivoDePrueba() {
  const dir = path.join(config.dataDir, 'uploads', 'demo');
  fs.mkdirSync(dir, { recursive: true });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><rect width="100%" height="100%" fill="#3D5A80"/><text x="600" y="620" font-size="80" text-anchor="middle" fill="#F4F1EA" font-family="Arial">IMAGEN DE PRUEBA</text></svg>`;
  await sharp(Buffer.from(svg)).png().toFile(path.join(dir, 'imagen-de-prueba.png'));
  return { ...(await inspect('uploads/demo/imagen-de-prueba.png')), alt: 'Rectángulo azul con el texto "imagen de prueba"', title: '' };
}

export async function cargarDemo(week = nextMonday()) {
  if (listPosts({ week, platform: 'linkedin' }).length) throw new Error(`La semana del ${week} ya tiene piezas de LinkedIn.`);
  const comun = { week, platform: 'linkedin', objective: 'Prueba de extremo a extremo del sistema', audience: 'Solo la persona titular (no publicar en modo real)', justification: 'Pieza de prueba para validar aprobación, programación y publicación simulada.', sources: [manual], claims: [], actor: 'demo' };
  const piezas = [
    { ...comun, pillar: 'datos', format: 'carrusel', scheduled_at: dia(week, 1, '07:45'), origin: 'agentes',
      title: 'PRUEBA · Tres preguntas antes de creerle a un promedio',
      body: 'PRUEBA DEL SISTEMA (no publicar)\n\nUn promedio resume, pero también esconde.\n\nAntes de usar uno para decidir, conviene hacerle tres preguntas: ¿promedio de qué población?, ¿qué tan dispersos están los datos?, ¿quién queda por fuera?\n\nLa estadística no reemplaza el criterio: lo disciplina.\n\n¿Cuál fue el último promedio que te llevó a una conclusión equivocada?',
      hashtags: ['Estadistica', 'DatosParaDecidir'], cta: 'Comenta un caso propio',
      visual: { slides: [
        { kind: 'portada', title: 'Tres preguntas antes de creerle a un promedio', subtitle: 'Pieza de prueba del sistema' },
        { kind: 'lamina', value: '01', title: '¿Promedio de qué población?', body: 'Un mismo indicador cambia de significado según a quién incluye. Define primero el universo.' },
        { kind: 'lamina', value: '02', title: '¿Qué tan dispersos están los datos?', body: 'Dos grupos pueden compartir promedio y vivir realidades opuestas. Mira la distribución, no solo el centro.' },
        { kind: 'lamina', value: '03', title: '¿Quién queda por fuera?', body: 'Lo que no se mide no aparece en el promedio. Pregunta por los datos faltantes antes de concluir.' },
        { kind: 'cierre', title: 'La estadística no reemplaza el criterio: lo disciplina.', body: '¿Cuál fue el último promedio que te engañó?' }] } },
    { ...comun, pillar: 'planeacion', format: 'reflexion', scheduled_at: dia(week, 2, '12:15'), origin: 'manual', sources: [],
      title: 'PRUEBA · Riesgo no es lo mismo que incertidumbre',
      body: 'PRUEBA DEL SISTEMA (no publicar)\n\nRiesgo: conoces los escenarios y puedes asignarles probabilidades.\nIncertidumbre: ni siquiera conoces todos los escenarios.\n\nPlanear bien empieza por saber en cuál de los dos estás.',
      hashtags: ['GestionDeRiesgos', 'Planeacion'], cta: '', visual: { slides: [], archivos: [await archivoDePrueba()] } },
    { ...comun, pillar: 'critico', format: 'reflexion', scheduled_at: dia(week, 3, '17:30'), origin: 'manual', sources: [],
      title: 'PRUEBA · Correlación y causalidad (solo texto)',
      body: 'PRUEBA DEL SISTEMA (no publicar)\n\nQue dos variables se muevan juntas no dice cuál mueve a cuál, ni si una tercera mueve a ambas.\n\nAntes de sacar una conclusión causal, pregunta: ¿hubo un grupo de comparación?, ¿qué más cambió al mismo tiempo?',
      hashtags: ['Evidencia'], cta: '', visual: { slides: [] } },
    { ...comun, pillar: 'innovacion', format: 'comentario', scheduled_at: dia(week, 4, '07:45'), origin: 'manual', sources: [],
      title: 'PRUEBA · Pieza que el control de calidad debe bloquear',
      body: 'PRUEBA DEL SISTEMA. Este texto excede a propósito el límite de 3.000 caracteres de LinkedIn para demostrar que el control de calidad bloquea la pieza. '.repeat(25),
      hashtags: ['TransformacionDigital'], cta: '', visual: { slides: [] } },
  ];
  const ids = [];
  for (const p of piezas) { const id = createPost(p); await prepararPieza(id); ids.push(id); }
  return { week, ids };
}
