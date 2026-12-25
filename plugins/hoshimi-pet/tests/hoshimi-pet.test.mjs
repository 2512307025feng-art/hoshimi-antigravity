import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createContext, Script } from 'node:vm';
import { startInjector } from '../src/cdp-injector.mjs';
import { startHttpServer } from '../src/server.mjs';
import { createStateReader, InvalidInput } from '../src/state-reader.mjs';

const defaults = { enabled: true, skin: 'gemini', position: 'right', size: 140, roam: true, idleInterval: 45 };
const idle = { pose: 'idle', event: null, tool: null, ts: null, compactionCount: 0, justCompacted: false };
const noMulti = { active: false, busyCount: 0, level: 'none', asking: false, sessions: [] };
const cascadeId = 'c1af98ea-610d-4f9a-b2e3-bb125cbc91ba';
const otherId = 'c2af98ea-610d-4f9a-b2e3-bb125cbc91ba';
const now = Date.UTC(2026, 11, 25);

function fixture(t) {
  const root = fs.mkdtempSync(fileURLToPath(new URL('./.hoshimi-pet-test-', import.meta.url)));
  t.after(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const options = {
    settingsFile: path.join(root, 'data', 'settings.json'),
    assetsDir: path.join(root, 'characters'),
    stateDir: path.join(root, 'state'),
    conversationsDir: path.join(root, 'conversations'),
    now: () => now,
  };
  return { root, options, reader: createStateReader(options) };
}

function write(filename, contents) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
}

function singleState(reader, id) {
  const state = reader.getState(id);
  delete state.multi;
  return state;
}

test('settings default, merge and persist; invalid patches do not replace settings', (t) => {
  const { options, reader } = fixture(t);
  assert.deepEqual(reader.getSettings(), defaults);
  write(options.settingsFile, JSON.stringify({ enabled: false, size: 160 }));
  assert.deepEqual(reader.getSettings(), { ...defaults, enabled: false, size: 160 });
  const smallest = reader.updateSettings({ size: 64, idleInterval: 15, skin: 'gemini-magician' });
  assert.deepEqual(smallest, { ...defaults, enabled: false, size: 64, idleInterval: 15, skin: 'gemini-magician' });
  assert.deepEqual(createStateReader(options).getSettings(), smallest);
  const saved = reader.updateSettings({ size: 220, idleInterval: 180, roam: false });
  assert.deepEqual(saved, { ...smallest, size: 220, idleInterval: 180, roam: false });
  assert.deepEqual(createStateReader(options).getSettings(), saved);
  const invalidSizes = [63, 221, 104.5, '104', null, NaN, Infinity, undefined];
  const invalidIntervals = [14, 181, 45.5, '45', null, NaN, Infinity, undefined];
  for (const patch of [null, [], { enabled: 0 }, { skin: '../gemini' }, { position: 'top' }, { other: true },
    ...invalidSizes.map((size) => ({ size })), ...invalidIntervals.map((idleInterval) => ({ idleInterval })),
    ...[0, 'false', null, undefined].map((roam) => ({ roam }))]) {
    assert.throws(() => reader.updateSettings(patch), InvalidInput);
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(options.settingsFile, 'utf8')), saved);
  write(options.settingsFile, '{"roam":"true"}');
  assert.throws(() => reader.getSettings(), /Invalid persisted settings: roam must be a boolean/);
});

test('asset whitelist, ordered fallbacks and Buffer cache', (t) => {
  const { options, reader } = fixture(t);
  const avatar = path.join(options.assetsDir, 'gemini', 'avatar.webp');
  const magicianIdle = path.join(options.assetsDir, 'gemini-magician', 'idle.webp');
  write(avatar, 'original avatar');
  write(magicianIdle, 'magician idle');
  write(path.join(options.assetsDir, 'gemini', 'idle.webp'), 'original idle');
  const result = reader.getAsset('gemini-magician', 'avatar');
  assert.deepEqual(result, {
    resolvedSkin: 'gemini', resolvedPose: 'avatar', buffer: Buffer.from('original avatar'),
  });
  assert.equal(reader.getAsset('gemini-magician', 'compact').resolvedSkin, 'gemini-magician');
  fs.unlinkSync(magicianIdle);
  assert.equal(createStateReader(options).getAsset('gemini-magician', 'compact').buffer.toString(), 'original idle');
  const geminiIdle2 = path.join(options.assetsDir, 'gemini', 'idle-2.webp');
  const geminiIdle3 = path.join(options.assetsDir, 'gemini', 'idle-3.webp');
  write(geminiIdle2, 'standing idle 2');
  assert.equal(reader.getAsset('gemini', 'idle-3').resolvedPose, 'idle-2');
  fs.unlinkSync(geminiIdle2);
  write(geminiIdle3, 'standing idle 3');
  assert.equal(createStateReader(options).getAsset('gemini', 'idle-2').resolvedPose, 'idle-3');
  fs.unlinkSync(geminiIdle3);
  assert.equal(createStateReader(options).getAsset('gemini', 'idle-3').resolvedPose, 'idle');
  write(magicianIdle, 'magician idle');
  write(path.join(options.assetsDir, 'gemini', 'idle-blink.webp'), 'other skin blink');
  assert.equal(reader.getAsset('gemini-magician', 'idle-blink').resolvedPose, 'idle');
  write(path.join(options.assetsDir, 'gemini-magician', 'idle-blink.webp'), 'magician blink');
  assert.equal(reader.getAsset('gemini-magician', 'idle-blink').resolvedPose, 'idle-blink');
  fs.unlinkSync(avatar);
  assert.equal(reader.getAsset('gemini-magician', 'avatar').buffer, result.buffer);
  for (const [skin, pose] of [['..\\gemini', 'idle'], ['gemini', '../avatar'], ['gemini', '..\\avatar'],
    ['gemini', 'idle.webp'], ['gemini', ''], ['other', 'idle']]) {
    assert.throws(() => reader.getAsset(skin, pose), InvalidInput);
  }
  assert.equal(createStateReader({ ...options, assetsDir: path.join(options.assetsDir, 'missing') }).getAsset('gemini', 'idle'), null);
});

test('multi-task sprites prefer the same side and fall back through thinking before idle', (t) => {
  const { options, reader } = fixture(t);
  const asset = (skin, pose) => write(path.join(options.assetsDir, skin, `${pose}.webp`), pose);
  asset('gemini', 'swamped_left');
  asset('gemini', 'busy_right');
  asset('gemini', 'idle');
  asset('gemini-magician', 'busy_left');
  asset('gemini-magician', 'thinking');
  assert.equal(reader.getAsset('gemini', 'swamped_left').resolvedPose, 'swamped_left');
  assert.equal(reader.getAsset('gemini', 'swamped_right').resolvedPose, 'busy_right');
  assert.equal(reader.getAsset('gemini-magician', 'swamped_left').resolvedPose, 'busy_left');
  assert.deepEqual(reader.getAsset('gemini-magician', 'swamped_right'), {
    resolvedSkin: 'gemini-magician', resolvedPose: 'thinking', buffer: Buffer.from('thinking'),
  });
  assert.equal(reader.getAsset('gemini', 'busy_left').resolvedPose, 'idle');
  asset('gemini', 'thinking');
  assert.equal(reader.getAsset('gemini', 'busy_left').resolvedPose, 'thinking');
});

test('CrossPet picks the newest matching record across hook files before considering other sessions', (t) => {
  const { options, reader } = fixture(t);
  const stateFile = (name, state) => write(path.join(options.stateDir, name), JSON.stringify(state));
  stateFile('gemini-sessions.json', {
    sessions: {
      [cascadeId]: { pose: 'reading', ts: now - 181_000 },
      unrelatedKey: { state: { session: otherId, pose: 'happy', timestamp: (now - 12_001) / 1000 } },
    },
  });
  stateFile('gemini@antigravity-state.json', { session: cascadeId, pose: 'thinking', event: 'PreInvocation', ts: now - 80_000 });
  stateFile('gemini-state.json', { session: 'third', pose: 'searching', ts: now - 20_000 });
  assert.deepEqual(singleState(reader, cascadeId.toUpperCase()), {
    ...idle, settings: defaults, pose: 'thinking', event: 'PreInvocation', ts: now - 80_000,
  });
  assert.deepEqual(singleState(reader, otherId), { ...idle, settings: defaults, ts: now - 12_001 });
  assert.equal(reader.getState().pose, 'idle', 'the newest record has expired; do not revive older poses');
  assert.equal(reader.getState('unknown').ts, now - 12_001);
  stateFile('gemini-sessions.json', { [cascadeId]: { pose: 'reading', ts: now - 181_000 } });
  assert.equal(reader.getState('unknown').pose, 'searching', 'unknown IDs fall back to the newest record even after 15s');

  stateFile('gemini-state.json', { session: cascadeId, pose: 'writing', ts: now - 80_000 });
  stateFile('gemini-sessions.json', { [cascadeId]: { pose: 'reading', ts: now - 80_000 } });
  assert.equal(reader.getState().pose, 'thinking');
  write(path.join(options.stateDir, 'gemini@antigravity-state.json'), '{');
  assert.equal(reader.getState(cascadeId).pose, 'writing', 'corrupt Antigravity files leave the next source usable');
  stateFile('gemini-sessions.json', { [cascadeId]: { pose: 'reading', ts: now - 79_999 } });
  assert.equal(reader.getState(cascadeId).pose, 'reading');

  stateFile('gemini@antigravity-state.json', { session: cascadeId, pose: 'thinking', event: 'PreInvocation', ts: now - 200_000 });
  stateFile('gemini-state.json', { pose: 'writing', state: { cascadeId }, ts: now - 195_000 });
  stateFile('gemini-sessions.json', { [cascadeId]: { pose: 'running', ts: now - 190_000 } });
  assert.deepEqual(singleState(reader, cascadeId), { ...idle, settings: defaults, ts: now - 190_000 },
    'the newest matching pose expires instead of reviving older, longer-lived thinking');
});

test('CrossPet recognizes all hook poses and applies the full work, CLI wait and reaction windows', (t) => {
  const { options, reader } = fixture(t);
  const file = path.join(options.stateDir, 'gemini@antigravity-state.json');
  for (const [pose, event, maxAge] of [
    ...['listening', 'compact', 'sleeping', 'tired', 'writing', 'thinking'].map((pose) => [pose, null, 180_000]),
    ...['happy', 'proud', 'oops', 'surprised'].map((pose) => [pose, null, 12_000]),
    ['thinking', 'PreInvocation', 600_000], ['thinking', 'BeforeModel', 600_000], ['asking', null, 600_000],
  ]) {
    for (const elapsed of [maxAge, maxAge + 1]) {
      const ts = now - elapsed;
      write(file, JSON.stringify({ cascade_id: cascadeId, state: { pose, eventType: event, updatedAt: new Date(ts).toISOString() } }));
      const actual = singleState(reader, cascadeId);
      assert.deepEqual(actual, {
        ...idle, settings: defaults, ts, ...(elapsed === maxAge ? { pose, event } : {}),
      }, `${pose} ${event ?? ''} at ${elapsed}ms`);
    }
  }
});

test('multi-session state merges current Antigravity and CLI records with discovered session files', (t) => {
  const { options } = fixture(t);
  let time = now;
  const reader = createStateReader({ ...options, now: () => time });
  const stateFile = (name, state) => write(path.join(options.stateDir, name), JSON.stringify(state));
  const record = (pose, ts = now, extra = {}) => ({ pose, ts, ...extra });
  const multi = () => reader.getState(cascadeId).multi;
  assert.deepEqual(multi(), noMulti);
  stateFile('gemini-sessions.json', { sessions: { [cascadeId]: record('reading', now - 201_000), worker: record('writing') } });
  stateFile('gemini@antigravity-state.json', record('thinking', now - 200_000, { cascadeId, event: 'PreInvocation' }));
  stateFile('gemini-state.json', record('idle', now - 200_001, { session: cascadeId }));
  stateFile('.temp-sessions.json', { hidden: record('asking') });
  write(path.join(options.stateDir, 'claude-sessions.json'), '{');
  assert.deepEqual(multi(), {
    active: true, busyCount: 2, level: 'busy', asking: false,
    sessions: [
      { id: cascadeId, pose: 'thinking', ts: now - 200_000, kind: 'work' },
      { id: 'worker', pose: 'writing', ts: now, kind: 'work' },
    ],
  });

  stateFile('deepseek-sessions.json', { sessions: [record('running', now, { session: 'deepseek' })] });
  assert.equal(multi().busyCount, 3);
  assert.equal(multi().level, 'swamped');
  stateFile('gpt-sessions.json', { gpt: record('asking', now - 599_999) });
  assert.deepEqual(multi().sessions.map(({ id, kind }) => [id, kind]), [
    [cascadeId, 'work'], ['deepseek', 'work'], ['gpt', 'ask'], ['worker', 'work'],
  ]);
  assert.equal(multi().busyCount, 4);
  assert.equal(multi().level, 'asking');
  assert.equal(multi().asking, true);
  assert.equal(reader.getState('gpt').pose, 'writing', 'extra sources do not replace the legacy single-task pose');
  time++;
  assert.equal(multi().level, 'swamped', 'asking expires at exactly 600 seconds');
  assert.equal(multi().asking, false);

  stateFile('gemini@antigravity-state.json', record('oops', time, { session: cascadeId, event: 'Stop' }));
  stateFile('deepseek-sessions.json', { deepseek: record('happy', time) });
  stateFile('gemini-state.json', record('proud', time, { cascadeId: 'cli' }));
  assert.deepEqual(multi(), {
    active: false, busyCount: 1, level: 'none', asking: false,
    sessions: [
      { id: cascadeId, pose: 'oops', ts: time, kind: 'error' },
      { id: 'cli', pose: 'proud', ts: time, kind: 'done' },
      { id: 'deepseek', pose: 'happy', ts: time, kind: 'done' },
      { id: 'worker', pose: 'writing', ts: now, kind: 'work' },
    ],
  });
  time += 3999;
  assert.equal(multi().sessions.length, 4);
  time++;
  assert.deepEqual(multi().sessions.map(({ id }) => id), ['worker']);
  assert.equal(reader.getState(cascadeId).pose, 'oops', 'the legacy reaction window remains longer');
});

test('multi-session summary classifies before truncating and keeps an order independent of changing timestamps', (t) => {
  const { options, reader } = fixture(t);
  const tasks = {
    z: { pose: 'asking', ts: now },
    ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [
      `task-${i}`, { pose: i === 0 ? 'oops' : 'reading', ts: now - 179_999 },
    ])),
    expired: { pose: 'running', ts: now - 180_000 },
    stopped: { pose: 'oops', event: 'Stop', ts: now - 4000 },
    sleeping: { pose: 'sleeping', ts: now },
    tired: { pose: 'tired', ts: now },
  };
  const filename = path.join(options.stateDir, 'claude-sessions.json');
  write(filename, JSON.stringify(tasks));
  const { sessions, ...summary } = reader.getState().multi;
  assert.deepEqual(summary, { active: true, busyCount: 10, level: 'asking', asking: true });
  assert.deepEqual(sessions.map(({ id, kind }) => [id, kind]),
    Array.from({ length: 8 }, (_, i) => [`task-${i}`, 'work']));
  tasks['task-0'].ts = now;
  tasks['task-8'].ts = now;
  write(filename, JSON.stringify(tasks));
  assert.deepEqual(reader.getState().multi.sessions.map(({ id }) => id), sessions.map(({ id }) => id));
});

test('SQLite compactions count completed steps, detect count increases and reset after a new response', (t) => {
  const { options, reader } = fixture(t);
  fs.mkdirSync(options.conversationsDir);
  const db = new DatabaseSync(path.join(options.conversationsDir, `${cascadeId}.db`));
  try {
    db.exec(`CREATE TABLE steps(idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER);
      INSERT INTO steps VALUES (1,23,3), (2,23,1), (4,15,3);`);
    assert.deepEqual(reader.getState(cascadeId.toUpperCase()), { ...idle, settings: defaults, compactionCount: 1, multi: noMulti });
    db.exec('INSERT INTO steps VALUES (3,23,3);');
    assert.equal(reader.getState(cascadeId).justCompacted, true);
    assert.equal(reader.getState(cascadeId).justCompacted, false);
    db.exec('INSERT INTO steps VALUES (5,23,3);');
    assert.deepEqual(reader.getState(cascadeId), { ...idle, settings: defaults, compactionCount: 3, justCompacted: true, multi: noMulti });
    db.exec('INSERT INTO steps VALUES (6,15,3);');
    assert.deepEqual(reader.getState(cascadeId), { ...idle, settings: defaults, compactionCount: 3, multi: noMulti });
    assert.deepEqual(reader.getState(`../${cascadeId}`), { ...idle, settings: defaults, multi: noMulti });
  } finally {
    db.close();
  }
});

test('loopback HTTP routes, CORS, asset formats and browser write authorization', async (t) => {
  const { options, reader } = fixture(t);
  const image = Buffer.from('RIFFfakeWEBP');
  write(path.join(options.assetsDir, 'gemini', 'idle.webp'), image);
  const api = await startHttpServer(reader);
  t.after(api.close);
  const request = (route, options) => fetch(`${api.base}/api/${route}`, options);
  const health = await request('health');
  assert.deepEqual(await health.json(), { ok: true });
  assert.equal(health.headers.get('access-control-allow-origin'), '*');
  assert.equal((await request('settings', { method: 'OPTIONS' })).status, 204);
  assert.deepEqual(await (await request('settings')).json(), defaults);
  assert.equal((await request('settings', { method: 'POST', body: '{"enabled":"false"}' })).status, 400);
  assert.equal((await request('settings', { method: 'POST', body: '{"roam":"false"}' })).status, 400);
  assert.equal((await request('settings', { method: 'POST', body: '{"size":1e400}' })).status, 400);
  for (const body of ['{"size":221}', '{"idleInterval":14}', '{"idleInterval":181}', '{"idleInterval":42.5}']) {
    assert.equal((await request('settings', { method: 'POST', body })).status, 400);
  }
  assert.equal((await request('settings', { method: 'POST', body: '{' })).status, 400);
  const browser = {
    method: 'POST',
    headers: { Origin: 'https://example.test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: false, skin: 'gemini-magician', size: 220, roam: false, idleInterval: 180 }),
  };
  assert.equal((await request('settings', browser)).status, 403);
  browser.headers['X-Hoshimi-Pet-Token'] = api.settingsToken;
  const updated = await request('settings', browser);
  assert.equal(updated.status, 200);
  const settings = { ...defaults, enabled: false, skin: 'gemini-magician', size: 220, roam: false, idleInterval: 180 };
  assert.deepEqual(await updated.json(), settings);
  assert.deepEqual(await (await request('settings')).json(), settings);
  assert.deepEqual(await (await request(`state?cascadeId=${cascadeId}`)).json(), { ...idle, settings, multi: noMulti });
  const asset = await request('asset?skin=gemini-magician&pose=compact');
  assert.equal(asset.headers.get('cache-control'), 'public, max-age=3600');
  assert.deepEqual(await asset.json(), {
    dataUrl: `data:image/webp;base64,${image.toString('base64')}`, resolvedSkin: 'gemini', resolvedPose: 'idle',
  });
  const raw = await request('asset?skin=gemini&pose=idle&format=raw');
  assert.equal(raw.headers.get('content-type'), 'image/webp');
  assert.deepEqual(Buffer.from(await raw.arrayBuffer()), image);
  assert.equal((await request('asset?skin=gemini&pose=..%2Fsecrets')).status, 400);
  assert.equal((await request('asset?skin=gemini&pose=idle&format=svg')).status, 400);
});

test('MCP stdio emits only JSON-RPC and the server exits on stdin EOF', async (t) => {
  const { options } = fixture(t);
  const server = fileURLToPath(new URL('../src/server.mjs', import.meta.url));
  const child = spawn(process.execPath, [server], {
    env: { ...process.env, HOSHIMI_PET_NO_CDP: '1', HOSHIMI_PET_SETTINGS_FILE: options.settingsFile },
    stdio: ['pipe', 'pipe', 'pipe'], timeout: 7000, windowsHide: true,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  const finished = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal }));
    child.stdin.once('error', reject);
  });
  const call = (method, id, params) => JSON.stringify({ jsonrpc: '2.0', method, id, params });
  child.stdin.end([
    call('initialize', 1, { protocolVersion: '2025-03-26' }),
    call('notifications/initialized'), call('ping', 2), call('tools/list', 3),
    call('tools/call', 4, { name: 'hoshimi_pet_config', arguments: { enabled: false, size: 64, roam: false, idleInterval: 15 } }),
    call('tools/call', 5, { name: 'hoshimi_pet_config', arguments: { size: 221 } }),
    call('tools/call', 6, { name: 'hoshimi_pet_config' }),
    call('tools/call', 7, { name: 'hoshimi_pet_config', arguments: { roam: 'false' } }),
    call('tools/call', 8, { name: 'hoshimi_pet_config', arguments: { idleInterval: 181 } }),
    '{bad json',
    '',
  ].join('\r\n'));
  assert.deepEqual(await finished, { code: 0, signal: null }, stderr);
  const replies = stdout.trim().split('\n').map(JSON.parse);
  assert.deepEqual(replies.map(({ id }) => id), [1, 2, 3, 4, 5, 6, 7, 8, null]);
  assert.equal(replies[0].result.protocolVersion, '2025-03-26');
  assert.deepEqual(replies[1].result, {});
  const [tool] = replies[2].result.tools;
  assert.equal(tool.name, 'hoshimi_pet_config');
  assert.deepEqual(tool.inputSchema.properties.size, { type: 'integer', minimum: 64, maximum: 220 });
  assert.deepEqual(tool.inputSchema.properties.roam, { type: 'boolean' });
  assert.deepEqual(tool.inputSchema.properties.idleInterval, { type: 'integer', minimum: 15, maximum: 180 });
  const settings = { ...defaults, enabled: false, size: 64, roam: false, idleInterval: 15 };
  assert.deepEqual(JSON.parse(replies[3].result.content[0].text).settings, settings);
  assert.equal(replies[4].result.isError, true);
  assert.deepEqual(JSON.parse(replies[5].result.content[0].text).settings, settings);
  assert.deepEqual(createStateReader(options).getSettings(), settings);
  assert.equal(replies[6].result.isError, true);
  assert.equal(replies[7].result.isError, true);
  assert.equal(replies[8].error.code, -32700);
});

test('CDP discovers allowed pages, isolates optional effects and versions their source', { timeout: 6000 }, async (t) => {
  const { root, options: { assetsDir } } = fixture(t);
  const appData = path.join(root, 'AppData');
  const devtools = http.createServer((request, response) => {
    assert.equal(request.url, '/json/list');
    const socket = `ws://127.0.0.1:${devtools.address().port}/devtools/page`;
    response.end(JSON.stringify([
      { type: 'page', url: 'file:///workbench.html', webSocketDebuggerUrl: `${socket}/good` },
      { type: 'page', url: 'chrome://settings/', webSocketDebuggerUrl: `${socket}/chrome` },
      { type: 'service_worker', url: 'file:///worker.js', webSocketDebuggerUrl: `${socket}/worker` },
      { type: 'page', url: 'https://example.test/', webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/bad' },
    ]));
  });
  await new Promise((resolve, reject) => {
    devtools.once('error', reject);
    devtools.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => {
    devtools.close(resolve);
    devtools.closeAllConnections();
  }));
  write(path.join(appData, 'Antigravity - Insiders', 'DevToolsActivePort'), `${devtools.address().port}\r\n`);

  const calls = [];
  const errors = [];
  let installed;
  const original = globalThis.WebSocket;
  globalThis.WebSocket = class extends EventTarget {
    constructor(url) {
      super();
      this.url = url;
      queueMicrotask(() => this.dispatchEvent(new Event('open')));
    }
    send(data) {
      calls.push({ url: this.url, ...JSON.parse(data) });
      this.dispatchEvent(new MessageEvent('message', { data: '{"id":1,"result":{"result":{"type":"undefined"}}}' }));
      installed.resolve();
    }
    close() {}
  };
  async function capture(overrides) {
    installed = Promise.withResolvers();
    const start = calls.length;
    const stop = startInjector({
      apiBase: 'http://127.0.0.1:12345', settingsToken: 'fixture', appData, assetsDir,
      onError: (error) => errors.push(error), ...overrides,
    });
    let deadline;
    try {
      await Promise.race([installed.promise, new Promise((_, reject) => {
        deadline = setTimeout(() => reject(new Error('No CDP evaluation sent')), 3000);
      })]);
    } finally {
      clearTimeout(deadline);
      await stop();
    }
    const evaluations = calls.slice(start);
    assert.equal(evaluations.length, 2);
    return evaluations.map(({ params }) => new Script(params.expression));
  }
  const effectsVar = 'HOSHIMI_PET_EFFECTS_FILE';
  const originalEffectsFile = process.env[effectsVar];
  const defaultEffectsFile = path.join(root, 'web', 'effects.js');
  const overriddenEffectsFile = path.join(root, 'alt-effects.js');
  const initialSource = `window.CrossFx = { cardProp: () => '<g />' };`;
  let missing, present, same, changed, failed;
  try {
    delete process.env[effectsVar];
    missing = await capture();
    assert.match(calls[0].params.expression, /const __hoshimi_pet_cross_fx__ = null;/);
    write(defaultEffectsFile, initialSource);
    present = await capture();
    write(overriddenEffectsFile, initialSource);
    process.env[effectsVar] = overriddenEffectsFile;
    same = await capture();
    write(overriddenEffectsFile, `${initialSource}\n// Changed content`);
    changed = await capture();
    write(defaultEffectsFile, 'throw new Error("CrossPet initialization failed");');
    failed = await capture({ effectsFile: defaultEffectsFile });
  } finally {
    if (originalEffectsFile === undefined) delete process.env[effectsVar];
    else process.env[effectsVar] = originalEffectsFile;
    globalThis.WebSocket = original;
  }
  assert.deepEqual(errors, []);
  for (const call of calls) {
    assert.equal(call.method, 'Runtime.evaluate');
    assert.match(call.url, /\/good$/);
  }
  let style;
  const timers = new Set();
  const schedule = () => {
    const handle = {};
    timers.add(handle);
    return handle;
  };
  const hostFx = { cardProp() { throw new Error('Host CrossFx must not be used'); } };
  const window = Object.assign(new EventTarget(), { matchMedia: () => new EventTarget(), CrossFx: hostFx });
  const document = Object.assign(new EventTarget(), {
    body: new TestElement('body'),
    head: { append: (node) => { style = node; } },
    createElement: (tag) => tag === 'style' ? { sheet: {}, remove: () => { style = undefined; } } : new TestElement(tag),
    getElementById: (id) => style?.id === id ? style : null,
    querySelectorAll: () => [],
  });
  const context = createContext({
    window, document, AbortController, AbortSignal, performance,
    MutationObserver: class { observe() {} disconnect() {} },
    location: { pathname: '/', hash: '' },
    fetch: async () => ({ ok: true, json: async () => defaults }),
    requestAnimationFrame: schedule, setInterval: schedule,
    cancelAnimationFrame: (handle) => timers.delete(handle), clearInterval: (handle) => timers.delete(handle),
    clearTimeout: (handle) => timers.delete(handle),
  });
  const [install, teardown] = present;
  missing[0].runInContext(context);
  assert.equal(document.body.querySelector('.hoshimi-pet-multi-props'), null);
  const missingVersion = window.__hoshimi_pet_installation__.version;
  install.runInContext(context);
  assert.equal(window.CrossFx, hostFx);
  assert.equal(window.__hoshimi_pet_cross_fx__, undefined);
  assert.ok(document.body.querySelector('.hoshimi-pet-multi-props'));
  const version = window.__hoshimi_pet_installation__.version;
  assert.match(version, /^[a-f0-9]{64}$/);
  assert.notEqual(version, missingVersion);
  const first = window.__hoshimi_pet_teardown__;
  assert.equal(typeof first, 'function');
  assert.equal(style.id, 'hoshimi-pet-style');
  assert.equal(timers.size, 3);
  install.runInContext(context);
  assert.equal(window.__hoshimi_pet_teardown__, first);
  same[0].runInContext(context);
  assert.equal(window.__hoshimi_pet_teardown__, first, 'identical effects at another path keep the same version');
  assert.equal(timers.size, 3);
  changed[0].runInContext(context);
  assert.notEqual(window.__hoshimi_pet_installation__.version, version, 'effects-only edits reinstall the widget');
  assert.notEqual(window.__hoshimi_pet_teardown__, first);
  assert.ok(document.body.querySelector('.hoshimi-pet-multi-props'));
  assert.equal(timers.size, 3);
  failed[0].runInContext(context);
  assert.equal(document.body.querySelector('.hoshimi-pet-multi-props'), null);
  assert.equal(window.CrossFx, hostFx);
  teardown.runInContext(context);
  assert.equal(style, undefined);
  assert.equal(window.__hoshimi_pet_teardown__, undefined);
  assert.equal(window.__HOSHIMI_PET_API_BASE__, undefined);
  assert.equal(timers.size, 0);
});

class TestElement {
  nodeType = 1;
  children = [];
  attributes = new Map();
  parentElement = null;
  className = '';
  hidden = false;
  text = '';
  style = {
    setProperty(name, value) { this[name] = String(value); },
    getPropertyValue(name) { return this[name] ?? ''; },
  };
  classList = {
    add: (name) => this.classList.toggle(name, true),
    toggle: (name, force) => {
      const names = new Set(this.className.split(/\s+/).filter(Boolean));
      if (force) names.add(name);
      else names.delete(name);
      this.className = [...names].join(' ');
    },
  };

  constructor(tag, text = '') {
    this.tag = tag;
    this.text = text;
  }

  get textContent() { return this.text + this.children.map(({ textContent }) => textContent).join(''); }
  set textContent(text) { this.replaceChildren(); this.text = text; }
  get childElementCount() { return this.children.length; }
  get lastElementChild() { return this.children.at(-1); }
  get isConnected() { return Boolean(this.closest('document')); }
  get valueAsNumber() { return Number(this.value); }
  get src() { return this.getAttribute('src'); }
  set src(value) { this.setAttribute('src', value); }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'value') this.value = String(value);
    if (name === 'class') this.className = String(value);
  }
  getAttributeNames() { return [...this.attributes.keys()]; }
  removeAttribute(name) { this.attributes.delete(name); }
  getAttribute(name) {
    if (name === 'hidden') return this.hidden ? '' : null;
    if (name === 'type' || name === 'id' || name === 'class') {
      return this[name === 'class' ? 'className' : name] || this.attributes.get(name) || null;
    }
    return this.attributes.get(name) ?? null;
  }

  append(...nodes) {
    for (const node of nodes) {
      node.remove();
      node.parentElement = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes) {
    for (const node of this.children) node.parentElement = null;
    this.children = [];
    this.text = '';
    this.append(...nodes);
  }

  remove() {
    if (!this.parentElement) return;
    const siblings = this.parentElement.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentElement = null;
  }

  contains(node) { return node === this || (node?.parentElement ? this.contains(node.parentElement) : false); }

  matches(selectors) {
    if (this.nodeType !== 1) return false;
    return selectors.split(',').some((selector) => {
      if (selector === '*') return true;
      const [, tag, className, attribute, operator, value, insensitive] =
        selector.trim().match(/^([\w-]+)?(?:\.([\w-]+))?(?:\[([\w-]+)(?:(\*?=)"([^"]*)"( i)?)?\])?$/);
      if (tag && tag !== this.tag) return false;
      if (className && !this.className.split(/\s+/).includes(className)) return false;
      if (!attribute) return true;
      const text = this.getAttribute(attribute);
      if (text === null) return false;
      const actual = insensitive ? text.toLowerCase() : text;
      const expected = insensitive ? value.toLowerCase() : value;
      if (operator === '*=') return actual.includes(expected);
      return !operator || actual === expected;
    });
  }

  closest(selectors) {
    for (let node = this; node; node = node.parentElement) if (node.matches(selectors)) return node;
    return null;
  }

  querySelectorAll(selectors) {
    return this.children.flatMap((node) => [
      ...(node.matches(selectors) ? [node] : []), ...node.querySelectorAll(selectors),
    ]);
  }

  querySelector(selectors) { return this.querySelectorAll(selectors)[0] ?? null; }

  setPointerCapture(id) { this.capturedPointer = id; }
  hasPointerCapture(id) { return this.capturedPointer === id; }
  releasePointerCapture() { this.capturedPointer = undefined; }

  getBoundingClientRect() {
    if (this.className.includes('hoshimi-pet-actor')) {
      return { left: parseFloat(this.style['--hoshimi-pet-x']), top: parseFloat(this.style['--hoshimi-pet-y']) };
    }
    if (this.className === 'hoshimi-pet-menu' || this.className === 'hoshimi-pet-bubble') {
      return { width: 158, height: Math.min(this.className.endsWith('menu') ? 210 : 28, parseFloat(this.style.maxHeight)) };
    }
    return this.rect ?? { left: 100, right: 540, top: 392, bottom: 448, width: 440, height: 56 };
  }
  getClientRects() {
    for (let node = this; node; node = node.parentElement) {
      if (node.hidden || node.style.display === 'none') return [];
    }
    return [this.getBoundingClientRect()];
  }
}

const widgetSource = fs.readFileSync(new URL('../src/widget/pet-widget.js', import.meta.url), 'utf8');

function widgetFixture(t, {
  roam = true, reducedMotion = true, random = 0, idleInterval = 45, skin = 'gemini',
  allowBlob = false, dpr = 2, bitmap = { width: 650, height: 640, close() {} },
  crossFx, getBBox,
} = {}) {
  const make = (tag, text) => {
    const node = new TestElement(tag, text);
    node.focus = () => { document.activeElement = node; };
    return node;
  };
  const storage = new Map();
  const motion = Object.assign(new EventTarget(), { matches: reducedMotion });
  const window = Object.assign(new EventTarget(), {
    __HOSHIMI_PET_API_BASE__: 'http://127.0.0.1:12345',
    matchMedia: () => motion,
    devicePixelRatio: dpr,
    innerHeight: 700,
    sessionStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) },
  });
  const document = make('document');
  const events = new EventTarget();
  document.addEventListener = events.addEventListener.bind(events);
  document.documentElement = { clientWidth: 900, clientHeight: 700 };
  document.body = make('body');
  document.append(document.body);
  document.createTextNode = (text) => make('text', text);
  document.getElementById = (id) => document.querySelector(`[id="${id}"]`);
  document.elementsFromPoint = (x, y) => document.querySelectorAll('[id="antigravity.agentSidePanelInputBox"]').filter((node) =>
    node.getClientRects().some(({ left, right, top, bottom }) => x >= left && x < right && y >= top && y < bottom));
  const drawings = [];
  const readbacks = [];
  const uploads = [];
  document.createElement = (tag) => {
    const node = make(tag);
    if (tag === 'canvas') {
      let source;
      const ctx = {
        imageSmoothingEnabled: false, imageSmoothingQuality: 'low',
        drawImage: (...args) => { source = args[0]; drawings.push(args); },
      };
      if (bitmap.data) Object.assign(ctx, {
        getImageData: (x, y, width, height) => {
          readbacks.push([x, y, width, height]);
          return { width, height, data: source.data };
        },
        createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
        putImageData: (...args) => uploads.push(args),
      });
      node.getContext = () => ctx;
    }
    return node;
  };

  const decodes = [];
  const createdUrls = [];
  const revokedUrls = [];
  const bitmapRequests = [];
  const WidgetURL = class extends URL {
    static createObjectURL(blob) {
      const url = `blob:https://example.test/${createdUrls.length}`;
      createdUrls.push({ url, blob });
      return url;
    }
    static revokeObjectURL(url) { revokedUrls.push(url); }
  };
  const frames = new Set();
  const intervals = new Map();
  const timeouts = new Map();
  const deferredSettings = new Map();
  const warnings = [];
  let observe;
  let state = idle;
  let stored = { ...defaults, roam, idleInterval, skin };
  let time = 0;
  const posts = [];
  const requestedPoses = [];
  const requestedCascades = [];
  document.importNode = (node) => node;
  const context = createContext({
    window, document, AbortController, AbortSignal, URL: WidgetURL, URLSearchParams, Blob, atob,
    __hoshimi_pet_cross_fx__: crossFx,
    DOMParser: class {
      parseFromString(markup, mime) {
        assert.equal(mime, 'image/svg+xml');
        const root = make('document');
        const stack = [root];
        for (const [, close, tag, attributes, text] of markup.matchAll(/<(\/?)([\w:]+)([^<>]*)>|([^<>]+)/g)) {
          const parent = stack.at(-1);
          if (text) {
            parent.append(Object.assign(make('text', text), { nodeType: 3 }));
            continue;
          }
          if (close) { assert.equal(stack.pop().tag, tag); continue; }
          const node = make(tag);
          node.localName = tag;
          for (const [, name, value] of attributes.matchAll(/([\w:-]+)="([^"]*)"/g)) node.setAttribute(name, value);
          node.namespaceURI = node.getAttribute('xmlns') ?? parent.namespaceURI;
          if (tag === 'svg' && getBBox) node.getBBox = () => getBBox(node);
          parent.append(node);
          if (!attributes.endsWith('/')) stack.push(node);
        }
        return { documentElement: root.lastElementChild };
      }
    },
    console: { warn: (...args) => warnings.push(args) },
    performance: { now: () => time },
    Math: Object.assign(Object.create(Math), { random: () => random }),
    location: new URL('https://example.test/workbench'),
    Element: TestElement, Node: { ELEMENT_NODE: 1 },
    MutationObserver: class {
      constructor(callback) { observe = callback; }
      observe() {}
      disconnect() {}
    },
    getComputedStyle: (node) => ({
      display: 'block', flexDirection: 'row', visibility: 'visible',
      gridTemplateColumns: 'none', gridAutoFlow: 'row', ...node.style,
    }),
    Image: class {
      naturalWidth = 650;
      naturalHeight = 640;
      async decode() {
        decodes.push(this.src);
        if (this.src.endsWith('QQ==') || (!allowBlob && this.src.startsWith('blob:'))) {
          throw new Error('Blocked image URL');
        }
      }
    },
    createImageBitmap: async (blob) => { bitmapRequests.push(blob); return bitmap; },
    fetch: async (url, options) => {
      const { pathname, searchParams } = new URL(url);
      if (pathname === '/api/asset') {
        const pose = searchParams.get('pose');
        requestedPoses.push(pose);
        const data = {
          delegating: 'QQ==', 'idle-3': 'Qw==', 'idle-2': 'RA==', 'idle-blink': 'RQ==',
          busy_left: 'Rg==', busy_right: 'Rw==', swamped_left: 'SA==', swamped_right: 'SQ==',
        };
        return { ok: true, json: async () => ({
          dataUrl: `data:image/webp;base64,${data[pose] ?? 'Qg=='}`,
          resolvedPose: pose === 'asking' ? 'idle' : pose,
        }) };
      }
      const method = options.method ?? 'GET';
      const patch = method === 'POST' ? JSON.parse(options.body) : null;
      const snapshot = pathname === '/api/state' ? { ...state, settings: stored } : stored;
      if (pathname === '/api/state') requestedCascades.push(searchParams.get('cascadeId'));
      if (patch) posts.push(patch);
      const deferred = deferredSettings.get(method);
      if (deferred) {
        deferredSettings.delete(method);
        const error = await deferred;
        if (error) return { ok: false, status: 400, json: async () => ({ error }) };
      }
      if (patch) stored = { ...stored, ...patch };
      return { ok: true, json: async () => patch ? stored : snapshot };
    },
    requestAnimationFrame: (callback) => { frames.add(callback); return callback; },
    cancelAnimationFrame: (callback) => frames.delete(callback),
    setTimeout: (callback, delay) => { timeouts.set(callback, { delay, due: time + delay }); return callback; },
    clearTimeout: (callback) => timeouts.delete(callback),
    setInterval: (callback, delay) => { intervals.set(delay, callback); return delay; },
    clearInterval: (delay) => intervals.delete(delay),
  });
  t.after(() => window.__hoshimi_pet_teardown__?.());
  const paint = () => intervals.get(140)();
  return {
    make, document, posts, drawings, requestedPoses, requestedCascades, warnings,
    decodes, createdUrls, revokedUrls, bitmapRequests, readbacks, uploads,
    setStored: (patch) => { stored = { ...stored, ...patch }; },
    deferSettings: (method) => {
      assert.ok(!deferredSettings.has(method));
      const { promise, resolve } = Promise.withResolvers();
      deferredSettings.set(method, promise);
      return resolve;
    },
    placement: () => JSON.parse(storage.get('hoshimi-pet-placement') ?? 'null'),
    start: () => {
      window.__HOSHIMI_PET_API_BASE__ = 'http://127.0.0.1:12345';
      new Script(widgetSource, { filename: 'pet-widget.js' }).runInContext(context);
    },
    stop: () => window.__hoshimi_pet_teardown__?.(),
    flush: async () => {
      const ran = new Set();
      do {
        await new Promise(setImmediate);
        const ready = [...frames].filter((callback) => !ran.has(callback));
        if (!ready.length) break;
        for (const callback of ready) {
          frames.delete(callback);
          ran.add(callback);
          callback(time);
        }
      } while (true);
    },
    rescan: (node) => {
      observe([{ target: node, type: 'attributes' }]);
      const scan = [...timeouts].find(([, timer]) => timer.delay === 90)?.[0];
      assert.ok(scan, 'native DOM change schedules a scan');
      timeouts.delete(scan);
      scan();
    },
    fire: (type, target, props = {}) => {
      const event = new Event(type);
      Object.defineProperty(event, 'target', { value: target });
      Object.assign(event, props);
      events.dispatchEvent(event);
    },
    key: (props) => window.dispatchEvent(Object.assign(new Event('keydown'), props)),
    resize: (width, height, nextDpr = window.devicePixelRatio) => {
      document.documentElement.clientWidth = width;
      document.documentElement.clientHeight = height;
      window.innerHeight = height;
      window.devicePixelRatio = nextDpr;
      window.dispatchEvent(new Event('resize'));
    },
    advance: (ms) => {
      time += ms;
      for (const [callback, { due }] of [...timeouts]) {
        if (due <= time && timeouts.delete(callback)) callback();
      }
      paint();
    },
    reduceMotion: () => {
      motion.matches = true;
      motion.dispatchEvent(new Event('change'));
    },
    pollPose: (pose) => { state = { ...idle, pose }; intervals.get(900)(); },
    pollState: (next) => { state = { ...idle, ...next }; intervals.get(900)(); },
    paint,
  };
}

function settingsDialog({ make, document }) {
  const dialog = make('div');
  dialog.setAttribute('role', 'dialog');
  dialog.style.display = 'flex';
  const sidebar = make('aside');
  const search = make('input');
  search.setAttribute('placeholder', '搜索设置');
  sidebar.append(search, ...['常规', '外观', '语音'].map((text) => make('button', text)));
  const host = make('main');
  host.style.display = 'flex';
  host.style.flexDirection = 'column';
  host.style.overflowY = 'auto';
  const rows = [['预设', make('button', '默认')], ['高对比度', make('button')]].map(([caption, control]) => {
    const row = make('div');
    row.style.display = 'flex';
    row.append(make('span', caption), control);
    return row;
  });
  rows[1].lastElementChild.setAttribute('role', 'switch');
  host.append(...rows);
  dialog.append(sidebar, host);
  document.body.append(dialog);
  return { dialog, sidebar, host, rows };
}

test('widget appends the card to the right-hand appearance list and removes it on tab switch', (t) => {
  const widget = widgetFixture(t);
  const { dialog, sidebar, host, rows } = settingsDialog(widget);
  const sidebarItems = [...sidebar.children];
  const rowChildren = rows.map((row) => [...row.children]);
  widget.start();
  const card = widget.document.querySelector('.hoshimi-pet-settings-card');
  assert.ok(card);
  assert.equal(card.parentElement, host);
  assert.deepEqual(dialog.children, [sidebar, host]);
  assert.deepEqual(host.children, [...rows, card]);
  assert.deepEqual(sidebar.children, sidebarItems);
  rows.forEach((row, index) => assert.deepEqual(row.children, rowChildren[index]));
  for (const item of [...rows, ...rowChildren.flat(), ...sidebarItems]) {
    assert.equal(item.isConnected, true);
    assert.ok(item.getClientRects().length);
  }

  const lateRow = widget.make('button', 'Restore appearance defaults');
  host.append(lateRow);
  widget.rescan(host);
  assert.deepEqual(host.children, [...rows, lateRow, card]);
  rows.forEach((row) => { row.hidden = true; });
  lateRow.hidden = true;
  const general = widget.make('section', '常规');
  host.append(general);
  widget.rescan(host);
  assert.equal(widget.document.querySelector('.hoshimi-pet-settings-card'), null);
  assert.equal(host.lastElementChild, general);
  assert.deepEqual(dialog.children, [sidebar, host]);
});

test('widget rejects horizontal, multi-column, sidebar and chat hosts', (t) => {
  const widget = widgetFixture(t);
  const { host, rows } = settingsDialog(widget);
  widget.start();
  const card = () => widget.document.querySelector('.hoshimi-pet-settings-card');
  const check = (apply, reset) => {
    apply();
    widget.rescan(host);
    assert.equal(card(), null);
    reset();
    widget.rescan(host);
    assert.equal(card()?.parentElement, host);
  };
  check(() => { host.style.flexDirection = 'row'; }, () => { host.style.flexDirection = 'column'; });
  check(() => { host.style.display = 'grid'; host.style.gridTemplateColumns = '220px 340px'; },
    () => { host.style.display = 'flex'; });
  const search = widget.make('input');
  search.setAttribute('aria-label', 'Search settings');
  check(() => host.append(search), () => search.remove());
  const general = widget.make('button', 'General');
  const voice = widget.make('button', 'Voice');
  check(() => host.append(general, voice), () => { general.remove(); voice.remove(); });
  const controls = rows.map((row) => row.lastElementChild);
  check(() => controls.forEach((control) => control.remove()),
    () => rows.forEach((row, index) => row.append(controls[index])));
  check(() => host.setAttribute('role', 'log'), () => host.setAttribute('role', 'tabpanel'));
  const composer = widget.make('div');
  composer.id = 'antigravity.agentSidePanelInputBox';
  check(() => host.append(composer), () => composer.remove());
});

test('data: rejection falls back to a native blob: image and teardown revokes its URL', async (t) => {
  const widget = widgetFixture(t, { allowBlob: true });
  addComposer(widget);
  widget.start();
  await widget.flush();
  widget.paint();
  await widget.flush();
  const { pet } = petView(widget);
  const image = pet.querySelector('img');
  assert.equal(image.src, 'data:image/webp;base64,Qw==');
  assert.deepEqual(widget.createdUrls, []);

  widget.pollPose('delegating');
  await widget.flush();
  widget.paint();
  await widget.flush();
  assert.equal(widget.createdUrls.length, 1);
  const [{ url, blob }] = widget.createdUrls;
  assert.deepEqual(widget.decodes.slice(-2), ['data:image/webp;base64,QQ==', url]);
  assert.equal(blob.type, 'image/webp');
  assert.equal(await blob.text(), 'A');
  assert.equal(image.src, url);
  assert.equal(image.hidden, false);
  assert.equal(pet.querySelector('canvas').hidden, true);
  assert.deepEqual(widget.bitmapRequests, []);
  assert.deepEqual(widget.revokedUrls, []);
  widget.stop();
  assert.deepEqual(widget.revokedUrls, [url]);
});

test('slider previews and saves size; blocked image URLs fall back to a 1:1 physical-pixel canvas', async (t) => {
  const widget = widgetFixture(t, { dpr: 1.25 });
  settingsDialog(widget);
  const composer = widget.make('div');
  composer.id = 'antigravity.agentSidePanelInputBox';
  widget.document.body.append(composer);
  widget.start();
  await widget.flush();
  const stage = widget.document.querySelector('.hoshimi-pet-stage');
  const actor = stage.querySelector('.hoshimi-pet-actor');
  const canvas = actor.querySelector('canvas');
  const slider = widget.document.querySelector('.hoshimi-pet-size-input');
  const readout = widget.document.querySelector('.hoshimi-pet-size-value');
  assert.deepEqual([slider.min, slider.max, slider.step, slider.value, readout.textContent], ['64', '220', '4', '140', '140px']);
  assert.equal(stage.style.getPropertyValue('--hoshimi-pet-size'), '140px');

  const body = actor.querySelector('.hoshimi-pet-body');
  assert.equal(body.parentElement, actor);
  assert.equal(canvas.parentElement, body);
  widget.paint();
  await widget.flush();
  assert.equal(stage.style.getPropertyValue('--hoshimi-pet-hit-height'), '140px');
  assert.ok(body.className.includes('hoshimi-pet-m-bob'));
  widget.pollPose('delegating');
  await widget.flush();
  widget.paint();
  await widget.flush();
  assert.equal(stage.style.getPropertyValue('--hoshimi-pet-hit-height'), '140px');
  assert.ok(body.className.includes('hoshimi-pet-m-sway'));
  assert.equal(canvas.hidden, false);
  assert.equal(body.querySelector('img').hidden, true);
  const [{ url, blob }] = widget.createdUrls;
  assert.deepEqual(widget.decodes.slice(-2), ['data:image/webp;base64,QQ==', url]);
  assert.deepEqual(widget.revokedUrls, [url]);
  assert.deepEqual(widget.bitmapRequests, [blob]);
  const assertCanvasSize = (width, height, cssWidth, cssHeight) => {
    assert.deepEqual([canvas.width, canvas.height], [width, height]);
    assert.deepEqual(
      [canvas.style.getPropertyValue('--hoshimi-pet-canvas-width'), canvas.style.getPropertyValue('--hoshimi-pet-canvas-height')],
      [`${cssWidth}px`, `${cssHeight}px`],
    );
    assert.equal(stage.style.getPropertyValue('--hoshimi-pet-hit-width'), `${cssWidth}px`);
    assert.equal(stage.style.getPropertyValue('--hoshimi-pet-hit-height'), `${cssHeight}px`);
  };
  assertCanvasSize(178, 175, 142.4, 140);
  assert.equal(canvas.getContext('2d').imageSmoothingEnabled, true);
  assert.equal(canvas.getContext('2d').imageSmoothingQuality, 'high');
  assert.deepEqual(widget.drawings.at(-1).slice(1), [0, 0, 178, 175]);

  slider.value = '220';
  widget.fire('input', slider);
  assert.equal(readout.textContent, '220px');
  assert.deepEqual(widget.posts, []);
  await widget.flush();
  assert.equal(stage.style.getPropertyValue('--hoshimi-pet-size'), '220px');
  assertCanvasSize(279, 275, 223.2, 220);
  assert.equal(widget.drawings.length, 2);

  widget.resize(900, 700, 4);
  await widget.flush();
  assertCanvasSize(650, 640, 162.5, 160);
  assert.deepEqual(widget.drawings.at(-1).slice(1), [0, 0, 650, 640]);
  widget.resize(900, 700, 5);
  await widget.flush();
  assertCanvasSize(650, 640, 130, 128);
  assert.equal(widget.drawings.length, 3, 'changing DPR updates CSS even if the capped backing size stays the same');

  widget.fire('change', slider);
  await widget.flush();
  assert.deepEqual(widget.posts, [{ size: 220 }]);
  assert.equal(stage.style.getPropertyValue('--hoshimi-pet-size'), '220px');
  widget.pollPose('drawing');
  await widget.flush();
  widget.paint();
  await widget.flush();
  assert.equal(stage.style.getPropertyValue('--hoshimi-pet-hit-height'), '220px');
  assert.ok(body.className.includes('hoshimi-pet-m-rock'));
  assert.equal(canvas.hidden, true);
  widget.pollPose('asking');
  await widget.flush();
  widget.resize(180, 700);
  widget.paint();
  await widget.flush();
  assert.equal(stage.style.getPropertyValue('--hoshimi-pet-hit-height'), '220px',
    'a fallback asset or narrow viewport does not shrink the selected sprite height');
  widget.stop();
  assert.deepEqual(widget.revokedUrls, [url], 'a blocked blob URL is only revoked once');
});

test('canvas downsamples with separable Lanczos-3 in premultiplied RGBA and reuses cached pixels', async (t) => {
  const data = new Uint8ClampedArray(256 * 256 * 4);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      data.set(x >= 128 && y >= 128 ? [240, 80, 20, 255] : [5, 210, 60, 0], (y * 256 + x) * 4);
    }
  }
  const bitmap = { width: 256, height: 256, data, close() {} };
  const widget = widgetFixture(t, { dpr: 1, bitmap });
  widget.setStored({ size: 128 });
  addComposer(widget);
  widget.start();
  await widget.flush();
  widget.pollPose('delegating');
  await widget.flush();
  widget.paint();
  await widget.flush();
  const canvas = petView(widget).pet.querySelector('canvas');
  assert.equal(canvas.hidden, false);
  assert.deepEqual([canvas.width, canvas.height], [128, 128]);
  assert.deepEqual(widget.drawings, [[bitmap, 0, 0]], 'the source is read at its original size');
  assert.deepEqual(widget.readbacks, [[0, 0, 256, 256]]);
  assert.equal(widget.uploads.length, 1);
  const [[pixels, dx, dy]] = widget.uploads;
  assert.deepEqual([pixels.width, pixels.height, dx, dy], [128, 128, 0, 0]);
  const rgba = (x, y) => [...pixels.data.slice((y * pixels.width + x) * 4, (y * pixels.width + x) * 4 + 4)];
  assert.deepEqual(rgba(63, 80), [240, 80, 20, 14], 'horizontal edge retains its color');
  assert.deepEqual(rgba(80, 63), [240, 80, 20, 14], 'vertical edge retains its color');
  assert.deepEqual(rgba(63, 63), [240, 80, 20, 1], 'the two filter passes combine at the corner');
  assert.deepEqual(rgba(62, 80), [0, 0, 0, 0], 'negative alpha from filter ringing clamps to zero');
  assert.deepEqual(rgba(65, 80), [240, 80, 20, 255], 'alpha overshoot clamps without shifting the color');

  widget.resize(900, 700, 1.25);
  await widget.flush();
  assert.deepEqual([canvas.width, canvas.height], [160, 160]);
  widget.resize(900, 700, 1);
  await widget.flush();
  assert.equal(widget.readbacks.length, 2);
  assert.equal(widget.uploads.length, 3);
  assert.equal(widget.uploads.at(-1)[0], pixels);

  widget.resize(900, 700, 2);
  await widget.flush();
  assert.deepEqual(widget.drawings.at(-1), [bitmap, 0, 0, 256, 256]);
  assert.equal(canvas.getContext('2d').imageSmoothingQuality, 'high');
  assert.equal(widget.readbacks.length, 2, 'a source-sized target does not need Lanczos');
});

test('actor positioning and right-facing sprites do not add transforms around the body animation', () => {
  const css = fs.readFileSync(new URL('../src/widget/pet-widget.css', import.meta.url), 'utf8');
  const actorStyle = css.match(/^\.hoshimi-pet-actor \{([^}]+)\}/m)?.[1];
  const spriteStyle = css.match(/^\.hoshimi-pet-sprite \{([^}]+)\}/m)?.[1];
  assert.match(actorStyle, /left: var\(--hoshimi-pet-x, 0px\);/);
  assert.match(actorStyle, /top: var\(--hoshimi-pet-y, 0px\);/);
  assert.doesNotMatch(actorStyle, /\b(?:transform|translate):/);
  assert.doesNotMatch(spriteStyle, /\b(?:left|transform|translate|image-rendering):/);
  assert.match(css, /\.hoshimi-pet-flipped \.hoshimi-pet-sprite \{\s*transform: scaleX\(-1\);/);
  const fxStyle = css.match(/^\.hoshimi-pet-fx \{([^}]+)\}/m)?.[1];
  assert.match(fxStyle, /width: calc\(var\(--hoshimi-pet-size\) \* 580 \/ 420\);/);
  assert.match(fxStyle, /height: calc\(var\(--hoshimi-pet-size\) \* 560 \/ 420\);/);
  assert.match(fxStyle, /bottom: calc\(var\(--hoshimi-pet-size\) \* -22 \/ 420\);/);
  assert.match(fxStyle, /left: 50%;\s+margin-left: calc\(var\(--hoshimi-pet-size\) \* -290 \/ 420\);/);
  assert.match(fxStyle, /pointer-events: none;/);
  assert.doesNotMatch(fxStyle, /\b(?:transform|translate):/);
});

test('size slider ignores polls during a drag and stale responses before and during saves', async (t) => {
  const widget = widgetFixture(t);
  settingsDialog(widget);
  widget.start();
  await widget.flush();
  const slider = widget.document.querySelector('.hoshimi-pet-size-input');
  const readout = widget.document.querySelector('.hoshimi-pet-size-value');
  const pointer = { button: 0, pointerId: 1 };

  widget.fire('pointerdown', slider, pointer);
  widget.setStored({ size: 160 });
  widget.pollPose('idle');
  await widget.flush();
  assert.equal(slider.value, '140', 'pointerdown locks even before the first input event');
  slider.value = '220';
  widget.fire('input', slider);
  widget.pollPose('idle');
  await widget.flush();
  assert.equal(slider.value, '220');
  assert.equal(readout.textContent, '220px');

  const oldPoll = widget.deferSettings('GET');
  widget.pollPose('idle');
  widget.fire('pointerup', slider, pointer);
  widget.fire('change', slider);
  await widget.flush();
  oldPoll();
  await widget.flush();
  assert.equal(slider.value, '220', 'a poll started before the POST cannot overwrite its result');

  slider.value = '200';
  widget.fire('input', slider);
  const save = widget.deferSettings('POST');
  widget.fire('change', slider);
  widget.pollPose('idle');
  await widget.flush();
  assert.equal(slider.value, '200', 'the preview stays visible until the pending POST completes');

  const overlappingPoll = widget.deferSettings('GET');
  widget.pollPose('idle');
  save();
  await widget.flush();
  overlappingPoll();
  await widget.flush();
  assert.equal(slider.value, '200', 'a poll started during the POST cannot overwrite its result either');
  assert.deepEqual(widget.posts, [{ size: 220 }, { size: 200 }]);
});

test('a rejected size save keeps its preview, displays a reload hint and allows retry', async (t) => {
  const widget = widgetFixture(t);
  const { host } = settingsDialog(widget);
  widget.start();
  await widget.flush();
  const slider = widget.document.querySelector('.hoshimi-pet-size-input');
  const status = widget.document.querySelector('.hoshimi-pet-settings-status');
  assert.equal(host.lastElementChild.lastElementChild, status);

  const save = widget.deferSettings('POST');
  slider.value = '220';
  widget.fire('input', slider);
  widget.fire('change', slider);
  save('size must be an integer from 64 to 160');
  await widget.flush();
  widget.pollPose('idle');
  await widget.flush();
  assert.equal(slider.value, '220');
  assert.equal(status.hidden, false);
  assert.match(status.textContent, /保存失败.*重新开关星弥桌宠/);
  assert.match(widget.warnings.at(-1)[1], /64 to 160/);

  slider.value = '216';
  widget.fire('input', slider);
  widget.fire('change', slider);
  await widget.flush();
  widget.pollPose('idle');
  await widget.flush();
  assert.equal(slider.value, '216');
  assert.equal(status.hidden, true);
});

function addComposer(widget, id = cascadeId, rect) {
  const input = widget.make('div');
  input.id = 'antigravity.agentSidePanelInputBox';
  input.setAttribute('data-cascade-id', id);
  input.rect = rect;
  widget.document.body.append(input);
  return input;
}

function petView(widget) {
  const stage = widget.document.querySelector('.hoshimi-pet-stage');
  const actor = stage.querySelector('.hoshimi-pet-actor');
  const pet = actor.querySelector('.hoshimi-pet-pet');
  const bubble = actor.querySelector('.hoshimi-pet-bubble');
  const point = () => [parseFloat(actor.style['--hoshimi-pet-x']), parseFloat(actor.style['--hoshimi-pet-y'])];
  const dragging = () => actor.className.includes('hoshimi-pet-dragging');
  const moving = () => actor.className.includes('hoshimi-pet-moving');
  const grounded = () => actor.className.includes('hoshimi-pet-grounded');
  const pointer = (type, x, y) => widget.fire(type, pet, { pointerId: 1, button: 0, clientX: x, clientY: y - 24 });
  const drag = (x, y) => {
    pointer('pointerdown', ...point());
    pointer('pointermove', x, y);
    pointer('pointerup', x, y);
  };
  const openMenu = () => {
    widget.fire('contextmenu', pet);
    return actor.querySelector('.hoshimi-pet-menu');
  };
  const choose = (menu, value) => widget.fire('click', menu.querySelectorAll('button').find((button) => button.value === value));
  return { stage, actor, pet, bubble, point, dragging, moving, grounded, pointer, drag, openMenu, choose };
}

function task(id, pose, kind = 'work') {
  return { id, pose, kind, ts: now };
}

function taskSummary(sessions, busyCount = sessions.filter(({ kind }) => kind === 'work' || kind === 'ask').length) {
  const asking = sessions.some(({ kind }) => kind === 'ask');
  const active = busyCount >= 2;
  return { active, busyCount, asking, level: !active ? 'none' : asking ? 'asking' : busyCount >= 3 ? 'swamped' : 'busy', sessions };
}

async function paintState(widget, pose, sessions, busyCount) {
  widget.pollState({ pose, multi: taskSummary(sessions, busyCount) });
  await widget.flush();
  widget.paint();
  await widget.flush();
}

test('single-task effects normalize idle, use victory, and clear for multi-task, pickup, docking and hiding', async (t) => {
  const calls = [];
  const widget = widgetFixture(t, { idleInterval: 15, crossFx: {
    surroundings(pose) {
      calls.push(pose);
      return `<g data-pose="${pose}" onclick="bad()">
        <text>$ npm test</text><animate attributeName="opacity" from="0" to="1" dur="1s" />
        <script>bad()</script><circle id="aura" />
        <use href="https://example.test/untrusted.svg#symbol" />
        <set attributeName="href" to="javascript:bad()" />
      </g>`;
    },
    named: { victory: '<g data-pose="victory"><path d="M0 0" /></g>' },
  } });
  widget.start();
  await widget.flush();
  widget.paint();
  await widget.flush();
  widget.paint();
  const view = petView(widget);
  const fx = view.actor.querySelector('.hoshimi-pet-fx');
  const svg = () => fx.querySelector('svg');
  const pose = () => svg()?.querySelector('g')?.getAttribute('data-pose');
  const assertClear = () => {
    assert.equal(fx.hidden, true);
    assert.equal(svg(), null);
  };
  assert.equal(fx.parentElement, view.pet.parentElement);
  assert.equal(fx.getAttribute('aria-hidden'), 'true');
  assert.equal(widget.requestedPoses.at(-1), 'idle-3');
  assert.deepEqual(calls, ['idle']);
  assert.equal(pose(), 'idle');
  assert.equal(svg().getAttribute('viewBox'), '0 0 580 560');
  assert.equal(svg().querySelector('text').textContent, '$ npm test');
  assert.ok(svg().querySelector('animate'));
  assert.equal(svg().querySelector('g').getAttribute('onclick'), null);
  assert.equal(svg().querySelector('use').getAttribute('href'), null);
  assert.equal(svg().querySelector('script, set, [id="aura"]'), null);
  const idleSvg = svg();
  widget.advance(15000);
  await widget.flush();
  assert.equal(widget.requestedPoses.at(-1), 'idle-2');
  assert.equal(svg(), idleSvg, 'idle variants and repainting preserve the SMIL timeline');

  await paintState(widget, 'running', []);
  assert.equal(pose(), 'running');
  assert.equal(fx.hidden, false);
  const runningSvg = svg();
  widget.paint();
  assert.equal(svg(), runningSvg);
  await paintState(widget, 'proud', []);
  assert.equal(pose(), 'victory');
  assert.deepEqual(calls, ['idle', 'running']);

  await paintState(widget, 'running', [task('a', 'running'), task('b', 'thinking')]);
  assertClear();
  await paintState(widget, 'running', []);
  assert.equal(pose(), 'running');
  const [x, y] = view.point();
  view.pointer('pointerdown', x, y);
  view.pointer('pointermove', x + 8, y);
  assert.equal(view.dragging(), true);
  assertClear();
  view.pointer('pointercancel', x + 8, y);
  assert.equal(pose(), 'running');

  widget.document.hidden = true;
  widget.paint();
  assertClear();
  widget.document.hidden = false;
  widget.paint();
  assert.equal(pose(), 'running');
  await paintState(widget, 'edge_right_peek', []);
  assertClear();
  await paintState(widget, 'idle', []);
  assert.equal(pose(), 'idle');
  view.drag(70, 120);
  assert.equal(widget.placement().dock, 'left');
  assertClear();
  const menu = view.openMenu();
  view.choose(menu, 'ground');
  widget.paint();
  assert.equal(pose(), 'idle');
  widget.setStored({ enabled: false });
  await paintState(widget, 'idle', []);
  assert.equal(view.stage.hidden, true);
  assertClear();
});

test('multi-task SVG props crop static art, mirror only the left cloud, and throttle pose changes', async (t) => {
  const calls = [];
  const thinking = '<g><path d="M1 1" /><g data-moving="true"><circle r="2" /><animateMotion path="M0 0 L2 2" /></g></g>';
  const terminal = '<g><rect width="80" height="30" /><text>$ npm test</text></g>';
  const widget = widgetFixture(t, {
    crossFx: { cardProp(pose) {
      calls.push(pose);
      return { thinking, listening: thinking, running: terminal, writing: '<path data-prop="writing" />',
        happy: '<circle data-prop="happy" />' }[pose];
    } },
    getBBox(svg) {
      const moving = svg.querySelector('[data-moving="true"]');
      if (moving) assert.equal(moving.style.display, 'none', 'motion does not influence framing');
      assert.equal(svg.isConnected, true);
      return { x: 410, y: 240, width: 80, height: 30 };
    },
  });
  widget.start();
  await widget.flush();
  widget.paint();
  await widget.flush();
  const { actor } = petView(widget);
  const left = actor.querySelector('.hoshimi-pet-multi-left').querySelector('.hoshimi-pet-multi-card');
  const right = actor.querySelector('.hoshimi-pet-multi-right').querySelector('.hoshimi-pet-multi-card');
  const svg = (card) => card.querySelector('.hoshimi-pet-multi-svg');
  const b = task('b', 'running');
  await paintState(widget, 'running', [task('a', 'listening'), b]);
  const cloud = svg(left);
  assert.equal(cloud.style.transform, 'scaleX(-1)');
  assert.equal(cloud.getAttribute('viewBox'), '402 232 96 46');
  assert.equal(cloud.querySelector('[data-moving="true"]').style.display, undefined, 'motion is restored');
  assert.equal(svg(right).style.transform, undefined);
  assert.equal(svg(right).textContent, '$ npm test');
  assert.equal(left.matches('.focus'), true);
  await paintState(widget, 'running', [task('a', 'writing'), b]);
  widget.advance(1199);
  assert.equal(svg(left), cloud);
  assert.ok(!calls.includes('writing'));
  widget.advance(1);
  assert.ok(svg(left).querySelector('[data-prop="writing"]'));
  assert.equal(svg(left).style.transform, undefined);
  widget.advance(300);
  assert.equal(right.matches('.focus'), true);
  assert.equal(svg(right).textContent, '$ npm test');

  await paintState(widget, 'running', [task('a', 'proud', 'done'), task('b', 'thinking')]);
  assert.ok(svg(left).querySelector('[data-prop="happy"]'));
  assert.equal(svg(left).getAttribute('aria-label'), '✓ 完成');
  assert.equal(left.matches('.hoshimi-pet-multi-done'), true);
  assert.ok(!calls.includes('proud'));
  widget.advance(1200);
  assert.ok(svg(right).querySelector('animateMotion'));
  assert.equal(svg(right).style.transform, undefined, 'right clouds are not mirrored');
});

test('multi-task SVG cards keep the full viewBox without getBBox and use labels for unavailable props', async (t) => {
  const widget = widgetFixture(t, { crossFx: { cardProp: (pose) => pose === 'thinking' ? '<circle r="3" />' : '' } });
  widget.start();
  await widget.flush();
  widget.paint();
  await widget.flush();
  await paintState(widget, 'running', [task('a', 'thinking'), task('b', 'running')]);
  const { actor } = petView(widget);
  const [left, right] = actor.querySelectorAll('.hoshimi-pet-multi-card').filter((card) => !card.hidden);
  assert.equal(left.querySelector('svg').getAttribute('viewBox'), '0 0 580 560');
  assert.equal(right.querySelector('svg'), null);
  assert.equal(right.textContent, '▶ 运行');
});

test('multi-task widget flips in 1500ms, keeps card slots, and lets asking and final cards finish', async (t) => {
  const widget = widgetFixture(t);
  widget.start();
  await widget.flush();
  const { actor, pet, bubble } = petView(widget);
  const img = pet.querySelector('img');
  const cards = actor.querySelector('.hoshimi-pet-multi-cards');
  const left = cards.querySelector('.hoshimi-pet-multi-left');
  const right = cards.querySelector('.hoshimi-pet-multi-right');
  const more = cards.querySelector('.hoshimi-pet-multi-more');
  const shown = (side) => side.querySelectorAll('.hoshimi-pet-multi-card').filter((card) => !card.hidden);
  const labels = (side) => shown(side).map((card) => card.textContent);
  const focused = (side) => shown(side).every((card) => card.matches('.focus'));
  const a = task('a', 'reading');
  const b = task('b', 'writing');
  const c = task('c', 'drawing');
  await paintState(widget, 'writing', [b]);
  assert.equal(cards.hidden, true);
  await paintState(widget, 'writing', [a, b]);
  assert.equal(cards.hidden, false);
  assert.equal(widget.requestedPoses.at(-1), 'busy_left');
  assert.match(img.src, /Rg==$/);
  assert.match(pet.className, /hoshimi-pet-m-rock/);
  assert.deepEqual(labels(left), ['✎ 写入'], 'the session already working stays first when an earlier ID joins');
  assert.deepEqual(labels(right), ['▤ 阅读']);
  assert.equal(cards.querySelector('svg'), null, 'no CrossFx keeps the original label cards');
  assert.equal(focused(left), true);
  assert.equal(focused(right), false);
  assert.equal(more.hidden, true);
  assert.equal(bubble.textContent, '两边都在忙喵～');
  widget.advance(1499);
  await widget.flush();
  assert.match(img.src, /Rg==$/);
  widget.advance(1);
  await widget.flush();
  assert.equal(widget.requestedPoses.at(-1), 'busy_right');
  assert.match(img.src, /Rw==$/);
  assert.equal(focused(left), false);
  assert.equal(focused(right), true);

  await paintState(widget, 'writing', [a, b, c]);
  assert.equal(widget.requestedPoses.at(-1), 'swamped_right');
  assert.match(img.src, /SQ==$/);
  assert.match(pet.className, /hoshimi-pet-m-quick/);
  assert.deepEqual(labels(left), ['✎ 写入', '✧ 画画']);
  assert.equal(bubble.textContent, '爪子不够用了喵！');
  widget.advance(1500);
  await widget.flush();
  assert.equal(widget.requestedPoses.at(-1), 'swamped_left');
  assert.match(img.src, /SA==$/);
  const extra = ['d', 'e', 'f', 'g', 'h'].map((id) => task(id, 'running'));
  await paintState(widget, 'writing', [a, b, c, ...extra], 10);
  assert.deepEqual(labels(right), ['▤ 阅读', '▶ 运行']);
  assert.equal(more.hidden, false);
  assert.equal(more.textContent, '+6');

  await paintState(widget, 'reading', [a, task('b', 'asking', 'ask'), c]);
  assert.equal(widget.requestedPoses.at(-1), 'asking');
  assert.match(bubble.textContent, /回答/);
  assert.ok(shown(left)[0].matches('.hoshimi-pet-multi-ask'));
  widget.advance(1500);
  await widget.flush();
  assert.equal(widget.requestedPoses.at(-1), 'asking');
  assert.equal(focused(left), true, 'asking keeps the current side instead of flipping');
  await paintState(widget, 'reading', [a, task('b', 'happy', 'done'), task('c', 'oops', 'error')]);
  assert.match(img.src, /Rg==$/);
  assert.deepEqual(labels(left), ['✓ 完成', '! 出错']);
  assert.ok(shown(left)[0].matches('.hoshimi-pet-multi-done'));
  assert.ok(shown(left)[1].matches('.hoshimi-pet-multi-error'));
  assert.equal(more.hidden, true);
  widget.advance(3999);
  assert.equal(cards.hidden, false);
  widget.advance(1);
  await paintState(widget, 'reading', [a]);
  assert.equal(cards.hidden, true);
  assert.equal(widget.requestedPoses.at(-1), 'reading');
  await paintState(widget, 'idle', []);
  assert.equal(widget.requestedPoses.at(-1), 'idle-3');
});

test('multi-task cards yield to an existing edge peek, pickup, and hidden widget', async (t) => {
  const widget = widgetFixture(t, { idleInterval: 15 });
  widget.start();
  await widget.flush();
  widget.paint();
  await widget.flush();
  const view = petView(widget);
  const cards = view.actor.querySelector('.hoshimi-pet-multi-cards');
  const img = view.pet.querySelector('img');
  view.drag(70, 120);
  widget.advance(15000);
  await widget.flush();
  assert.equal(widget.requestedPoses.at(-1), 'edge_left_peek');
  const sessions = [task('a', 'thinking'), task('b', 'writing')];
  await paintState(widget, 'thinking', sessions);
  assert.equal(widget.requestedPoses.at(-1), 'edge_left_peek');
  assert.equal(cards.hidden, true);
  widget.advance(2500);
  await widget.flush();
  assert.equal(widget.requestedPoses.at(-1), 'busy_left');
  assert.equal(cards.hidden, false);

  const [x, y] = view.point();
  view.pointer('pointerdown', x, y);
  view.pointer('pointermove', x + 8, y);
  await widget.flush();
  assert.equal(view.dragging(), true);
  assert.match(view.pet.className, /hoshimi-pet-m-jolt/);
  assert.equal(cards.hidden, true);
  widget.advance(1500);
  await widget.flush();
  assert.equal(widget.requestedPoses.at(-1), 'float');
  view.pointer('pointercancel', x + 8, y);
  await widget.flush();
  assert.match(img.src, /Rg==$/);
  assert.equal(cards.hidden, false);
  widget.setStored({ enabled: false });
  await paintState(widget, 'thinking', sessions);
  assert.equal(view.stage.hidden, true);
  assert.equal(cards.hidden, true);
  widget.setStored({ enabled: true });
  await paintState(widget, 'thinking', sessions);
  assert.equal(cards.hidden, false);
});

test('multi-task chatter expires after four seconds and does not announce a swamped downgrade', async (t) => {
  const widget = widgetFixture(t);
  widget.start();
  await widget.flush();
  const { bubble } = petView(widget);
  const sessions = [task('a', 'thinking'), task('b', 'writing')];
  await paintState(widget, 'thinking', sessions);
  widget.advance(3999);
  assert.equal(bubble.hidden, false);
  widget.advance(1);
  assert.equal(bubble.hidden, true);
  await paintState(widget, 'thinking', [...sessions, task('c', 'running')]);
  assert.equal(bubble.textContent, '爪子不够用了喵！');
  await paintState(widget, 'thinking', sessions);
  assert.equal(bubble.hidden, true);
  for (let i = 0; i < 34; i++) {
    widget.advance(1000);
    await paintState(widget, 'thinking', sessions);
  }
  widget.advance(999);
  assert.equal(bubble.hidden, true);
  widget.advance(1);
  assert.equal(bubble.hidden, false);
  assert.equal(bubble.textContent, '两边都在忙喵～');
});

test('visible stop is only an idle fallback; fresh hook poses keep their sprites, motions and bubbles', async (t) => {
  const widget = widgetFixture(t);
  const composer = addComposer(widget);
  const stop = widget.make('button');
  stop.setAttribute('aria-label', '停止');
  composer.append(stop);
  stop.hidden = true;
  widget.start();
  await widget.flush();
  widget.paint();
  await widget.flush();
  const { bubble, pet } = petView(widget);
  assert.equal(widget.requestedPoses.at(-1), 'idle-3');
  stop.hidden = false;
  widget.paint();
  await widget.flush();
  assert.equal(widget.requestedPoses.at(-1), 'thinking');
  assert.equal(bubble.textContent, '让我想想喵…');

  for (const [pose, motion, text] of [
    ['listening', 'rock', '听着呢喵！'], ['compact', 'squish', '压缩压缩喵～'],
    ['surprised', 'jolt', '喵！？'], ['sleeping', 'slow', 'Zzz…喵…'], ['tired', 'slow', '额度快没了喵…'],
    ['writing', 'bob', ''],
  ]) {
    widget.pollPose(pose);
    await widget.flush();
    widget.paint();
    await widget.flush();
    assert.equal(widget.requestedPoses.at(-1), pose);
    assert.ok(pet.className.includes(`hoshimi-pet-m-${motion}`));
    assert.equal(bubble.textContent, text);
  }
  widget.pollPose('idle');
  await widget.flush();
  widget.paint();
  assert.equal(bubble.textContent, '让我想想喵…');
});

test('magician keeps its normal idle and blinks for about 220ms', async (t) => {
  const widget = widgetFixture(t, { skin: 'gemini-magician', roam: false, idleInterval: 15 });
  widget.start();
  await widget.flush();
  widget.paint();
  await widget.flush();
  const image = petView(widget).pet.querySelector('img');
  const resting = image.src;
  assert.deepEqual(widget.requestedPoses, ['idle']);
  widget.advance(15000);
  await widget.flush();
  assert.deepEqual(widget.requestedPoses, ['idle', 'idle-blink']);
  assert.notEqual(image.src, resting);
  widget.advance(219);
  await widget.flush();
  assert.notEqual(image.src, resting);
  widget.advance(1);
  await widget.flush();
  assert.equal(image.src, resting);
});

test('one pet starts on the right-hand floor, follows viewport resize, and polls the focused visible cascade', async (t) => {
  const widget = widgetFixture(t);
  widget.start();
  await widget.flush();
  const view = petView(widget);
  assert.equal(view.stage.hidden, false);
  assert.ok(view.point()[0] > 800);
  assert.equal(view.point()[1], 694);
  assert.equal(view.grounded(), true);
  assert.deepEqual(widget.requestedCascades, [null], 'a page without a cascade also polls hook state');
  const menu = view.openMenu();
  assert.equal(menu.querySelector('[value="composer"]').disabled, true);
  widget.fire('contextmenu', view.pet);
  widget.resize(900, 550);
  await widget.flush();
  assert.equal(view.point()[1], 544);

  const first = addComposer(widget);
  const second = addComposer(widget, otherId, { left: 550, right: 890, top: 240, bottom: 310, width: 340, height: 70 });
  widget.rescan(widget.document.body);
  await widget.flush();
  assert.equal(view.point()[1], 544);
  assert.equal(widget.requestedCascades.at(-1), cascadeId);

  second.focus();
  widget.fire('focusin', second);
  await widget.flush();
  assert.deepEqual(widget.document.querySelectorAll('.hoshimi-pet-stage'), [view.stage]);
  assert.equal(view.point()[1], 544);
  assert.equal(widget.requestedCascades.at(-1), otherId);

  second.hidden = true;
  widget.rescan(second);
  await widget.flush();
  assert.equal(view.point()[1], 544);
  assert.equal(widget.requestedCascades.at(-1), cascadeId);
  first.remove();
  widget.rescan(widget.document.body);
  await widget.flush();
  assert.equal(view.point()[1], 544);
});

test('pointer threshold, lift, cancel, both edge peeks and explicit docking', async (t) => {
  const widget = widgetFixture(t, { idleInterval: 15 });
  addComposer(widget);
  widget.start();
  await widget.flush();
  widget.paint();
  await widget.flush();
  const view = petView(widget);
  const { pointer, point, pet, bubble } = view;
  const [x, y] = point();
  pointer('pointerdown', x, y);
  assert.equal(pet.hasPointerCapture(1), true);
  pointer('pointermove', x - 5, y);
  assert.equal(view.dragging(), false);
  assert.deepEqual(point(), [x, y]);
  pointer('pointermove', x - 6, y);
  assert.equal(view.dragging(), true);
  assert.equal(view.moving(), false);
  assert.equal(view.grounded(), false);
  assert.deepEqual(point(), [x - 6, y]);
  assert.equal(widget.requestedPoses.at(-1), 'surprised');
  assert.match(bubble.textContent, /拎起来/);
  widget.advance(800);
  await widget.flush();
  assert.match(pet.className, /hoshimi-pet-m-float/);
  assert.equal(widget.requestedPoses.at(-1), 'float');
  pointer('pointermove', 300, 600);
  pointer('pointerup', 300, 600);
  widget.fire('click', pet, { detail: 1 });
  await widget.flush();
  assert.equal(pet.hasPointerCapture(1), false);
  assert.equal(view.dragging(), false);
  assert.equal(widget.requestedPoses.includes('pat'), false);
  assert.equal(widget.placement().dock, 'ground');
  assert.deepEqual(point(), [300, 694], 'reduced motion settles without animating');
  widget.advance(45000);
  await widget.flush();
  assert.deepEqual(point(), [300, 694]);

  pointer('pointerdown', ...point());
  pointer('pointermove', 800, 600);
  pointer('pointercancel', 800, 600);
  assert.deepEqual(point(), [300, 694]);
  assert.equal(view.dragging(), false);
  assert.equal(widget.requestedPoses.includes('pat'), false);

  for (const [target, dock] of [[70, 'left'], [830, 'right']]) {
    view.drag(target, 120);
    await widget.flush();
    assert.equal(widget.placement().dock, dock);
    widget.advance(15000);
    await widget.flush();
    assert.equal(widget.requestedPoses.at(-1), `edge_${dock}_peek`);
    const halfWidth = parseFloat(view.stage.style['--hoshimi-pet-hit-width']) / 2;
    assert.equal(dock === 'left' ? point()[0] - halfWidth : 900 - point()[0] - halfWidth, 3);
    const menu = view.openMenu();
    assert.equal(Math.sign(parseFloat(menu.style.left)), dock === 'left' ? 1 : -1);
    assert.ok(parseFloat(menu.style.top) > 0);
    widget.fire('contextmenu', pet);
  }

  widget.resize(700, 500);
  await widget.flush();
  const halfWidth = parseFloat(view.stage.style['--hoshimi-pet-hit-width']) / 2;
  assert.equal(point()[0], 700 - 3 - halfWidth);
  widget.stop();
  widget.start();
  await widget.flush();
  const restored = petView(widget);
  widget.paint();
  await widget.flush();
  assert.deepEqual(restored.point(), point());

  const composerMenu = restored.openMenu();
  assert.equal(composerMenu.querySelector('[value="composer"]').textContent, '停到输入框上沿');
  restored.choose(composerMenu, 'composer');
  await widget.flush();
  assert.equal(widget.placement().dock, 'composer');
  assert.equal(restored.point()[1], 392);
  restored.drag(250, 416);
  await widget.flush();
  assert.equal(widget.placement().dock, 'composer');
  assert.deepEqual(restored.point(), [250, 392]);
  restored.pointer('pointerdown', ...restored.point());
  restored.pointer('pointerup', 255, 392);
  assert.equal(widget.requestedPoses.at(-1), 'pat');
  restored.drag(250, 417);
  assert.deepEqual(restored.point(), [250, 494], '25 px below the composer is a ground drop');
  const groundMenu = restored.openMenu();
  assert.equal(groundMenu.querySelector('[value="ground"]').textContent, '回到地面（右下）');
  restored.choose(groundMenu, 'ground');
  assert.ok(restored.point()[0] > 600);
  assert.equal(restored.point()[1], 494);
});

test('manual falls ease down without horizontal drift, then stay put for 45 seconds before roaming', async (t) => {
  const widget = widgetFixture(t, { roam: false, reducedMotion: false, idleInterval: 15 });
  addComposer(widget);
  settingsDialog(widget);
  widget.start();
  await widget.flush();
  widget.paint();
  await widget.flush();
  const view = petView(widget);
  const toggle = widget.document.querySelectorAll('.hoshimi-pet-toggle').find((node) => node.value === 'roam');
  assert.equal(toggle.checked, false);
  view.drag(380, 484);
  assert.deepEqual(view.point(), [380, 484]);
  assert.equal(view.moving(), true);
  assert.equal(view.grounded(), false);
  assert.match(view.pet.className, /hoshimi-pet-m-float/);
  widget.advance(1000);
  await widget.flush();
  assert.equal(view.point()[0], 380);
  assert.ok(view.point()[1] > 484 && view.point()[1] < 694);
  assert.equal(view.grounded(), false);
  widget.advance(2000);
  await widget.flush();
  assert.deepEqual(view.point(), [380, 694]);
  assert.equal(view.moving(), false);
  assert.equal(view.grounded(), true);
  assert.match(view.pet.className, /hoshimi-pet-m-bob/);
  assert.equal(view.actor.matches('.hoshimi-pet-flipped'), false);
  assert.equal(widget.placement().dock, 'ground');
  const menu = view.openMenu();
  const roamItem = menu.querySelector('[role="menuitemcheckbox"]');
  assert.equal(roamItem.textContent, '自由漫游：关');
  view.choose(menu, 'roam');
  await widget.flush();
  assert.equal(toggle.checked, true);
  for (const elapsed of [15000, 15000, 14999]) {
    widget.advance(elapsed);
    await widget.flush();
    assert.deepEqual(view.point(), [380, 694]);
    assert.equal(view.moving(), false);
  }
  widget.advance(1);
  assert.equal(view.moving(), true);
  assert.equal(view.actor.matches('.hoshimi-pet-flipped'), true);
  assert.equal(widget.requestedPoses.at(-1), 'running');
  widget.advance(800);
  await widget.flush();
  assert.ok(view.point()[0] < 380);
  assert.equal(view.point()[1], 694);

  toggle.checked = false;
  widget.fire('change', toggle);
  await widget.flush();
  assert.equal(view.moving(), false);
  assert.equal(view.actor.matches('.hoshimi-pet-flipped'), false);
  assert.deepEqual(widget.posts, [{ roam: true }, { roam: false }]);
  const shortcut = { altKey: true, shiftKey: true, code: 'KeyP', key: 'P' };
  widget.key(shortcut);
  await widget.flush();
  assert.equal(view.stage.hidden, true);
  widget.key(shortcut);
  await widget.flush();
  assert.equal(view.stage.hidden, false);
  view.choose(view.openMenu(), 'gemini-magician');
  await widget.flush();
  const skinMenu = view.openMenu();
  assert.equal(skinMenu.querySelector('[value="gemini-magician"]').getAttribute('aria-checked'), 'true');
  view.choose(skinMenu, 'hide');
  await widget.flush();
  assert.equal(view.stage.hidden, true);
  assert.deepEqual(widget.posts.slice(-2), [{ skin: 'gemini-magician' }, { enabled: false }]);
});

test('antigravity roaming takes off, hovers at a safe edge, and eases down to idle on the floor', async (t) => {
  const widget = widgetFixture(t, { reducedMotion: false, random: 0.5 });
  const composer = addComposer(widget);
  const stop = widget.make('button');
  stop.setAttribute('aria-label', 'Stop');
  composer.append(stop);
  widget.start();
  await widget.flush();
  widget.paint();
  await widget.flush();
  const view = petView(widget);
  const start = view.point();
  widget.advance(56000);
  await widget.flush();
  assert.equal(widget.requestedPoses.at(-1), 'thinking');
  assert.deepEqual(view.point(), start);
  stop.remove();

  view.openMenu();
  widget.advance(57000);
  assert.deepEqual(view.point(), start);
  widget.fire('contextmenu', view.pet);
  widget.paint();
  widget.advance(56249);
  assert.equal(view.moving(), false);
  widget.advance(1);
  await widget.flush();
  assert.equal(widget.requestedPoses.at(-1), 'float');
  assert.equal(view.moving(), true);
  assert.equal(view.stage.style['--hoshimi-pet-hit-height'], '140px');
  widget.advance(1250);
  await widget.flush();
  assert.ok(view.point()[0] > 770 && view.point()[1] < 694 && view.point()[1] > 509);
  assert.equal(view.grounded(), false);
  widget.advance(1250);
  await widget.flush();
  const hover = view.point();
  assert.equal(hover[1], 509);
  assert.equal(view.moving(), false);
  widget.advance(2099);
  await widget.flush();
  assert.deepEqual(view.point(), hover);
  assert.match(view.pet.className, /hoshimi-pet-m-float/);
  widget.advance(1501);
  await widget.flush();
  assert.equal(view.point()[0], hover[0]);
  assert.ok(view.point()[1] > 509 && view.point()[1] < 694);
  assert.equal(view.moving(), true);
  assert.equal(view.grounded(), false);
  widget.advance(1500);
  await widget.flush();
  assert.deepEqual(view.point(), [hover[0], 694]);
  assert.equal(view.grounded(), true);
  assert.equal(view.moving(), false);
  assert.match(view.pet.className, /hoshimi-pet-m-bob/);

  widget.advance(56000);
  await widget.flush();
  widget.advance(1000);
  await widget.flush();
  assert.equal(view.moving(), true);

  widget.reduceMotion();
  const parked = view.point();
  assert.equal(parked[1], 694);
  assert.equal(view.moving(), false);
  widget.advance(56250);
  await widget.flush();
  assert.deepEqual(view.point(), parked);
});

test('animation interval slider previews, persists, and re-arms idle actions with the configured jitter', async (t) => {
  const widget = widgetFixture(t, { roam: false, random: 0.5 });
  settingsDialog(widget);
  widget.start();
  await widget.flush();
  widget.paint();
  await widget.flush();
  const slider = widget.document.querySelector('.hoshimi-pet-idleInterval-input');
  const readout = widget.document.querySelector('.hoshimi-pet-idleInterval-value');
  assert.deepEqual([slider.min, slider.max, slider.step, slider.value, readout.textContent],
    ['15', '180', '5', '45', '45s（舒缓）']);
  widget.advance(10000);
  slider.value = '80';
  widget.fire('input', slider);
  assert.equal(readout.textContent, '80s（安静）');
  slider.value = '20';
  widget.fire('input', slider);
  assert.equal(readout.textContent, '20s（活泼）');
  assert.deepEqual(widget.posts, []);
  widget.advance(10000);
  widget.fire('change', slider);
  await widget.flush();
  assert.deepEqual(widget.posts, [{ idleInterval: 20 }]);
  widget.advance(14999);
  await widget.flush();
  assert.deepEqual(widget.requestedPoses, ['idle-3']);
  widget.advance(1);
  await widget.flush();
  assert.deepEqual(widget.requestedPoses, ['idle-3', 'idle-2']);
  widget.advance(2500);
  await widget.flush();
  assert.match(petView(widget).pet.querySelector('img').src, /Qw==$/, 'the alternate idle returns to idle-3');
  widget.stop();
  widget.start();
  await widget.flush();
  assert.equal(widget.document.querySelector('.hoshimi-pet-idleInterval-input').value, '20');
});
