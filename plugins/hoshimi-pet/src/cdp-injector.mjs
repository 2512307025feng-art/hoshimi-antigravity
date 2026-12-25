import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { crossPetEffectsFile } from './state-reader.mjs';

const APP_NAMES = ['Antigravity', 'Antigravity - Insiders'];
const TIMEOUT = 1200;

async function discoverTargets(appData, report) {
  if (!appData) return [];
  const lists = await Promise.all(APP_NAMES.map(async (name) => {
    try {
      const file = path.join(appData, name, 'DevToolsActivePort');
      const port = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/, 1)[0].trim();
      if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
        throw new Error('Invalid DevToolsActivePort');
      }
      const address = `127.0.0.1:${Number(port)}`;
      const response = await fetch(`http://${address}/json/list`, {
        signal: AbortSignal.timeout(TIMEOUT), redirect: 'error',
      });
      if (!response.ok) throw new Error(`DevTools /json/list returned ${response.status}`);
      const targets = await response.json();
      if (!Array.isArray(targets)) throw new Error('Invalid DevTools target list');
      return targets.flatMap((target) => {
        if (target?.type !== 'page' || typeof target.url !== 'string' || !target.url
            || /^(?:devtools:|chrome(?:-extension)?:|plugin:|about:blank)/i.test(target.url)) return [];
        const socket = URL.parse(target.webSocketDebuggerUrl);
        if (!socket || socket.protocol !== 'ws:' || socket.host !== address || socket.username
            || socket.password || !socket.pathname.startsWith('/devtools/page/')) return [];
        return [socket.href];
      });
    } catch (error) {
      if (error.code !== 'ENOENT') report(`${name}: ${error.message}`);
      return [];
    }
  }));
  return [...new Set(lists.flat())];
}

function evaluate(address, expression) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(address);
    let finished = false;
    const timer = setTimeout(() => finish(new Error('CDP evaluation timed out')), TIMEOUT);

    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket.close();
      if (error) reject(error);
      else resolve();
    }

    socket.addEventListener('open', () => {
      if (!finished) socket.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, returnByValue: true, timeout: TIMEOUT - 200 },
      }));
    }, { once: true });
    socket.addEventListener('message', ({ data }) => {
      let reply;
      try {
        reply = JSON.parse(data);
      } catch {
        finish(new Error('Invalid CDP response'));
        return;
      }
      if (reply?.id !== 1) return;
      const exception = reply.result?.exceptionDetails;
      const message = reply.error?.message ?? (exception && (exception.exception?.description ?? exception.text));
      finish(message ? new Error(message) : undefined);
    });
    socket.addEventListener('error', () => finish(new Error('CDP WebSocket failed')), { once: true });
    socket.addEventListener('close', () => finish(new Error('CDP WebSocket closed')), { once: true });
  });
}

function installationExpression(apiBase, settingsToken, effectsFile) {
  const css = fs.readFileSync(new URL('./widget/pet-widget.css', import.meta.url), 'utf8');
  const script = fs.readFileSync(new URL('./widget/pet-widget.js', import.meta.url), 'utf8');
  let effectsSource = null;
  try {
    effectsSource = fs.readFileSync(effectsFile, 'utf8');
  } catch {
    // The optional CrossPet effects must not prevent the pet from loading.
  }
  const hash = createHash('sha256').update(css).update('\0').update(script);
  if (effectsSource !== null) hash.update('\0').update(effectsSource);
  const version = hash.digest('hex');
  const effects = effectsSource === null ? 'null' : `(() => {
      try {
        const window = {};
        ${effectsSource}
        return window.CrossFx ?? null;
      } catch {
        return null;
      }
    })()`;
  return `(() => {
    const base = ${JSON.stringify(apiBase)};
    const version = ${JSON.stringify(version)};
    const previous = window.__hoshimi_pet_installation__;
    const now = Date.now();
    if (previous && previous.base !== base && now - previous.seenAt < 10000) return;
    if (previous?.base === base && previous.version === version &&
        document.getElementById('hoshimi-pet-style') &&
        typeof window.__hoshimi_pet_teardown__ === 'function') {
      previous.seenAt = now;
      return;
    }
    if (!document.body) return;
    window.__hoshimi_pet_teardown__?.();
    document.getElementById('hoshimi-pet-style')?.remove();
    const style = document.createElement('style');
    style.id = 'hoshimi-pet-style';
    style.textContent = ${JSON.stringify(css)};
    document.head.append(style);
    const __hoshimi_pet_settings_token__ = ${JSON.stringify(settingsToken)};
    let sheet;
    const __hoshimi_pet_remove_style__ = () => {
      style.remove();
      if (sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((item) => item !== sheet);
    };
    try {
      if (!style.sheet) {
        sheet = new CSSStyleSheet();
        sheet.replaceSync(style.textContent);
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      }
      window.__HOSHIMI_PET_API_BASE__ = base;
      const __hoshimi_pet_cross_fx__ = ${effects};
      ${script}
      window.__hoshimi_pet_installation__ = { base, version, seenAt: now };
    } catch (error) {
      window.__hoshimi_pet_teardown__?.();
      __hoshimi_pet_remove_style__();
      delete window.__HOSHIMI_PET_API_BASE__;
      throw error;
    }
  })()`;
}

export function startInjector({
  apiBase, settingsToken, appData = process.env.APPDATA, onError,
  assetsDir,
  effectsFile = crossPetEffectsFile(assetsDir),
}) {
  let running;
  let stopped = false;
  let shutdown;
  let knownTargets = [];
  let previousErrors = new Set();

  async function check() {
    const errors = new Set();
    function report(message) {
      if (!errors.has(message) && !previousErrors.has(message)) onError(new Error(message));
      errors.add(message);
    }
    try {
      const discovered = await discoverTargets(appData, report);
      if (stopped) return;
      if (discovered.length === 0) return;
      knownTargets = [...new Set([...discovered, ...knownTargets])].slice(0, Math.max(discovered.length, 128));
      const expression = installationExpression(apiBase, settingsToken, effectsFile);
      await Promise.all(discovered.map((address) => evaluate(address, expression)
        .catch((error) => report(error.message))));
    } catch (error) {
      report(error.message);
    } finally {
      previousErrors = errors;
    }
  }

  function tick() {
    if (!running && !stopped) running = check().finally(() => { running = undefined; });
  }

  const interval = setInterval(tick, 3000);
  tick();
  return function stop() {
    if (shutdown) return shutdown;
    stopped = true;
    clearInterval(interval);
    shutdown = (async () => {
      await running;
      const discovered = await discoverTargets(appData, () => {});
      const targets = new Set([...knownTargets, ...discovered]);
      const expression = `if (window.__HOSHIMI_PET_API_BASE__ === ${JSON.stringify(apiBase)}) {
        window.__hoshimi_pet_teardown__?.();
      }`;
      await Promise.allSettled([...targets].map((address) => evaluate(address, expression)));
    })();
    return shutdown;
  };
}
