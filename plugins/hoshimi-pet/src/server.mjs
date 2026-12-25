import http from 'node:http';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { startInjector } from './cdp-injector.mjs';
import { createStateReader, crossPetAssetsDir, InvalidInput, MAX_IDLE_INTERVAL, MAX_SIZE, MIN_IDLE_INTERVAL, MIN_SIZE } from './state-reader.mjs';

const PROTOCOL_VERSIONS = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']);
const TOOL = {
  name: 'hoshimi_pet_config',
  description: 'View the Hoshimi Pet state or change its visibility, skin, size in pixels, free roaming, and idle interval in seconds.',
  inputSchema: {
    type: 'object',
    properties: {
      enabled: { type: 'boolean' },
      skin: { type: 'string', enum: ['gemini', 'gemini-magician'] },
      size: { type: 'integer', minimum: MIN_SIZE, maximum: MAX_SIZE },
      roam: { type: 'boolean' },
      idleInterval: { type: 'integer', minimum: MIN_IDLE_INTERVAL, maximum: MAX_IDLE_INTERVAL },
    },
    additionalProperties: false,
  },
};
const SETTINGS_FIELDS = Object.keys(TOOL.inputSchema.properties);

function logError(error) {
  process.stderr.write(`[hoshimi-pet] ${error.message}\n`);
}

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 16384) {
      request.resume();
      throw new InvalidInput('Settings body exceeds 16 KiB');
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
  } catch {
    throw new InvalidInput('Expected a JSON settings object');
  }
}

export async function startHttpServer(reader, { onError = logError } = {}) {
  const settingsToken = randomUUID();
  const server = http.createServer(async (request, response) => {
    if (request.headers.host !== `127.0.0.1:${server.address()?.port}`) {
      json(response, 403, { error: 'Expected a loopback Host header' });
      return;
    }
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Hoshimi-Pet-Token');
    response.setHeader('Access-Control-Allow-Private-Network', 'true');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'no-store');

    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }
    try {
      if (!request.url?.startsWith('/')) throw new InvalidInput('Expected an API path');
      const url = new URL(request.url, `http://${request.headers.host}`);
      switch (`${request.method} ${url.pathname}`) {
        case 'GET /api/health':
          json(response, 200, { ok: true });
          break;
        case 'GET /api/settings':
          json(response, 200, reader.getSettings());
          break;
        case 'POST /api/settings':
          // Browser writes need the capability injected via CDP, not just a guessed loopback port.
          if (request.headers.origin !== undefined && request.headers['x-hoshimi-pet-token'] !== settingsToken) {
            json(response, 403, { error: 'Invalid settings token' });
            break;
          }
          json(response, 200, reader.updateSettings(await readBody(request)));
          break;
        case 'GET /api/state':
          json(response, 200, reader.getState(url.searchParams.get('cascadeId')));
          break;
        case 'GET /api/asset': {
          const format = url.searchParams.get('format') ?? 'json';
          if (format !== 'json' && format !== 'raw') throw new InvalidInput('Invalid asset format');
          const asset = reader.getAsset(url.searchParams.get('skin'), url.searchParams.get('pose'));
          if (!asset) {
            json(response, 404, { error: 'Asset not found' });
            break;
          }
          response.setHeader('Cache-Control', 'public, max-age=3600');
          const { buffer, resolvedSkin, resolvedPose } = asset;
          if (format === 'raw') {
            response.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': buffer.length });
            response.end(buffer);
          } else {
            json(response, 200, { dataUrl: `data:image/webp;base64,${buffer.toString('base64')}`, resolvedSkin, resolvedPose });
          }
          break;
        }
        default:
          json(response, 404, { error: 'Unknown API route' });
      }
    } catch (error) {
      if (error instanceof InvalidInput) {
        json(response, 400, { error: error.message });
      } else {
        onError(error);
        if (!response.destroyed) json(response, 500, { error: 'Hoshimi Pet request failed' });
      }
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      server.on('error', onError);
      resolve();
    });
  });
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    settingsToken,
    close() {
      return new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      });
    },
  };
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function mcpReply(line, reader) {
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    return rpcError(null, -32700, 'Parse error');
  }
  const id = request?.id;
  const validId = id === null || typeof id === 'string' || typeof id === 'number';
  if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string' || (id !== undefined && !validId)) {
    return rpcError(validId ? id : null, -32600, 'Invalid request');
  }
  if (id === undefined) return undefined;

  let result;
  switch (request.method) {
    case 'initialize': {
      const version = request.params?.protocolVersion;
      result = {
        protocolVersion: PROTOCOL_VERSIONS.has(version) ? version : '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'hoshimi-pet', version: '1.0.0' },
      };
      break;
    }
    case 'notifications/initialized':
    case 'ping':
      result = {};
      break;
    case 'tools/list':
      result = { tools: [TOOL] };
      break;
    case 'tools/call': {
      if (request.params?.name !== TOOL.name) return rpcError(id, -32602, 'Unknown tool');
      const args = request.params.arguments === undefined ? {} : request.params.arguments;
      try {
        if (args === null || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length) {
          reader.updateSettings(args, SETTINGS_FIELDS);
        }
        const state = reader.getState();
        result = { content: [{ type: 'text', text: JSON.stringify(state) }] };
      } catch (error) {
        if (!(error instanceof InvalidInput)) throw error;
        result = { isError: true, content: [{ type: 'text', text: error.message }] };
      }
      break;
    }
    default:
      return rpcError(id, -32601, 'Method not found');
  }
  return { jsonrpc: '2.0', id, result };
}

async function main() {
  const assetsDir = crossPetAssetsDir();
  const reader = createStateReader({ assetsDir, settingsFile: process.env.HOSHIMI_PET_SETTINGS_FILE || undefined, onError: logError });
  const httpServer = startHttpServer(reader);
  let stopping = false;
  let stopInjector;

  async function shutdown() {
    if (stopping) return;
    stopping = true;
    process.stdin.pause();
    try {
      await stopInjector?.();
    } finally {
      await (await httpServer).close();
    }
  }

  function end() {
    void shutdown().catch((error) => {
      logError(error);
      process.exitCode = 1;
    });
  }

  const write = (reply) => process.stdout.write(`${JSON.stringify(reply)}\n`);
  let pending = '';
  let discardLine = false;
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    if (stopping) return;
    const pieces = chunk.split('\n');
    for (const [index, piece] of pieces.entries()) {
      if (!discardLine && pending.length + piece.length > 1048576) {
        write(rpcError(null, -32700, 'MCP message exceeds 1 MiB'));
        pending = '';
        discardLine = true;
      }
      if (!discardLine) pending += piece;
      if (index === pieces.length - 1) break;
      if (pending.trim()) {
        let reply;
        try {
          reply = mcpReply(pending, reader);
        } catch (error) {
          logError(error);
          reply = rpcError(JSON.parse(pending).id, -32603, 'Internal error');
        }
        if (reply) write(reply);
      }
      pending = '';
      discardLine = false;
    }
  });
  process.stdin.once('end', end);
  process.stdin.on('error', (error) => { logError(error); end(); });
  process.stdout.on('error', (error) => { logError(error); end(); });
  process.once('SIGINT', end);
  process.once('SIGTERM', end);

  try {
    const { base: apiBase, settingsToken } = await httpServer;
    if (!stopping && process.env.HOSHIMI_PET_NO_CDP !== '1') {
      stopInjector = startInjector({ apiBase, settingsToken, assetsDir, onError: logError });
    }
  } catch (error) {
    logError(error);
    process.exitCode = 1;
    end();
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  await main();
}
