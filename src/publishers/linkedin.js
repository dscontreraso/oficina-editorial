// LinkedIn: perfil personal con los productos de autoservicio "Share on LinkedIn" (permiso w_member_social)
// y "Sign In with LinkedIn using OpenID Connect" (para obtener el identificador de la persona).
// Publicación con la Posts API y carga de archivos con la Images API (JPG, PNG, GIF) y la Videos API (MP4).
// Documentación (Microsoft Learn, LinkedIn Marketing API):
//   .../community-management/shares/posts-api · images-api · videos-api · multiimage-post-api · little-text-format
import fs from 'node:fs';
import { config } from '../config.js';
import { api, PublishError, mediaPath, getToken, setToken, redirectUri } from './common.js';
import { mediaKind } from '../media.js';

const API = 'https://api.linkedin.com';
const SCOPES = ['openid', 'profile', 'w_member_social'];

export const name = 'linkedin';
export const configured = () => Boolean(config.linkedin.clientId && config.linkedin.clientSecret);

export function authUrl(state) {
  const scopes = [...SCOPES, ...(config.linkedin.analytics ? ['r_member_postAnalytics'] : [])];
  const q = new URLSearchParams({ response_type: 'code', client_id: config.linkedin.clientId, redirect_uri: redirectUri(name), state, scope: scopes.join(' ') });
  return `https://www.linkedin.com/oauth/v2/authorization?${q}`;
}

export async function exchangeCode(code) {
  const { body } = await api('https://www.linkedin.com/oauth/v2/accessToken', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(name), client_id: config.linkedin.clientId, client_secret: config.linkedin.clientSecret }),
  }, { what: 'LinkedIn token' });
  const me = await api(`${API}/v2/userinfo`, { headers: { Authorization: `Bearer ${body.access_token}` } }, { what: 'LinkedIn userinfo' });
  setToken(name, {
    access_token: body.access_token, expires_at: Date.now() + body.expires_in * 1000,
    refresh_token: body.refresh_token ?? null, // solo se emite a aplicaciones con refresco habilitado
    person: `urn:li:person:${me.body.sub}`, account: me.body.name,
    scope: body.scope ?? null,
  });
}

function auth() {
  const t = getToken(name);
  if (!t) throw new PublishError('LinkedIn no está conectado. Conéctalo desde el panel (pestaña Sistema).');
  if (t.expires_at && t.expires_at < Date.now()) throw new PublishError('El acceso a LinkedIn venció (dura unos 60 días). Vuelve a conectarlo desde el panel.');
  return t;
}
const headers = (t, extra = {}) => ({
  Authorization: `Bearer ${t.access_token}`, 'X-Restli-Protocol-Version': '2.0.0',
  'Linkedin-Version': config.linkedin.version, 'Content-Type': 'application/json', ...extra,
});

// ---------- Texto en "little text format" ----------
// En el campo commentary estos caracteres están reservados y deben escaparse con barra invertida
// para mostrarse como texto: | { } @ [ ] ( ) < > # \ * _ ~
const RESERVED = /[|{}@[\]()<>#\\*_~]/g;
export const escapeLittleText = (s) => String(s).replace(RESERVED, (c) => `\\${c}`);
// Hashtag como plantilla: {hashtag|\#|etiqueta}
export const hashtagTemplate = (tag) => `{hashtag|\\#|${escapeLittleText(String(tag).replace(/^#/, ''))}}`;
export function commentary(post) {
  const tags = (post.hashtags ?? []).map(hashtagTemplate).join(' ');
  return [escapeLittleText(post.body), tags].filter(Boolean).join('\n\n');
}

// ---------- Carga de archivos ----------
async function uploadImage(t, rel) {
  const init = await api(`${API}/rest/images?action=initializeUpload`, {
    method: 'POST', headers: headers(t), body: JSON.stringify({ initializeUploadRequest: { owner: t.person } }),
  }, { what: 'LinkedIn registro de imagen' });
  const { uploadUrl, image } = init.body.value ?? {};
  if (!uploadUrl || !image) throw new PublishError('LinkedIn no devolvió la dirección de carga de la imagen', { retryable: true });
  await api(uploadUrl, { method: 'PUT', headers: { Authorization: `Bearer ${t.access_token}` }, body: fs.readFileSync(mediaPath(rel)) }, { what: 'LinkedIn carga de imagen' });
  return image;
}

// Video: se inicia la carga, se envía por partes (PUT) guardando la ETag de cada una y se finaliza.
async function uploadVideo(t, rel) {
  const file = mediaPath(rel);
  const size = fs.statSync(file).size;
  const init = await api(`${API}/rest/videos?action=initializeUpload`, {
    method: 'POST', headers: headers(t),
    body: JSON.stringify({ initializeUploadRequest: { owner: t.person, fileSizeBytes: size, uploadCaptions: false, uploadThumbnail: false } }),
  }, { what: 'LinkedIn registro de video' });
  const { video, uploadInstructions = [], uploadToken = '' } = init.body.value ?? {};
  if (!video || !uploadInstructions.length) throw new PublishError('LinkedIn no devolvió las instrucciones de carga del video', { retryable: true });
  const fd = fs.openSync(file, 'r');
  const etags = [];
  try {
    for (const part of uploadInstructions) {
      const len = part.lastByte - part.firstByte + 1;
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, part.firstByte);
      const r = await api(part.uploadUrl, { method: 'PUT', headers: { Authorization: `Bearer ${t.access_token}`, 'Content-Type': 'application/octet-stream' }, body: buf }, { what: 'LinkedIn carga de video' });
      const etag = r.headers.get('etag');
      if (!etag) throw new PublishError('LinkedIn no devolvió la ETag de una parte del video', { retryable: true });
      etags.push(etag);
    }
  } finally { fs.closeSync(fd); }
  await api(`${API}/rest/videos?action=finalizeUpload`, {
    method: 'POST', headers: headers(t),
    body: JSON.stringify({ finalizeUploadRequest: { video, uploadToken, uploadedPartIds: etags } }),
  }, { what: 'LinkedIn cierre de carga de video' });
  await waitVideo(t, video);
  return video;
}

// Espera a que LinkedIn procese el video. Si la lectura del estado no está permitida con w_member_social,
// se continúa: la publicación se crea igual y LinkedIn la muestra cuando termina de procesarlo.
async function waitVideo(t, urn, { tries = 24, delayMs = 5000 } = {}) {
  for (let i = 0; i < tries; i++) {
    let res;
    try { res = await fetch(`${API}/rest/videos/${encodeURIComponent(urn)}`, { headers: headers(t), signal: AbortSignal.timeout(30_000) }); } catch { return; }
    if (!res.ok) return;
    const body = await res.json().catch(() => ({}));
    if (body.status === 'AVAILABLE') return;
    if (body.status === 'PROCESSING_FAILED') throw new PublishError(`LinkedIn no pudo procesar el video: ${body.processingFailureReason ?? 'sin detalle'}`);
    await new Promise((r) => setTimeout(r, delayMs));
  }
}

export async function publish(post, { saveProgress }) {
  const t = auth();
  const archivos = post.visual?.archivos ?? [];
  const meta = (rel) => archivos.find((a) => a.file === rel) ?? {};
  const progress = post.progress ?? {};
  // Las cargas ya hechas se conservan: un reintento no vuelve a subir lo que ya está en LinkedIn.
  const assets = progress.assets ?? [];
  for (let i = assets.length; i < post.media.length; i++) {
    const rel = post.media[i];
    assets.push(mediaKind(rel) === 'video' ? await uploadVideo(t, rel) : await uploadImage(t, rel));
    saveProgress({ ...progress, assets });
  }
  const alt = (i) => String(meta(post.media[i]).alt ?? '').slice(0, 4086);
  let content;
  if (assets.length === 1 && mediaKind(post.media[0]) === 'video') content = { media: { id: assets[0], title: String(meta(post.media[0]).title || post.title || '').slice(0, 200) } };
  else if (assets.length === 1) content = { media: { id: assets[0], ...(alt(0) ? { altText: alt(0) } : {}) } };
  else if (assets.length > 1) content = { multiImage: { images: assets.map((id, i) => ({ id, ...(alt(i) ? { altText: alt(i) } : {}) })) } };

  const res = await api(`${API}/rest/posts`, {
    method: 'POST', headers: headers(t),
    body: JSON.stringify({
      author: t.person, commentary: commentary(post), visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      ...(content ? { content } : {}),
      lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false,
    }),
  }, { final: true, what: 'LinkedIn publicación' });
  const urn = res.headers.get('x-restli-id') ?? res.body.id;
  if (!urn) throw new PublishError('LinkedIn respondió sin identificador de publicación', { ambiguous: true });
  return { externalId: urn, permalink: `https://www.linkedin.com/feed/update/${urn}/` };
}

// La creación devuelve 201 con el identificador. Con w_member_social no hay lectura posterior garantizada,
// así que "verificada" significa que LinkedIn aceptó la publicación y devolvió su identificador.
export async function verify(post) { return Boolean(post.external_id); }

// Métricas por publicación: requiere el permiso r_member_postAnalytics (Community Management API, sujeto a
// aprobación de LinkedIn). https://learn.microsoft.com/en-us/linkedin/marketing/community-management/members/post-statistics
export const METRIC_TYPES = {
  IMPRESSION: 'impressions', MEMBERS_REACHED: 'reach', REACTION: 'reactions', COMMENT: 'comments', RESHARE: 'shares',
  POST_SAVE: 'saves', POST_SEND: 'sends', LINK_CLICKS: 'clicks', FOLLOWER_GAINED_FROM_CONTENT: 'followers_gained', PROFILE_VIEW_FROM_CONTENT: 'profile_views',
};
export async function metrics(post) {
  if (!config.linkedin.analytics || !post.external_id) return null;
  const t = auth();
  const kind = post.external_id.includes(':share:') ? 'share' : 'ugc';
  const entity = `(${kind}:${encodeURIComponent(post.external_id)})`;
  const out = {};
  for (const [q, key] of Object.entries(METRIC_TYPES)) {
    try {
      const { body } = await api(`${API}/rest/memberCreatorPostAnalytics?q=entity&entity=${entity}&queryType=${q}&aggregation=TOTAL`, { headers: headers(t) }, { what: `LinkedIn métrica ${q}` });
      out[key] = body.elements?.[0]?.count ?? 0;
    } catch (err) {
      // Algunas métricas solo existen en versiones recientes de la API; una que falle no anula las demás.
      if (['impressions', 'reactions', 'comments'].includes(key)) throw err;
      out[key] = null;
    }
  }
  return out;
}
