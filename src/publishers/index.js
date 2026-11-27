// Registro del publicador. El aplicativo publica solo en LinkedIn.
// En modo "simulacion" nada llega a LinkedIn: la pieza se escribe en data/outbox con el cuerpo exacto
// (texto en "little text format", tipo de contenido y archivos) que se habría enviado.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import * as linkedin from './linkedin.js';
import { postMediaType } from '../media.js';

export const REAL = { linkedin };

const simulado = {
  name: 'linkedin',
  configured: () => true,
  async publish(post) {
    const dir = path.join(config.dataDir, 'outbox');
    fs.mkdirSync(dir, { recursive: true });
    const id = `sim-${post.id}-${Date.now()}`;
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({
      platform: 'linkedin', commentary: linkedin.commentary(post), tipo: postMediaType(post.media), media: post.media,
      archivos: post.visual?.archivos ?? [], scheduled_at: post.scheduled_at, sent_at: new Date().toISOString(),
    }, null, 2));
    return { externalId: id, permalink: `simulacion://linkedin/${id}` };
  },
  async verify(post) { return fs.existsSync(path.join(config.dataDir, 'outbox', `${post.external_id}.json`)); },
  async metrics() { return null; },
};

export function getPublishers() {
  return config.publishMode === 'real' ? REAL : { linkedin: simulado };
}
