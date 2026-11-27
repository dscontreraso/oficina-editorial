#!/usr/bin/env node
// Punto de entrada. Uso: node src/cli.js <comando>
//   start            Inicia el panel (http://localhost:8787) y el programador de publicaciones
//   plan [semana]    Claude genera la parrilla de LinkedIn de una semana (lunes AAAA-MM-DD; por defecto la próxima)
//   demo             Carga piezas de prueba para recorrer el flujo sin credenciales
//   muestras         Genera las láminas de muestra del manual de identidad (brand/muestras)
//   informe [dias]   Genera el informe de desempeño (7 por defecto)
//   respaldo         Copia la base de datos a data/respaldos
import { config, nextMonday } from './config.js';
import { respaldo } from './arranque.js';

const [cmd = 'start', arg] = process.argv.slice(2);

switch (cmd) {
  case 'start': {
    const { iniciar } = await import('./arranque.js');
    const { url } = await iniciar();
    console.log(`Oficina editorial (LinkedIn) en ${url}  ·  modo: ${config.publishMode}  ·  zona: ${config.timezone}`);
    console.log('Deja esta ventana abierta: el programador publica las piezas aprobadas a su hora.');
    break;
  }
  case 'plan': {
    const { planificarSemana } = await import('./agents/pipeline.js');
    const r = await planificarSemana(arg || nextMonday());
    console.log(`Parrilla de la semana del ${r.week}: ${r.ids.length} piezas.`, r.resumen);
    break;
  }
  case 'demo': {
    const { cargarDemo } = await import('./demo.js');
    const r = await cargarDemo(arg || nextMonday());
    console.log(`Piezas de prueba cargadas para la semana del ${r.week}: ${r.ids.join(', ')}. Ábrelas con "npm start".`);
    break;
  }
  case 'muestras': {
    const { renderMuestras } = await import('./render/muestras.js');
    console.log(`${(await renderMuestras()).length} láminas en brand/muestras`);
    break;
  }
  case 'informe': {
    const { buildReport } = await import('./analytics.js');
    const r = await buildReport({ days: Number(arg) || 7 });
    console.log(r.markdown, `\nGuardado en ${r.file}`);
    break;
  }
  case 'respaldo': console.log(`Respaldo en ${respaldo()}`); break;
  default: console.log("Comandos: start | plan [semana] | demo | muestras | informe [dias] | respaldo");
}
