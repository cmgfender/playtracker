// @ts-check
// The MCP endpoint (POST /mcp): what an assistant or editor that speaks the Model Context Protocol
// asks this library (modelcontextprotocol.io). Its key is made in Settings and opens nothing else
// (auth.js createMcpToken); no other key, cookie or missing password opens it.
//
// Two eras of the protocol are answered, both without any state kept between requests: 2026-07-28,
// where each request says its own version, and the ones before it, which open with `initialize`.
// Every answer is one JSON object: nothing here takes long enough to stream.
import { HttpError } from '../util.js';
import { BRAND } from '../brand.js';
import { callTool, listTools, INSTRUCTIONS } from './mcp-tools.js';

const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
export const MCP_VERSIONS = [MODERN, ...LEGACY];
export const MCP_BODY_LIMIT = 256 * 1024;
const BATCH_MOST = 20;
const LIST_KEPT = 5 * 60_000; // how long a client may keep the list of tools
const META = 'io.modelcontextprotocol/';

const PARSE = -32700; const INVALID = -32600; const NO_METHOD = -32601; const BAD_PARAMS = -32602; const INTERNAL = -32603;
const HEADER_MISMATCH = -32020; const UNSUPPORTED = -32022;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @type {(status: number, code: number, message: string, more?: { id?: any, data?: any }) => { status: number, body: any }} */
const failure = (status, code, message, { id = null, data } = {}) => ({ status, body: { jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } } });

/** A header whose value may come as =?base64?…?= (names outside plain ASCII). */
function headerText(value) {
  const coded = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/.exec(value ?? '');
  return coded ? Buffer.from(coded[1], 'base64').toString('utf8') : value;
}

/** What is wrong with a 2026-07-28 request beside its headers, or null. */
function modernFault(msg, headers) {
  const { id, method, params } = msg;
  const meta = isObject(params?._meta) ? params._meta : {};
  const header = headers['mcp-protocol-version'];
  const asked = meta[`${META}protocolVersion`];
  if (typeof asked !== 'string') return failure(400, BAD_PARAMS, `params._meta must hold ${META}protocolVersion`, { id });
  if (header !== asked) return failure(400, HEADER_MISMATCH, 'Header mismatch: MCP-Protocol-Version does not match the request', { id });
  if (asked !== MODERN) return failure(400, UNSUPPORTED, 'Unsupported protocol version', { id, data: { supported: MCP_VERSIONS, requested: asked } });
  if (!isObject(meta[`${META}clientCapabilities`])) return failure(400, BAD_PARAMS, `params._meta must hold ${META}clientCapabilities`, { id });
  if (headers['mcp-method'] !== method) return failure(400, HEADER_MISMATCH, 'Header mismatch: Mcp-Method does not match the request', { id });
  if (method === 'tools/call' && headerText(headers['mcp-name']) !== params.name) return failure(400, HEADER_MISMATCH, 'Header mismatch: Mcp-Name does not match the request', { id });
  return null;
}

/** One message: { status, body } to answer, or null for a notification, which gets none. */
async function answer(msg, { headers, tools, info }) {
  if (!isObject(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return failure(400, INVALID, 'Not a JSON-RPC 2.0 request');
  if (!('id' in msg)) return null;
  const { id, method, params } = msg;
  if (typeof id !== 'string' && !Number.isInteger(id)) return failure(400, INVALID, 'id must be a string or a whole number');
  if (params !== undefined && !isObject(params)) return failure(400, BAD_PARAMS, 'params must be an object', { id });

  const version = headers['mcp-protocol-version'];
  const opens = method === 'initialize';
  const modern = !opens && (!!params?._meta?.[`${META}protocolVersion`] || (!!version && !LEGACY.includes(version)));
  if (modern) {
    // (an unknown version is said to be one before anything else is asked of the request)
    if (version && !MCP_VERSIONS.includes(version)) return failure(400, UNSUPPORTED, 'Unsupported protocol version', { id, data: { supported: MCP_VERSIONS, requested: version } });
    const fault = modernFault(msg, headers);
    if (fault) return fault;
  }
  const ok = (result) => ({ status: 200, body: { jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...result, _meta: { [`${META}serverInfo`]: info } } : result } });
  const kept = modern ? { ttlMs: LIST_KEPT, cacheScope: 'private' } : {};

  if (opens) {
    const asked = params?.protocolVersion;
    return ok({ protocolVersion: LEGACY.includes(asked) ? asked : LEGACY[0], capabilities: { tools: {} }, serverInfo: info, instructions: INSTRUCTIONS });
  }
  if (method === 'server/discover' && modern) return ok({ supportedVersions: MCP_VERSIONS, capabilities: { tools: {} }, instructions: INSTRUCTIONS, ...kept });
  if (method === 'ping' && !modern) return ok({});
  if (method === 'tools/list') {
    if (params?.cursor !== undefined) return failure(400, BAD_PARAMS, 'Unknown cursor: the list is one page', { id });
    return ok({ tools: listTools(tools.write), ...kept });
  }
  if (method === 'tools/call') {
    if (!listTools(tools.write).some((t) => t.name === params?.name)) return failure(modern ? 400 : 200, BAD_PARAMS, `Unknown tool: ${String(params?.name).slice(0, 80)}`, { id });
    if (params.arguments !== undefined && !isObject(params.arguments)) return failure(modern ? 400 : 200, BAD_PARAMS, 'arguments must be an object', { id });
    try {
      return ok({ content: [{ type: 'text', text: JSON.stringify(await callTool(params.name, params.arguments || {}, tools)) }], isError: false });
    } catch (err) {
      // what the asker can put right is said to the assistant, which asks again; anything else is ours
      if (!(err instanceof HttpError) || err.status >= 500) throw Object.assign(err, { rpcId: id });
      return ok({ content: [{ type: 'text', text: err.details ? `${err.message}\n${JSON.stringify(err.details)}` : err.message }], isError: true });
    }
  }
  return failure(modern ? 404 : 200, NO_METHOD, `Method not found: ${method.slice(0, 80)}`, { id });
}

/**
 * The answer to a POST's body: { status, body? }. tools: { app, router, write, pause } for mcp-tools.js.
 * failed(err) is told of a fault of this server's; the asker hears only that there was one.
 */
export async function mcpAnswer(text, { headers, tools, version, failed }) {
  const ctx = { headers, tools, info: { name: BRAND.id, title: BRAND.name, version } };
  const one = async (msg) => {
    try { return await answer(msg, ctx); } catch (err) {
      failed(err);
      return failure(500, INTERNAL, 'Internal error', { id: err.rpcId ?? null });
    }
  };
  let msg;
  try { msg = JSON.parse(text); } catch { return failure(400, PARSE, 'The body is not JSON'); }
  if (!Array.isArray(msg)) return (await one(msg)) || { status: 202 };
  // several messages in one body: only 2025-03-26 has them, and its clients may send no version
  if (!['2025-03-26', undefined].includes(headers['mcp-protocol-version']) || !msg.length || msg.length > BATCH_MOST) return failure(400, INVALID, 'Send one message at a time');
  const out = [];
  for (const m of msg) { const a = await one(m); if (a) out.push(a.body); }
  return out.length ? { status: 200, body: out } : { status: 202 };
}
