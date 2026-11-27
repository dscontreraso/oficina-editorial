// Envoltura única para llamar a Claude. Todos los agentes pasan por aquí, de modo que
// cada ejecución queda registrada (tabla agent_runs) con su entrada, salida y consumo.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config.js';
import { getDb, now } from '../db.js';

let client;
// Las credenciales las resuelve el SDK, en este orden: ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN y, si no hay
// ninguna, el perfil guardado por `ant auth login` (en Windows, %APPDATA%\Anthropic\credentials\<perfil>.json).
export const getClient = () => (client ??= new Anthropic());
// Solo para pruebas: permite sustituir el cliente por uno simulado.
export const setClient = (c) => { client = c; };

export class AgentError extends Error {}

// Fuente de credenciales disponible: 'clave' (variable de entorno), 'sesion' (perfil de `ant auth login`) o null.
// Solo comprueba que existan; si la sesión venció, la primera llamada a Claude lo informa.
export function credencialesClaude() {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return 'clave';
  const base = process.env.ANTHROPIC_CONFIG_DIR || (process.platform === 'win32' ? path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'Anthropic') : path.join(os.homedir(), '.config', 'anthropic'));
  try { return fs.readdirSync(path.join(base, 'credentials')).some((f) => f.endsWith('.json')) ? 'sesion' : null; } catch { return null; }
}
export const hayClaude = () => credencialesClaude() !== null;

/**
 * @param {object} o
 * @param {string} o.agent      nombre del agente (trazabilidad)
 * @param {string} o.system     instrucciones estables del agente
 * @param {string} o.user       encargo concreto
 * @param {object} [o.schema]   JSON Schema: si se indica, la respuesta es JSON validado
 * @param {boolean} [o.webSearch] habilita búsqueda y lectura web del lado del servidor
 */
export async function runAgent({ agent, week = null, system, user, schema, webSearch = false, maxTokens = 32000 }) {
  const params = {
    model: config.claude.model,
    max_tokens: maxTokens,
    system,
    output_config: { effort: config.claude.effort },
    messages: [{ role: 'user', content: user }],
    betas: [],
  };
  if (schema) params.output_config.format = { type: 'json_schema', schema };
  if (webSearch) {
    params.tools = [
      { type: 'web_search_20260209', name: 'web_search', max_uses: config.claude.maxSearches },
      // Tope de contenido por documento leído: evita que un PDF o una página enorme se cobre entera varias veces.
      { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: config.claude.maxSearches, max_content_tokens: config.claude.maxFetchTokens },
    ];
  }
  // Si el modelo declina por un clasificador de seguridad, el servidor reintenta con el modelo de respaldo.
  if (config.claude.fallbacks) { params.betas.push('server-side-fallback-2026-07-01'); params.fallbacks = 'default'; }
  if (!params.betas.length) delete params.betas;

  const usage = { input_tokens: 0, output_tokens: 0 };
  let message;
  try {
    for (let i = 0; i < 8; i++) {
      message = await getClient().beta.messages.stream(params).finalMessage();
      usage.input_tokens += message.usage?.input_tokens ?? 0;
      usage.output_tokens += message.usage?.output_tokens ?? 0;
      // Un turno largo con herramientas del servidor puede pausarse: se reenvía para continuar.
      if (message.stop_reason !== 'pause_turn') break;
      params.messages.push({ role: 'assistant', content: message.content });
    }
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new AgentError('Credenciales de Claude inválidas, ausentes o vencidas. Si usas la sesión de `ant`, vuelve a ejecutar `ant auth login`; si usas clave, revisa ANTHROPIC_API_KEY.');
    if (err instanceof Anthropic.RateLimitError) throw new AgentError('Límite de uso de la API de Claude alcanzado; intenta más tarde.');
    if (err instanceof Anthropic.APIError) throw new AgentError(`Error de la API de Claude (${err.status}): ${err.message}`);
    throw err;
  }
  if (message.stop_reason === 'refusal') throw new AgentError(`El modelo declinó la solicitud del agente "${agent}".`);
  if (message.stop_reason === 'max_tokens') throw new AgentError(`La respuesta del agente "${agent}" quedó truncada (max_tokens).`);

  const text = message.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let output = text;
  if (schema) {
    try { output = JSON.parse(text); } catch { throw new AgentError(`El agente "${agent}" no devolvió JSON válido.`); }
  }
  getDb().prepare('INSERT INTO agent_runs (week, agent, at, model, input, output, usage) VALUES (?,?,?,?,?,?,?)')
    .run(week, agent, now(), message.model, user.slice(0, 20000), text.slice(0, 200000), JSON.stringify(usage));
  return output;
}
