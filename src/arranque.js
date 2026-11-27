// Arranque del sistema: servidor del panel + programador de publicaciones + tareas de mantenimiento.
// Lo usan la línea de comandos (`npm start`) y la aplicación de escritorio (electron/main.js).
import fs from 'node:fs';
import path from 'node:path';
import { config, utcToLocal, nextMonday } from './config.js';
import { getDb, listPosts, kvGet, kvSet, addAlert } from './db.js';

export function respaldo() {
  const dir = path.join(config.dataDir, 'respaldos');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `oficina-${new Date().toISOString().slice(0, 10)}.db`);
  if (fs.existsSync(file)) fs.rmSync(file);
  getDb().exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  for (const old of fs.readdirSync(dir).sort().slice(0, -14)) fs.rmSync(path.join(dir, old)); // conserva 14 copias
  return file;
}

// Tareas de mantenimiento que el programador ejecuta cada hora.
async function mantenimiento(startPlan) {
  const hoy = utcToLocal(new Date().toISOString());
  const fecha = hoy.slice(0, 10); const hora = Number(hoy.slice(11, 13));
  const dow = new Date(`${fecha}T12:00:00Z`).getUTCDay();
  if (kvGet('ultimo_respaldo') !== fecha) { respaldo(); kvSet('ultimo_respaldo', fecha); }

  // Parrilla automática (opcional): domingo desde las 18:00, si la próxima semana aún no tiene piezas.
  const semana = nextMonday();
  const hayClaude = (await import('./agents/claude.js')).hayClaude();
  if (config.planAutomatico && dow === 0 && hora >= 18 && hayClaude && !listPosts({ week: semana, platform: 'linkedin' }).length && kvGet('plan_intentado') !== semana) {
    kvSet('plan_intentado', semana);
    try { startPlan(semana); } catch { /* ya hay una en curso */ }
  }
  // Aviso de vencimiento del acceso a LinkedIn e informe semanal.
  if (kvGet('revision_tokens') !== fecha) {
    kvSet('revision_tokens', fecha);
    const { tokenStatus } = await import('./publishers/common.js');
    const t = tokenStatus('linkedin');
    if (t.connected && !t.renewable && t.expires_in_days != null && t.expires_in_days <= 7) addAlert('warn', `El acceso a LinkedIn vence en ${t.expires_in_days} día(s). Renuévalo en el panel (Sistema).`);
    if (dow === 1) { const { buildReport } = await import('./analytics.js'); await buildReport({ days: 7 }).catch(() => {}); }
  }
}

// Inicia todo y devuelve la URL del panel.
export async function iniciar() {
  const { startServer, startPlan } = await import('./server.js');
  const { startScheduler } = await import('./scheduler.js');
  const { reanudarCola } = await import('./agents/pipeline.js');
  const server = await startServer();
  reanudarCola(); // encargos a Claude que quedaron pendientes si el equipo se apagó
  startScheduler({ onPlan: () => mantenimiento(startPlan) });
  return { server, url: `http://localhost:${config.port}` };
}
