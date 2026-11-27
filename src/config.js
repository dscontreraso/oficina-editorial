// Configuración central. Todo valor sensible se lee de .env (nunca del código).
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const envFile = process.env.OE_ENV_FILE || path.join(ROOT, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
// Una variable de credencial vacía ("ANTHROPIC_API_KEY=") tiene prioridad sobre la sesión iniciada con
// `ant auth login` y autenticaría con una clave vacía: se elimina para que se use la sesión.
for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']) if (process.env[k] !== undefined && !process.env[k].trim()) delete process.env[k];

const env = (k, d = '') => (process.env[k] ?? d).trim();
const num = (k, d) => (Number.isFinite(Number(env(k))) && env(k) !== '' ? Number(env(k)) : d);
const bool = (k, d = false) => (env(k) === '' ? d : ['1', 'true', 'si', 'sí', 'on'].includes(env(k).toLowerCase()));

export const config = {
  dataDir: path.resolve(ROOT, env('OE_DATA_DIR', 'data')),
  port: num('PORT', 8787),
  timezone: env('TIMEZONE', 'America/Bogota'),

  // 'simulacion' escribe en data/outbox y no toca ninguna red. 'real' usa las API oficiales.
  publishMode: env('PUBLISH_MODE', 'simulacion') === 'real' ? 'real' : 'simulacion',
  appSecret: env('APP_SECRET'), // cifra los tokens OAuth guardados en la base de datos
  graceMinutes: num('GRACE_MINUTES', 120), // ventana máxima de retraso antes de marcar "vencida"
  maxAttempts: num('MAX_ATTEMPTS', 3),
  backoffMinutes: [2, 10, 30],
  alertWebhookUrl: env('ALERT_WEBHOOK_URL'), // p. ej. https://ntfy.sh/<tema-privado>

  brandName: env('BRAND_NAME', 'Tu Nombre'),
  brandHandle: env('BRAND_HANDLE', '@tuusuario'),
  brandTagline: env('BRAND_TAGLINE', 'Economía, datos y estrategia'),

  claude: {
    model: env('CLAUDE_MODEL', 'claude-opus-5-5'),
    effort: env('CLAUDE_EFFORT', 'high'),
    fallbacks: bool('CLAUDE_FALLBACKS', true),
    maxSearches: num('CLAUDE_MAX_SEARCHES', 8),
    maxFetchTokens: num('CLAUDE_MAX_FETCH_TOKENS', 20000), // tope de tokens por documento que Claude lee
  },

  // Publicaciones por semana que propone la parrilla automática (ajustable).
  frequency: { linkedin: num('FREQ_LINKEDIN', 3) },
  // Si es true y hay clave de Claude, cada domingo desde las 18:00 se genera la parrilla de la semana siguiente.
  planAutomatico: bool('PLAN_AUTOMATICO', false),

  linkedin: {
    clientId: env('LINKEDIN_CLIENT_ID'),
    clientSecret: env('LINKEDIN_CLIENT_SECRET'),
    analytics: bool('LINKEDIN_ANALYTICS', false), // requiere r_member_postAnalytics (Community Management API)
    version: env('LINKEDIN_VERSION', '202610'),
  },
};

// El aplicativo publica únicamente en LinkedIn.
export const PLATFORMS = ['linkedin'];

export const PILLARS = {
  economia: 'Economía nacional e internacional',
  planeacion: 'Planeación estratégica y gestión basada en riesgos',
  innovacion: 'Innovación y transformación digital',
  datos: 'Estadística, ciencia de datos y analítica',
  critico: 'Pensamiento crítico y conocimiento aplicado',
};

// Dimensiones de las imágenes de marca (vertical 4:5).
export const SIZES = { linkedin: { w: 1080, h: 1350 } };

export const LIMITS = { linkedin: { chars: 3000, hashtags: 5, images: 20 } };

// Archivos que acepta LinkedIn (Images API y Videos API, documentación de Microsoft Learn):
// imágenes JPG, PNG o GIF (GIF hasta 250 cuadros), menos de 36.152.320 píxeles; entre 2 y 20 por publicación
// de varias imágenes. Video MP4 de 3 segundos a 30 minutos y de 75 KB a 500 MB, uno solo por publicación.
export const MEDIA = {
  image: { ext: ['jpg', 'jpeg', 'png'], maxPixels: 36_152_320 },
  gif: { ext: ['gif'], maxPixels: 36_152_320, maxFrames: 250 },
  video: { ext: ['mp4'], minBytes: 75 * 1024, maxBytes: 500 * 1024 * 1024 },
  maxImages: 20,
};

// ---------- Fechas ----------
// Convierte "YYYY-MM-DDTHH:mm" en la zona configurada a un instante UTC (ISO).
export function localToUtc(local, tz = config.timezone) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!m) throw new Error(`Fecha local inválida: ${local}`);
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const offset = tzOffsetMs(new Date(guess), tz);
  return new Date(guess - offset).toISOString();
}

function tzOffsetMs(date, tz) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(date).map((x) => [x.type, x.value]),
  );
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(date.getTime() / 1000) * 1000;
}

export function utcToLocal(iso, tz = config.timezone) {
  const d = new Date(iso);
  const t = new Date(d.getTime() + tzOffsetMs(d, tz));
  return t.toISOString().slice(0, 16);
}

// Lunes de la semana siguiente a `from` (fecha local YYYY-MM-DD).
export function nextMonday(from = new Date()) {
  const local = utcToLocal(from.toISOString()).slice(0, 10);
  const d = new Date(`${local}T00:00:00Z`);
  const dow = d.getUTCDay(); // 0 = domingo
  d.setUTCDate(d.getUTCDate() + ((8 - dow) % 7 || 7));
  return d.toISOString().slice(0, 10);
}

// Lunes (YYYY-MM-DD) de la semana de una fecha local.
export function mondayOf(localDate) {
  const d = new Date(`${localDate.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
