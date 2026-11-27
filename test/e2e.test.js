// Pruebas de extremo a extremo con base de datos temporal y publicador simulado.
// Verifican las garantías del sistema: nada sale sin aprobación individual y vigente, sin duplicados,
// y que las solicitudes a LinkedIn (texto, imagen, varias imágenes, GIF y video) tienen la forma documentada.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oe-test-'));
process.env.OE_ENV_FILE = path.join(tmp, 'no-existe.env');
process.env.OE_DATA_DIR = tmp;
process.env.PUBLISH_MODE = 'simulacion';
process.env.APP_SECRET = 'secreto-de-prueba-0123456789';
process.env.LINKEDIN_ANALYTICS = 'false';

const { getPost, listPosts, getDb, closeDb, secretSet, secretGet, kvGet } = await import('../src/db.js');
const wf = await import('../src/workflow.js');
const { cargarDemo } = await import('../src/demo.js');
const { tick, recoverInterrupted } = await import('../src/scheduler.js');
const { PublishError, setToken } = await import('../src/publishers/common.js');
const { localToUtc, utcToLocal, mondayOf } = await import('../src/config.js');
const { collectMetrics, dashboard, saveMetrics } = await import('../src/analytics.js');
const linkedin = await import('../src/publishers/linkedin.js');
const { saveUpload, sniff, mediaRules, postMediaType, MediaError } = await import('../src/media.js');
const { runQa } = await import('../src/qa.js');
const { prepararPieza } = await import('../src/agents/pipeline.js');

const WEEK = '2099-01-05'; // lunes lejano: las fechas programadas siempre están en el futuro
let ids; let calls = [];
const fake = (behavior) => ({ linkedin: {
  async publish(post, ctx) { calls.push(post.id); if (behavior) return behavior(post, ctx); return { externalId: `urn:li:share:${post.id}`, permalink: `https://example.test/${post.id}` }; },
  async verify() { return true; },
  async metrics() { return { impressions: 1000, reactions: 40, comments: 5, shares: 3, saves: 2 }; },
} });
const due = (id) => Date.parse(getPost(id).scheduled_at) + 60_000;
const pieza = (n) => getPost(ids[n]);
const reaprobar = (id) => { wf.submitForApproval(id, { errors: [], warnings: [] }); wf.approve(id, wf.computeHash(getPost(id))); };

before(async () => { ids = (await cargarDemo(WEEK)).ids; });
after(() => { closeDb(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('la parrilla de prueba se prepara y pasa por control de calidad', () => {
  const posts = listPosts({ week: WEEK, platform: 'linkedin' });
  assert.equal(posts.length, 4);
  const carrusel = pieza(0);
  assert.equal(carrusel.status, 'pendiente_aprobacion');
  assert.equal(carrusel.media.length, 5, 'cinco láminas de marca');
  for (const rel of carrusel.media) assert.ok(fs.statSync(path.join(tmp, rel)).size > 10_000);
  assert.deepEqual(pieza(1).media, ['uploads/demo/imagen-de-prueba.png'], 'la imagen subida se publica tal cual, sin renderizar');
  assert.equal(pieza(1).status, 'pendiente_aprobacion', 'una pieza manual sin fuentes no se bloquea');
  assert.equal(pieza(2).media.length, 0);
  assert.equal(pieza(3).status, 'qa_fallida');
  assert.match(pieza(3).qa.errors.join(' '), /caracteres/);
});

test('sin aprobación no se publica nada, aunque la hora haya pasado', async () => {
  calls = [];
  assert.deepEqual(await tick({ nowMs: Date.parse('2099-02-01T00:00:00Z'), publishers: fake() }), []);
  assert.deepEqual(calls, []);
});

test('una pieza bloqueada por calidad no se puede aprobar', () => {
  assert.throws(() => wf.approve(ids[3], wf.computeHash(pieza(3))), wf.WorkflowError);
});

test('aprobar exige el hash del contenido que se mostró', () => {
  assert.throws(() => wf.approve(ids[0], 'hash-viejo'), /cambió/);
  assert.throws(() => wf.approve(ids[0], undefined), /cambió/);
});

test('la aprobación es individual: aprobar una pieza no autoriza las demás', async () => {
  wf.approve(ids[0], wf.computeHash(pieza(0)));
  calls = [];
  const r = await tick({ nowMs: Date.parse('2099-02-01T00:00:00Z'), publishers: fake() });
  assert.deepEqual(calls, [], 'la hora pasó hace demasiado: no sale tarde');
  assert.equal(r[0].result, 'vencida');
  wf.reopen(ids[0]); reaprobar(ids[0]);
  calls = [];
  assert.equal((await tick({ nowMs: due(ids[0]), publishers: fake() }))[0].result, 'publicada');
  const after = pieza(0);
  assert.equal(after.status, 'verificada');
  assert.ok(after.permalink && after.published_at && after.verified_at);
  assert.equal(pieza(1).status, 'pendiente_aprobacion');
  assert.equal(pieza(2).status, 'pendiente_aprobacion');
});

test('no hay duplicados: un segundo ciclo no vuelve a publicar', async () => {
  calls = [];
  await tick({ nowMs: Date.parse('2099-02-01T00:00:00Z'), publishers: fake() });
  assert.deepEqual(calls, []);
});

test('no se publica antes de la hora programada', async () => {
  wf.approve(ids[1], wf.computeHash(pieza(1)));
  calls = [];
  await tick({ nowMs: Date.parse(pieza(1).scheduled_at) - 60_000, publishers: fake() });
  assert.deepEqual(calls, []);
  assert.equal(pieza(1).status, 'aprobada');
});

test('editar el texto alternativo de una imagen aprobada anula la aprobación', () => {
  const p = pieza(1);
  wf.saveContent(p.id, { visual: { ...p.visual, archivos: p.visual.archivos.map((a) => ({ ...a, alt: 'Otra descripción' })) } }, 'titular');
  assert.equal(pieza(1).status, 'borrador'); assert.equal(pieza(1).approved_hash, null);
});

test('si el archivo cambia tras aprobar, el publicador se niega', async () => {
  reaprobar(ids[1]);
  fs.appendFileSync(path.join(tmp, pieza(1).media[0]), 'x');
  calls = [];
  await tick({ nowMs: due(ids[1]), publishers: fake() });
  assert.deepEqual(calls, []);
  assert.equal(pieza(1).status, 'pendiente_aprobacion');
});

test('fallo recuperable: reintenta con espera y luego publica una sola vez', async () => {
  wf.approve(ids[2], wf.computeHash(pieza(2)));
  let n = 0; calls = [];
  const flaky = fake(async () => { if (++n === 1) throw new PublishError('HTTP 503', { retryable: true }); return { externalId: 'urn:li:share:ok', permalink: 'https://example.test/ok' }; });
  const t0 = due(ids[2]);
  assert.equal((await tick({ nowMs: t0, publishers: flaky }))[0].result, 'reintento');
  assert.deepEqual(await tick({ nowMs: t0 + 30_000, publishers: flaky }), [], 'respeta la espera');
  assert.equal((await tick({ nowMs: t0 + 3 * 60_000, publishers: flaky }))[0].result, 'publicada');
  assert.equal(calls.length, 2);
  assert.equal(pieza(2).status, 'verificada');
});

test('resultado incierto: no reintenta y genera alerta', async () => {
  reaprobar(ids[1]);
  calls = [];
  const amb = fake(async () => { throw new PublishError('conexión cortada', { ambiguous: true }); });
  assert.equal((await tick({ nowMs: due(ids[1]), publishers: amb }))[0].result, 'fallida');
  await tick({ nowMs: due(ids[1]) + 3_600_000, publishers: amb });
  assert.equal(calls.length, 1);
  assert.ok(getDb().prepare(`SELECT 1 FROM alerts WHERE post_id = ? AND message LIKE '%INCIERTO%'`).get(ids[1]));
});

test('reabrir exige nueva aprobación; un proceso interrumpido no se republica solo', async () => {
  wf.reopen(ids[1]);
  assert.equal(pieza(1).status, 'borrador');
  reaprobar(ids[1]);
  assert.ok(wf.claimForPublish(ids[1]));
  assert.equal(wf.claimForPublish(ids[1]), null, 'no se puede reclamar dos veces');
  assert.equal(recoverInterrupted(), 1);
  assert.equal(pieza(1).status, 'fallida');
});

test('rechazar y solicitar ajustes quedan registrados en el historial', () => {
  assert.throws(() => wf.requestChanges(ids[3], ''), /ajustes/);
  wf.requestChanges(ids[3], 'Acortar');
  wf.reject(ids[3], 'No aporta');
  const tipos = getDb().prepare('SELECT type FROM events WHERE post_id = ? ORDER BY id').all(ids[3]).map((e) => e.type);
  assert.ok(tipos.includes('ajustes_solicitados') && tipos.includes('rechazada'));
});

// ---------- Archivos ----------
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(80 * 1024)]);
const GIF = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');

test('archivos: el tipo se reconoce por el contenido y se aplican las reglas de LinkedIn', async () => {
  assert.equal(sniff(GIF).kind, 'gif');
  assert.equal(sniff(MP4).kind, 'video');
  assert.equal(sniff(Buffer.from('no es imagen')), null);
  const gif = await saveUpload(Readable.from([GIF]), 'animacion.gif');
  assert.equal(gif.kind, 'gif'); assert.equal(gif.frames, 1);
  const video = await saveUpload(Readable.from([MP4]), 'clip.mov');
  assert.equal(video.kind, 'video'); assert.match(video.file, /\.mp4$/, 'la extensión sigue al contenido real');
  await assert.rejects(saveUpload(Readable.from([Buffer.from('hola mundo, texto plano')]), 'x.jpg'), MediaError);
  await assert.rejects(saveUpload(Readable.from([MP4.subarray(0, 2000)]), 'corto.mp4'), /75 KB/);
  assert.deepEqual(mediaRules([video.file]), []);
  assert.match(mediaRules([video.file, gif.file]).join(), /combinar/);
  assert.match(mediaRules(Array(21).fill(gif.file)).join(), /20/);
  assert.equal(postMediaType([]), 'texto'); assert.equal(postMediaType([gif.file]), 'gif');
  assert.equal(postMediaType([gif.file, gif.file]), 'varias imagenes'); assert.equal(postMediaType([video.file]), 'video');
});

test('control de calidad: un video combinado con imágenes no se puede aprobar', async () => {
  const gif = await saveUpload(Readable.from([GIF]), 'a.gif');
  const video = await saveUpload(Readable.from([MP4]), 'b.mp4');
  const id = wf.createPost({ week: WEEK, platform: 'linkedin', pillar: 'innovacion', format: 'comentario', title: 'mezcla', body: 'Texto de prueba de mezcla', hashtags: [], scheduled_at: localToUtc('2099-01-09T10:00'), origin: 'manual', visual: { slides: [], archivos: [gif, video] } });
  assert.equal(await prepararPieza(id), 'qa_fallida');
  assert.match(getPost(id).qa.errors.join(), /video/);
});

// ---------- Solicitudes a LinkedIn (fetch simulado) ----------
async function conLinkedInSimulado(fn) {
  const reqs = []; const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url); reqs.push({ url: u, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body });
    const json = (o, h = {}) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json', ...h } });
    if (u.includes('/rest/images?action=initializeUpload')) return json({ value: { uploadUrl: 'https://upload.test/img', image: `urn:li:image:${reqs.length}` } });
    if (u.includes('/rest/videos?action=initializeUpload')) return json({ value: { video: 'urn:li:video:V1', uploadToken: 'tok', uploadInstructions: [{ uploadUrl: 'https://upload.test/v1', firstByte: 0, lastByte: 49_999 }, { uploadUrl: 'https://upload.test/v2', firstByte: 50_000, lastByte: MP4.length - 1 }] } });
    if (u.startsWith('https://upload.test/v')) return new Response('', { status: 200, headers: { etag: `etag-${u.at(-1)}` } });
    if (u.startsWith('https://upload.test/')) return new Response('', { status: 201 });
    if (u.includes('/rest/videos?action=finalizeUpload')) return new Response('', { status: 200 });
    if (u.includes('/rest/videos/')) return json({ status: 'AVAILABLE' });
    if (u.endsWith('/rest/posts')) return new Response('', { status: 201, headers: { 'x-restli-id': 'urn:li:share:999' } });
    return new Response('no simulado', { status: 500 });
  };
  try { return await fn(reqs); } finally { globalThis.fetch = original; }
}
const postDe = (reqs) => JSON.parse(reqs.find((r) => r.url.endsWith('/rest/posts')).body);

test('LinkedIn: texto con caracteres reservados y hashtags en formato de plantilla', async () => {
  setToken('linkedin', { access_token: 'a', expires_at: Date.now() + 86_400_000, person: 'urn:li:person:P' });
  await conLinkedInSimulado(async (reqs) => {
    const out = await linkedin.publish({ title: 't', body: 'Hola (prueba) #1 con *énfasis* y @alguien', hashtags: ['IA', 'Datos'], media: [], visual: {} }, { saveProgress() {} });
    assert.equal(out.externalId, 'urn:li:share:999');
    const b = postDe(reqs);
    assert.equal(b.commentary, 'Hola \\(prueba\\) \\#1 con \\*énfasis\\* y \\@alguien\n\n{hashtag|\\#|IA} {hashtag|\\#|Datos}');
    assert.equal(b.author, 'urn:li:person:P'); assert.equal(b.visibility, 'PUBLIC'); assert.equal(b.lifecycleState, 'PUBLISHED');
    assert.equal(b.content, undefined);
    const h = reqs.at(-1).headers;
    assert.equal(h['X-Restli-Protocol-Version'], '2.0.0'); assert.match(h['Linkedin-Version'], /^\d{6}$/);
  });
});

test('LinkedIn: una imagen, varias imágenes (con texto alternativo) y GIF', async () => {
  const gif = await saveUpload(Readable.from([GIF]), 'g.gif');
  const media = [gif.file, gif.file, gif.file];
  await conLinkedInSimulado(async (reqs) => {
    await linkedin.publish({ title: 't', body: 'uno', hashtags: [], media: [gif.file], visual: { archivos: [{ file: gif.file, alt: 'Descripción' }] } }, { saveProgress() {} });
    assert.deepEqual(Object.keys(postDe(reqs).content), ['media']);
    assert.equal(postDe(reqs).content.media.altText, 'Descripción');
    assert.ok(reqs.some((r) => r.url === 'https://upload.test/img' && r.method === 'PUT'));
  });
  await conLinkedInSimulado(async (reqs) => {
    const progreso = [];
    await linkedin.publish({ title: 't', body: 'varias', hashtags: [], media, visual: {} }, { saveProgress: (p) => progreso.push(p) });
    assert.equal(postDe(reqs).content.multiImage.images.length, 3);
    assert.equal(progreso.at(-1).assets.length, 3, 'cada carga queda guardada para no repetirla en un reintento');
  });
  await conLinkedInSimulado(async (reqs) => {
    await linkedin.publish({ title: 't', body: 'reintento', hashtags: [], media, visual: {}, progress: { assets: ['urn:li:image:A', 'urn:li:image:B'] } }, { saveProgress() {} });
    assert.equal(reqs.filter((r) => r.url.includes('initializeUpload')).length, 1, 'solo sube la imagen que faltaba');
  });
});

test('LinkedIn: video por partes con ETag y cierre de carga', async () => {
  const video = await saveUpload(Readable.from([MP4]), 'v.mp4');
  await conLinkedInSimulado(async (reqs) => {
    await linkedin.publish({ title: 'Mi video', body: 'video', hashtags: [], media: [video.file], visual: { archivos: [{ file: video.file, title: 'Título del video' }] } }, { saveProgress() {} });
    const init = JSON.parse(reqs.find((r) => r.url.includes('videos?action=initializeUpload')).body);
    assert.equal(init.initializeUploadRequest.fileSizeBytes, MP4.length);
    const partes = reqs.filter((r) => r.url.startsWith('https://upload.test/v'));
    assert.equal(partes.length, 2); assert.equal(partes[0].body.length, 50_000); assert.equal(partes[1].body.length, MP4.length - 50_000);
    const fin = JSON.parse(reqs.find((r) => r.url.includes('finalizeUpload')).body);
    assert.deepEqual(fin.finalizeUploadRequest, { video: 'urn:li:video:V1', uploadToken: 'tok', uploadedPartIds: ['etag-1', 'etag-2'] });
    assert.deepEqual(postDe(reqs).content, { media: { id: 'urn:li:video:V1', title: 'Título del video' } });
  });
});

test('métricas: se recogen, se registran a mano y alimentan el análisis', async () => {
  const p = pieza(0);
  const n = await collectMetrics({ nowMs: Date.parse(p.published_at) + 25 * 3_600_000, publishers: fake() });
  assert.equal(n, 2, 'mide las dos piezas publicadas (corte de 24 h)');
  assert.equal(await collectMetrics({ nowMs: Date.parse(p.published_at) + 26 * 3_600_000, publishers: fake() }), 0, 'no repite un corte ya medido');
  saveMetrics(ids[2], 'manual', 'manual', { impressions: 500, reactions: 10, comments: 10, shares: 0, saves: 0 });
  getDb().prepare('UPDATE posts SET published_at = ? WHERE id IN (?, ?)').run(new Date().toISOString(), ids[0], ids[2]);
  const d = dashboard({ days: 30 });
  assert.equal(d.con_metricas, 2);
  assert.equal(d.total.impressions, 1500);
  assert.equal(d.por_tipo['varias imagenes'].rate, 0.05);
  assert.equal(d.por_tipo.texto.rate, 0.04);
  assert.ok(d.hallazgos.some((h) => /Muestra pequeña/.test(h)), 'advierte que con pocas piezas no se concluye');
});

test('pieza pedida a Claude: investiga, redacta, diseña la imagen y queda pendiente de aprobación', async () => {
  const { setClient } = await import('../src/agents/claude.js');
  const { encolarPedidos, procesarCola } = await import('../src/agents/pipeline.js');
  const vistos = [];
  const respuesta = (text) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn', model: 'simulado', usage: { input_tokens: 1, output_tokens: 1 } });
  setClient({ beta: { messages: { stream: (params) => ({ finalMessage: async () => {
    vistos.push(params);
    if (!params.output_config.format) return respuesta('## Expediente\n- Dato verificado (Entidad, 2026) https://ejemplo.org/informe');
    return respuesta(JSON.stringify({
      title: 'Pieza de Claude', body: 'Texto redactado por Claude con su fuente.\n\nFuentes: Entidad, Informe 2026 https://ejemplo.org/informe', hashtags: ['#Datos', 'IA'], cta: 'Comentar',
      objective: 'o', audience: 'a', justification: 'j', pillar: 'datos', format: 'dato',
      sources: [{ title: 'Informe', publisher: 'Entidad', date: '2026', url: 'https://ejemplo.org/informe' }],
      claims: [{ text: 'Dato', type: 'hecho', source_url: 'https://ejemplo.org/informe' }],
      slides: [{ kind: 'dato', kicker: '', title: 'Qué mide', subtitle: '', body: 'Contexto', value: '42 %', source: 'Entidad, Informe 2026', author: '', rows: [], chart: { type: 'bar', unit: '', consulted: '', methodology: '', series: [] } }],
    }));
  } }) } } });
  encolarPedidos([{ tema: 'Un tema', indicaciones: 'Breve', local_datetime: '2099-01-08T12:15', imagen: 'una', archivos: [] }]);
  await procesarCola();
  // Pedido sin fecha: la pieza queda con la fecha por definir.
  encolarPedidos([{ tema: 'Otro tema', indicaciones: '', local_datetime: '', imagen: 'ninguna', archivos: [] }]);
  await procesarCola();
  const sinFecha = getPost(getDb().prepare('SELECT post_id FROM jobs ORDER BY id DESC LIMIT 1').get().post_id);
  assert.equal(sinFecha.fecha_definida, 0); assert.equal(sinFecha.media.length, 0, 'solo texto, como se pidió');
  assert.match(vistos.at(-1).messages[0].content, /por definir/);
  getDb().prepare('DELETE FROM jobs WHERE post_id = ?').run(sinFecha.id);
  const job = getDb().prepare('SELECT * FROM jobs ORDER BY id DESC LIMIT 1').get();
  assert.equal(job.status, 'lista', job.detail ?? '');
  const p = getPost(job.post_id);
  assert.equal(p.origin, 'claude'); assert.equal(p.status, 'pendiente_aprobacion');
  assert.deepEqual(p.hashtags, ['Datos', 'IA']);
  assert.equal(p.media.length, 1, 'renderizó la imagen de marca');
  assert.equal(p.week, '2099-01-05'); assert.equal(utcToLocal(p.scheduled_at), '2099-01-08T12:15');
  assert.ok(vistos[0].tools?.some((t) => t.type.startsWith('web_search')), 'la investigación usa búsqueda web');
  assert.ok(vistos[1].output_config.format, 'la redacción usa salida estructurada');
  setClient(undefined);
});

test('pieza sin fecha: no aparece como atrasada, no se aprueba sin fecha y se programa al aprobar', async () => {
  const id = wf.createPost({ week: WEEK, platform: 'linkedin', pillar: 'datos', format: 'reflexion', title: 'sin fecha', body: 'Texto de una pieza sin fecha definida.', hashtags: [], scheduled_at: '2000-01-01T12:00:00.000Z', fecha_definida: false, origin: 'claude', sources: [], visual: { slides: [] } });
  assert.equal(await prepararPieza(id), 'pendiente_aprobacion');
  assert.ok(!getPost(id).qa.warnings.some((w) => /ya pasó/.test(w)), 'la fecha provisional no genera advertencia');
  assert.throws(() => wf.approve(id, wf.computeHash(getPost(id))), /Define la fecha/);
  const hash = wf.computeHash(getPost(id));
  wf.definirFecha(id, localToUtc('2099-01-09T12:15'), mondayOf('2099-01-09'));
  wf.approve(id, hash); // definir la fecha no cambia el contenido aprobado
  const p = getPost(id);
  assert.equal(p.status, 'aprobada'); assert.equal(p.fecha_definida, 1); assert.equal(utcToLocal(p.scheduled_at), '2099-01-09T12:15'); assert.equal(p.week, '2099-01-05');
  calls = [];
  await tick({ nowMs: Date.parse(p.scheduled_at) - 60_000, publishers: fake() });
  assert.deepEqual(calls, [], 'no sale antes de la hora elegida');
  assert.equal((await tick({ nowMs: Date.parse(p.scheduled_at) + 60_000, publishers: fake() }))[0].result, 'publicada');
});

// Construye un .xlsx mínimo (ZIP sin compresión) con celdas de texto en línea.
function xlsxDePrueba(hojas) {
  const escx = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const col = (i) => String.fromCharCode(65 + i);
  const files = {
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    'xl/workbook.xml': `<workbook xmlns:r="r"><sheets>${hojas.map((h, i) => `<sheet name="${escx(h.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships>${hojas.map((h, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
  };
  hojas.forEach((h, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet><sheetData>${h.rows.map((r, f) => `<row r="${f + 1}">${r.map((v, c) => (v === '' ? '' : `<c r="${col(c)}${f + 1}" t="inlineStr"><is><t>${escx(v)}</t></is></c>`)).join('')}</row>`).join('')}</sheetData></worksheet>`; });
  const parts = []; const central = []; let off = 0;
  for (const [name, txt] of Object.entries(files)) {
    const data = Buffer.from(txt); const nm = Buffer.from(name);
    const loc = Buffer.alloc(30); loc.writeUInt32LE(0x04034b50, 0); loc.writeUInt32LE(data.length, 18); loc.writeUInt32LE(data.length, 22); loc.writeUInt16LE(nm.length, 26);
    const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(nm.length, 28); cen.writeUInt32LE(off, 42);
    parts.push(loc, nm, data); central.push(cen, nm); off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

test('importación del Excel de LinkedIn: empareja por identificador, distingue cifras completas y del periodo', async () => {
  const { importarExportacion } = await import('../src/importar.js');
  const A = '7525778092296957953'; const B = '7526772615076581379';
  getDb().prepare('UPDATE posts SET external_id = ? WHERE id = ?').run(`urn:li:share:${A}`, ids[0]);
  getDb().prepare('UPDATE posts SET external_id = ? WHERE id = ?').run(`urn:li:share:${B}`, ids[2]);
  const pubA = getPost(ids[0]).published_at.slice(0, 10).split('-').reverse().join('/');
  const url = (id, slug) => `https://www.linkedin.com/posts/usuario_${slug}-share-${id}-AbCd`;
  const libro = (inicio) => xlsxDePrueba([
    { name: 'DESCUBRIMIENTO', rows: [['Rendimiento general', `${inicio} - 27/11/2099`], ['Impresiones', '589']] },
    { name: 'PUBLICACIONES MÁS RECIENTES', rows: [
      ['URL de la publicación', 'Fecha de publicación', 'Tipo de publicación', 'Impresiones', 'Impresiones (de tu red)', 'Impresiones (fuera de tu red)', 'Miembros alcanzados', 'Seguidores obtenidos', 'Visualizaciones del perfil', 'Reacciones', 'Comentarios', 'Veces compartido', 'Veces guardado', 'Envíos', 'Interacciones con el botón personalizado'],
      [url(A, 'transformacion'), pubA, 'Imagen', '1.047', '40 %', '60 %', '830', '2', '5', '30', '4', '1', '2', '0', '0'],
      [url('7528496563434762241', 'otra'), '17/11/2026', 'Celebración', '183', '69 %', '31 %', '128', '0', '5', '6', '1', '0', '0', '0', '0']] },
    { name: 'PUBLICACIONES PRINCIPALES', rows: [
      ['Esta lista puede incluir 50 publicaciones como máximo'], [],
      ['URL de la publicación', 'Fecha de publicación', 'Interacciones', '', 'URL de la publicación', 'Fecha de publicación', 'Impresiones'],
      [url(B, 'ia'), '01/01/2000', '5', '', url(B, 'ia'), '01/01/2000', '120']] },
    { name: 'SEGUIDORES', rows: [['Total de seguidores el 27/11/2099', '319']] },
  ]);
  const r = importarExportacion(libro('01/01/1999'));
  assert.deepEqual(r.importadas.map((x) => x.id), [ids[0]]);
  assert.deepEqual(r.parciales.map((x) => x.id), [ids[2]]);
  assert.equal(r.otras_publicaciones, 1, 'la publicación que no salió del aplicativo no se importa');
  const mA = JSON.parse(getDb().prepare('SELECT data FROM metrics WHERE post_id = ? ORDER BY id DESC LIMIT 1').get(ids[0]).data);
  assert.equal(mA.impressions, 1047, 'el punto de miles se interpreta bien'); assert.equal(mA.reach, 830); assert.equal(mA.reactions, 30); assert.equal(mA.followers_gained, 2);
  const mB = JSON.parse(getDb().prepare('SELECT data FROM metrics WHERE post_id = ? ORDER BY id DESC LIMIT 1').get(ids[2]).data);
  assert.deepEqual(mB, { impressions: 120, interactions_total: 5 });
  assert.deepEqual(kvGet('seguidores').at(-1), { fecha: '2099-11-27', linkedin: 319 });
  assert.ok(importarExportacion(libro('01/01/1999')).importadas[0].repetida, 'importar dos veces no duplica');
  // Un periodo que empieza después de la publicación trae cifras parciales: no se usan como totales.
  const tarde = importarExportacion(libro('01/01/2099'));
  assert.deepEqual(tarde.sin_cubrir.map((x) => x.id), [ids[2]]);
  const d = dashboard({ days: 36500 });
  const fila = d.resultados.find((x) => x.id === ids[2]);
  assert.equal(fila.interactions, 5); assert.equal(fila.rate, 5 / 120);
});

test('datos oficiales y GIF animado: inflación calculada con los índices y gráfico de varios cuadros', async () => {
  const d = await import('../src/datos.js');
  const sharp = (await import('sharp')).default;
  const anexo = xlsxDePrueba([{ name: 'IndicesIPC', rows: [
    ['Total, Índice de Precios al Consumidor (IPC)'], [],
    ['Mes', '2024', '2025', '2026'],
    ['Enero', '100', '105', '110.25'], ['Febrero', '101', '106.05', '111.3525'], ['Marzo', '102', '107.1', ''], ['Abril', '103', '', ''], ['Mayo', '104', '', ''],
  ] }]);
  const indices = d.indicesDesdeAnexo(Buffer.concat([anexo]));
  assert.equal(indices['2025-02'], 106.05);
  const serie = d.inflacionAnual(indices);
  assert.deepEqual(serie.map((p) => [p.mes, p.valor]), [['2025-01', 5], ['2025-02', 5], ['2025-03', 5], ['2026-01', 5], ['2026-02', 5]]);
  const ipc = { url: 'https://ejemplo.org/anex-IPC-Indices-feb2026.xlsx', consultado: '2026-03-01', serie };
  const sm = { serie: [{ anio: 2025, aumento: 9.5 }, { anio: 2026, aumento: 23 }] };
  const lamina = d.laminaInflacionYSalario(ipc, sm, { meses: 5 });
  assert.deepEqual(lamina.chart.series[1].valores, [9.5, 9.5, 9.5, 23, 23]);
  assert.equal(lamina.chart.y.max, 25);
  const id = wf.createPost({ week: WEEK, platform: 'linkedin', pillar: 'economia', format: 'dato', title: 'gif', body: 'Pieza con gráfico animado de prueba.', hashtags: [], scheduled_at: localToUtc('2099-01-10T12:15'), origin: 'manual', sources: [], visual: { slides: [lamina] } });
  assert.equal(await prepararPieza(id), 'pendiente_aprobacion');
  const p = getPost(id);
  assert.match(p.media[0], /\.gif$/);
  const meta = await sharp(path.join(tmp, p.media[0]), { animated: true }).metadata();
  assert.equal(meta.pages, 5, 'un cuadro por mes'); assert.ok(meta.pages <= 250);
  assert.equal(p.tipo ?? (await import('../src/media.js')).postMediaType(p.media), 'gif');
});

test('utilidades: zona horaria, lunes de la semana y cifrado de credenciales', () => {
  assert.equal(localToUtc('2026-11-10T07:45', 'America/Bogota'), '2026-11-10T12:45:00.000Z');
  assert.equal(utcToLocal('2026-11-10T12:45:00.000Z', 'America/Bogota'), '2026-11-10T07:45');
  assert.equal(mondayOf('2026-11-29T10:00'), '2026-11-23');
  assert.equal(mondayOf('2026-11-23'), '2026-11-23');
  secretSet('token:prueba', { access_token: 'abc' });
  assert.deepEqual(secretGet('token:prueba'), { access_token: 'abc' });
  assert.ok(!JSON.stringify(kvGet('secret:token:prueba')).includes('abc'), 'el token no queda en claro');
});
