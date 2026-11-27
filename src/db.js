// Persistencia en SQLite (módulo nativo de Node, sin servidor). Un solo archivo: data/oficina.db
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';

let db;

export function getDb() {
  if (db) return db;
  fs.mkdirSync(config.dataDir, { recursive: true });
  db = new DatabaseSync(path.join(config.dataDir, 'oficina.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      week TEXT NOT NULL,                 -- lunes de la semana (YYYY-MM-DD)
      platform TEXT NOT NULL CHECK (platform IN ('linkedin','instagram','x')),
      pillar TEXT NOT NULL,
      format TEXT NOT NULL,
      objective TEXT, audience TEXT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,                 -- texto principal (en X: primer mensaje)
      thread TEXT NOT NULL DEFAULT '[]',  -- JSON: mensajes siguientes del hilo (solo X)
      hashtags TEXT NOT NULL DEFAULT '[]',
      cta TEXT,
      sources TEXT NOT NULL DEFAULT '[]', -- JSON [{title,url,publisher,date}]
      claims TEXT NOT NULL DEFAULT '[]',  -- JSON [{text,type,source_url}] hecho|interpretacion|hipotesis|proyeccion
      justification TEXT,
      visual TEXT NOT NULL DEFAULT '{"slides":[]}',
      media TEXT NOT NULL DEFAULT '[]',   -- JSON: rutas relativas a data/ de las imágenes, GIF o video que se publican
      scheduled_at TEXT NOT NULL,         -- instante UTC ISO
      status TEXT NOT NULL DEFAULT 'borrador',
      qa TEXT NOT NULL DEFAULT '{"errors":[],"warnings":[]}',
      content_hash TEXT NOT NULL DEFAULT '',
      approved_hash TEXT, approved_at TEXT,
      review_comment TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT,
      progress TEXT NOT NULL DEFAULT '{}',-- JSON: avance parcial de publicación (para reanudar sin duplicar)
      external_id TEXT, permalink TEXT, published_at TEXT, verified_at TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS posts_status ON posts(status, scheduled_at);
    CREATE INDEX IF NOT EXISTS posts_week ON posts(week);

    CREATE TABLE IF NOT EXISTS events (   -- bitácora inmutable: aprobaciones, cambios, publicaciones, errores
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER, at TEXT NOT NULL, actor TEXT NOT NULL, type TEXT NOT NULL, detail TEXT
    );
    CREATE TABLE IF NOT EXISTS metrics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL REFERENCES posts(id), captured_at TEXT NOT NULL,
      checkpoint TEXT NOT NULL,           -- 24h | 72h | 7d | manual
      source TEXT NOT NULL,               -- api | manual
      data TEXT NOT NULL                  -- JSON {impressions,reach,reactions,comments,shares,saves,sends,clicks,followers_gained,profile_views}
    );
    CREATE TABLE IF NOT EXISTS agent_runs (-- trazabilidad de decisiones de los agentes
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      week TEXT, agent TEXT NOT NULL, at TEXT NOT NULL, model TEXT,
      input TEXT, output TEXT, usage TEXT
    );
    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, level TEXT NOT NULL,
      message TEXT NOT NULL, post_id INTEGER, seen INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS jobs (     -- encargos a Claude en segundo plano (una pieza por encargo)
      id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, status TEXT NOT NULL,
      request TEXT NOT NULL, post_id INTEGER, detail TEXT, finished_at TEXT
    );
  `);
  // Migración: origen de la pieza. manual = escrita por la persona; claude = pedida a Claude; agentes = parrilla.
  const cols = db.prepare('PRAGMA table_info(posts)').all().map((c) => c.name);
  if (!cols.includes('origin')) db.exec(`ALTER TABLE posts ADD COLUMN origin TEXT NOT NULL DEFAULT 'agentes'`);
  // 0 = la fecha se define al aprobar (scheduled_at guarda solo una fecha provisional que no se muestra).
  if (!cols.includes('fecha_definida')) db.exec(`ALTER TABLE posts ADD COLUMN fecha_definida INTEGER NOT NULL DEFAULT 1`);
  return db;
}

export function closeDb() { if (db) { db.close(); db = undefined; } }

export const now = () => new Date().toISOString();
const J = ['thread', 'hashtags', 'sources', 'claims', 'visual', 'media', 'qa', 'progress'];

export function hydrate(row) {
  if (!row) return row;
  const out = { ...row };
  for (const k of J) out[k] = JSON.parse(out[k]);
  return out;
}

export function getPost(id) {
  return hydrate(getDb().prepare('SELECT * FROM posts WHERE id = ?').get(id));
}

export function listPosts({ week, status, platform } = {}) {
  const where = []; const args = [];
  if (platform) { where.push('platform = ?'); args.push(platform); }
  if (week) { where.push('week = ?'); args.push(week); }
  if (status) { where.push('status = ?'); args.push(status); }
  const sql = `SELECT * FROM posts ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY scheduled_at, id`;
  return getDb().prepare(sql).all(...args).map(hydrate);
}

export function logEvent(postId, actor, type, detail = null) {
  getDb().prepare('INSERT INTO events (post_id, at, actor, type, detail) VALUES (?,?,?,?,?)')
    .run(postId ?? null, now(), actor, type, detail == null ? null : JSON.stringify(detail));
}

export function addAlert(level, message, postId = null) {
  getDb().prepare('INSERT INTO alerts (at, level, message, post_id) VALUES (?,?,?,?)').run(now(), level, message, postId);
  if (config.alertWebhookUrl) {
    fetch(config.alertWebhookUrl, { method: 'POST', body: `[Oficina editorial] ${message}` }).catch(() => {});
  }
}

// ---------- Almacén clave-valor, con cifrado para secretos (tokens OAuth) ----------
export function kvGet(k, fallback = null) {
  const r = getDb().prepare('SELECT v FROM kv WHERE k = ?').get(k);
  return r ? JSON.parse(r.v) : fallback;
}
export function kvSet(k, v) {
  getDb().prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, JSON.stringify(v));
}

function key() {
  if (!config.appSecret || config.appSecret.length < 16) {
    throw new Error('Define APP_SECRET (16+ caracteres) en .env para guardar credenciales cifradas.');
  }
  return crypto.scryptSync(config.appSecret, 'oficina-editorial', 32);
}
export function secretSet(k, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  kvSet(`secret:${k}`, { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
}
export function secretGet(k) {
  const s = kvGet(`secret:${k}`);
  if (!s) return null;
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(s.iv, 'base64'));
  d.setAuthTag(Buffer.from(s.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(s.data, 'base64')), d.final()]).toString('utf8'));
}
