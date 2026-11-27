// Utilidades compartidas por los publicadores.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { secretGet, secretSet } from '../db.js';

// retryable: el fallo ocurrió ANTES de crear la publicación, así que reintentar es seguro.
// ambiguous: no se sabe si la red llegó a publicar (p. ej. se cortó la conexión esperando la respuesta).
//            En ese caso NO se reintenta solo: se alerta para verificación manual y se evita un duplicado.
export class PublishError extends Error {
  constructor(message, { retryable = false, ambiguous = false } = {}) {
    super(message); this.retryable = retryable; this.ambiguous = ambiguous;
  }
}

export const mediaPath = (rel) => path.join(config.dataDir, rel);
export const readMedia = (rel) => fs.readFileSync(mediaPath(rel));
export const hashtagLine = (post) => post.hashtags.map((h) => `#${String(h).replace(/^#/, '')}`).join(' ');
export const caption = (post) => [post.body, hashtagLine(post)].filter(Boolean).join('\n\n');

// fetch con clasificación de errores. `final: true` marca la llamada que crea la publicación.
export async function api(url, init = {}, { final = false, what = 'solicitud' } = {}) {
  let res;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
  } catch (err) {
    throw new PublishError(`${what}: error de red (${err.message})`, final ? { ambiguous: true } : { retryable: true });
  }
  const text = await res.text();
  let body; try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
  if (!res.ok) {
    // 429: la red rechazó la solicitud sin procesarla, reintentar es seguro. 5xx en la llamada final: resultado incierto.
    const retryable = res.status === 429 || (res.status >= 500 && !final);
    throw new PublishError(`${what}: HTTP ${res.status} ${text.slice(0, 400)}`, { retryable, ambiguous: final && res.status >= 500 });
  }
  return { body, headers: res.headers, status: res.status };
}

// ---------- OAuth 2.0 (authorization code, con PKCE cuando la red lo exige) ----------
export const redirectUri = (platform) => `http://localhost:${config.port}/oauth/${platform}/callback`;
export const getToken = (platform) => { try { return secretGet(`token:${platform}`); } catch { return null; } };
export const setToken = (platform, token) => secretSet(`token:${platform}`, token);

export function pkce() {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function tokenStatus(platform) {
  const t = getToken(platform);
  if (!t) return { connected: false };
  const days = t.expires_at ? Math.round((t.expires_at - Date.now()) / 86_400_000) : null;
  return { connected: true, expires_in_days: days, renewable: Boolean(t.refresh_token), account: t.account ?? null };
}
