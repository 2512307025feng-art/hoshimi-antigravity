(() => {
  'use strict';

  const apiBase = window.__HOSHIMI_PET_API_BASE__;
  const token = typeof __hoshimi_pet_settings_token__ === 'string' ? __hoshimi_pet_settings_token__ : '';
  const crossFx = typeof __hoshimi_pet_cross_fx__ === 'undefined' ? null : __hoshimi_pet_cross_fx__;
  const svgNS = 'http://www.w3.org/2000/svg';
  const fxViewBox = '0 0 580 560';
  const svgElements = new Set(`svg g defs symbol use path rect circle ellipse line polyline polygon text tspan textPath
    linearGradient radialGradient stop pattern clipPath mask marker filter feBlend feColorMatrix feComponentTransfer
    feComposite feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur
    feMerge feMergeNode feMorphology feOffset fePointLight feSpotLight feTile feTurbulence
    animate animateMotion animateTransform mpath set`.split(/\s+/));
  const smilElements = new Set(['animate', 'animateTransform', 'set']);
  const smilAttributes = new Set(`x y x1 x2 y1 y2 cx cy r rx ry width height d points pathLength transform
    opacity fill-opacity stroke-opacity stop-opacity fill stroke stroke-width stroke-dasharray stroke-dashoffset
    stop-color offset font-size visibility display`.split(/\s+/));
  const prefix = 'hoshimi-pet-';
  const inputSelector = '[id="antigravity.agentSidePanelInputBox"]';
  const stopSelector = '[data-testid="stop-button"], button[aria-label*="Stop" i], button[aria-label*="停止"]';
  const settingsSelector = [
    'dialog', '[role="dialog"]', '[role="tabpanel"]', '[data-testid*="settings" i]',
    '[id*="settings" i]', '[class*="settings" i]', '[aria-label*="settings" i]', '[aria-label*="设置"]',
  ].join(',');
  const chatSelector = '[role="log"], [data-testid*="chat-message" i], [data-testid*="conversation-message" i]';
  const headings = 'h1, h2, h3, h4, [role="heading"]';
  const labels = `${headings}, label, legend, button, a, [role="tab"], [aria-label], span, div`;
  const settingsNavigation = 'nav, aside, [role="navigation"], [role="tablist"], [role="tab"]';
  const excludedSettings = `.${prefix}settings-card, ${settingsNavigation}, ${chatSelector}`;
  const nativeControls = 'button, select, input, [role="button"], [role="switch"], [role="combobox"], [role="radio"], [role="checkbox"]';
  const appearanceSettings = [
    /^(?:presets?|预设)$/i, /^(?:(?:strong|high) contrast|高对比(?:度)?)$/i,
    /^(?:themes?|主题)$/i, /^(?:colou?rs?|颜色)$/i,
  ];
  const appearanceTitle = /^(?:appearance|外观)$/i;
  const sidebarLabels = [/^(?:general|常规)$/i, /^(?:voice|语音)$/i, /^(?:keyboard shortcuts|键盘快捷键)$/i];
  const settingsSearch = /search[\s_-]+settings|搜索设置/i;
  const skins = [['gemini', '原版星弥'], ['gemini-magician', '魔术师星弥']];
  const reactions = ['雾雨摸摸头~', '星光充能中！', '魔术准备就绪♪'];
  const liftLines = ['诶诶被雾雨拎起来啦！', '轻点轻点，呆毛要歪啦~', '要带我去哪边呀？'];
  const idlePoses = { gemini: 'idle-3', 'gemini-magician': 'idle' };
  const poseBubbles = {
    thinking: '让我想想喵…', listening: '听着呢喵！', compact: '压缩压缩喵～',
    surprised: '喵！？', sleeping: 'Zzz…喵…', tired: '额度快没了喵…',
  };
  const poseMotion = {
    idle: 'bob', 'idle-2': 'bob', 'idle-3': 'bob', 'idle-blink': 'bob', writing: 'bob',
    float: 'float', thinking: 'rock', reading: 'rock', drawing: 'rock', listening: 'rock', running: 'quick',
    pat: 'sway', searching: 'sway', delegating: 'sway', happy: 'hop', proud: 'hop',
    compact: 'squish', yawn: 'squish', sleeping: 'slow', tired: 'slow', oops: 'shake', surprised: 'jolt',
    busy_left: 'rock', busy_right: 'rock', swamped_left: 'quick', swamped_right: 'quick',
  };
  const multiLines = {
    busy: ['两边都在忙喵～', '左一下右一下喵！', '两只爪子刚好够用喵'],
    swamped: ['爪子不够用了喵！', '喵呜……排队排队！', '电脑要烫爪子了喵'],
    asking: ['等你回答喵～'],
  };
  const taskLabels = {
    thinking: '✦ 思考', writing: '✎ 写入', reading: '▤ 阅读', running: '▶ 运行',
    searching: '⌕ 搜索', drawing: '✧ 画画', delegating: '⇢ 委派', listening: '◉ 聆听',
    compact: '⇥ 压缩', oops: '! 工作',
  };
  const taskResultLabels = { ask: '? 询问', done: '✓ 完成', error: '! 出错' };
  const ranges = {
    size: { label: '桌宠大小', min: 64, max: 220, step: 4, initial: 140, format: (value) => `${value}px` },
    idleInterval: {
      label: '动画/漫游间隔', min: 15, max: 180, step: 5, initial: 45,
      format: (value) => `${value}s（${value <= 25 ? '活泼' : value < 80 ? '舒缓' : '安静'}）`,
    },
  };
  const DWELL = 2500;
  const SESSION_FLIP = 1500;
  const CARD_HOLD = 1200;
  const MULTI_LINE_SHOW = 4000;
  const HOOK_FRESH = 5000;
  const BLINK = 220;
  const rightInset = 12;
  const edgeInset = 3;
  const groundInset = 6;
  const stayTime = 45000;
  const takeoffEase = [0.22, 0.72, 0.34, 1];
  const landingEase = [0.35, 0.1, 0.25, 1];
  const walkEase = [0.42, 0, 0.58, 1];
  const placementKey = `${prefix}placement`;
  const life = new AbortController();
  const assets = new Map();
  const objectUrls = new Set();
  const bitmaps = new Map();
  const resizedSprites = new Map();
  const multiSessions = new Map();
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const bus = typeof BroadcastChannel === 'function' ? new BroadcastChannel(`${prefix}settings`) : null;
  let inputs = [];
  let composer = null;
  let composerRect = null;
  let viewport;
  let bounds;
  let position;
  let placement = restorePlacement();
  let gesture;
  let travel;
  let travelFrame;
  let stayUntil = placement.dock === 'auto' ? 0 : performance.now() + stayTime;
  let card;
  let menu;
  let settings;
  const editingControls = new Map();
  const previews = {};
  const pendingRanges = {};
  let rangePointer;
  let activeRangeFields = [];
  let saving = false;
  let settingsSeq = 0;
  let polling = false;
  let repoll = false;
  let apiError = '';
  let settingsError = '';
  let assetError = '';
  let scanTimer;
  let layoutFrame;
  let pollTimer;
  let paintTimer;
  let blinkTimer;
  let multiFlipTimer;
  let multi;
  let observer;
  let resizeObserver;

  function element(tag, name, text) {
    const node = document.createElement(tag);
    if (name) node.className = prefix + name;
    if (text) node.textContent = text;
    return node;
  }

  function createFxSvg(inner) {
    if (typeof inner !== 'string' || !inner.trim()) return null;
    const markup = `<svg xmlns="${svgNS}" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${fxViewBox}" width="100%" height="100%">${inner}</svg>`;
    const svg = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
    if (svg.namespaceURI !== svgNS || svg.localName !== 'svg') throw new Error('Invalid CrossPet SVG');
    for (const node of svg.querySelectorAll('*')) {
      if (node.namespaceURI !== svgNS || !svgElements.has(node.localName) || node.getAttribute('id') === 'aura'
          || (smilElements.has(node.localName) && !smilAttributes.has(node.getAttribute('attributeName')))) {
        node.remove();
        continue;
      }
      for (const name of node.getAttributeNames()) {
        const value = node.getAttribute(name);
        const link = name === 'href' || name === 'xlink:href';
        // Keep local fragment references, but never import event handlers, CSS, or external URLs.
        if (/^on/i.test(name) || name === 'style' || (name.includes(':') && !link && name !== 'xml:space')
            || (link && !/^#[\w.-]+$/.test(value)) || value.includes('\\')
            || [...value.matchAll(/url\s*\(/ig)].some(({ index }) => !/^url\(\s*#[\w.-]+\s*\)/i.test(value.slice(index)))) {
          node.removeAttribute(name);
        }
      }
    }
    return svg.children.length ? document.importNode(svg, true) : null;
  }

  function cropCardSvg(svg) {
    if (typeof svg.getBBox !== 'function') return;
    const moving = new Set([...svg.querySelectorAll('animateMotion')].map((node) => node.parentElement));
    moving.delete(svg);
    const display = [...moving].map((node) => [node, node.style.display]);
    try {
      for (const [node] of display) node.style.display = 'none';
      const { x, y, width, height } = svg.getBBox();
      if (width > 0 && height > 0) svg.setAttribute('viewBox', `${x - 8} ${y - 8} ${width + 16} ${height + 16}`);
    } catch (error) {
      console.warn('[hoshimi-pet] 无法测量 CrossPet SVG 道具：', error.message);
    } finally {
      for (const [node, value] of display) node.style.display = value;
    }
  }

  function paintFx(pose) {
    const docked = !travel && (placement.dock === 'left' || placement.dock === 'right');
    const enabled = crossFx && pose && !multi && !gesture?.dragging && !docked && !pose.startsWith('edge_')
      && !panel.pet.hidden && !document.hidden;
    const fxPose = enabled ? (/^idle-(?:2|3|blink)$/.test(pose) ? 'idle' : pose) : null;
    if (panel.fxPose === fxPose) return;
    panel.fxPose = fxPose;
    let svg;
    if (fxPose) {
      try {
        const named = fxPose === 'proud' ? crossFx.named?.victory : null;
        const inner = typeof named === 'function' ? crossFx.named.victory() : named;
        svg = createFxSvg(inner ?? crossFx.surroundings?.(fxPose));
      } catch (error) {
        console.warn('[hoshimi-pet] 无法渲染 CrossPet 周边动效：', error.message);
      }
    }
    panel.fx.replaceChildren(...(svg ? [svg] : []));
    panel.fx.hidden = !svg;
  }

  function listen(target, type, handler, options = {}) {
    target.addEventListener(type, handler, { ...options, signal: life.signal });
  }

  async function api(route, options = {}) {
    const response = await fetch(`${apiBase}/api/${route}`, {
      ...options,
      credentials: 'omit',
      signal: AbortSignal.any([life.signal, AbortSignal.timeout(2500)]),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body?.error ?? `HTTP ${response.status}`);
    return body;
  }

  function visible(node) {
    return node?.isConnected && !node.closest('[hidden], [inert], [aria-hidden="true"]')
      && node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
  }

  function cascadeFor(input) {
    for (let node = input; node && node !== document.body; node = node.parentElement) {
      const id = node.getAttribute('data-cascade-id')?.trim();
      if (id) return id.toLowerCase();
    }
    const url = new URL(location.href);
    const routeId = url.searchParams.get('cascadeId')
      ?? url.hash.match(/[?&]cascadeId=([^&]+)/i)?.[1]
      ?? `${url.pathname}${url.hash}`.match(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i)?.[0];
    return routeId?.toLowerCase() ?? '';
  }

  function sessionFor(cascadeId) {
    return {
      cascadeId, hook: null, lastActivity: performance.now(), nextIdle: 0,
      lastHookAt: 0, count: null, compactFlag: false, compactUntil: 0,
      patUntil: 0, patText: '', idleAction: null,
    };
  }

  function createPet() {
    const stage = element('div', 'stage');
    const actor = element('div', 'actor');
    const pet = element('button', 'pet');
    pet.classList.add(`${prefix}body`);
    const shadow = element('span', 'shadow');
    const image = element('img', 'sprite');
    const canvas = element('canvas', 'sprite');
    const fx = element('div', 'fx');
    const bubble = element('span', 'bubble');
    const cards = element('div', 'multi-cards');
    const leftCards = element('div', 'multi-left');
    const rightCards = element('div', 'multi-right');
    const taskCards = [0, 1, 2, 3].map(() => element('span', 'multi-card'));
    const more = element('span', 'multi-more');
    leftCards.append(taskCards[0], taskCards[2]);
    rightCards.append(taskCards[1], taskCards[3], more);
    cards.append(leftCards, rightCards);
    if (typeof crossFx?.cardProp === 'function') cards.classList.add(`${prefix}multi-props`);
    stage.hidden = pet.hidden = canvas.hidden = fx.hidden = bubble.hidden = cards.hidden = true;
    pet.type = 'button';
    pet.setAttribute('aria-label', '摸摸星弥的头');
    pet.setAttribute('aria-haspopup', 'menu');
    pet.setAttribute('aria-expanded', 'false');
    image.alt = '';
    image.draggable = false;
    canvas.setAttribute('aria-hidden', 'true');
    shadow.setAttribute('aria-hidden', 'true');
    fx.setAttribute('aria-hidden', 'true');
    bubble.setAttribute('role', 'status');
    pet.append(image, canvas);
    actor.append(shadow, pet, fx, cards, bubble);
    stage.append(actor);
    document.body.append(stage);
    return {
      stage, actor, pet, image, canvas, fx, fxPose: null, bubble, cards, more,
      taskCards: taskCards.map((node) => ({ node })), session: sessionFor(null),
      spriteRatio: 1, bodyMotion: '', bitmap: null, requestKey: '', assetAttempt: 0, retryAt: 0,
    };
  }

  function restorePlacement() {
    try {
      const saved = JSON.parse(window.sessionStorage?.getItem(placementKey) ?? 'null');
      const isFraction = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
      if (saved?.dock === 'auto') return { dock: 'auto' };
      if (saved && ['left', 'right', 'free', 'ground', 'composer'].includes(saved.dock)
          && (isFraction(saved.x) || (saved.dock === 'composer' && saved.x === null))
          && isFraction(saved.y)) return saved.dock === 'free' ? { ...saved, dock: 'ground' } : saved;
    } catch (error) {
      console.warn('[hoshimi-pet] 无法读取桌宠落点：', error);
    }
    return { dock: 'auto' };
  }

  function savePlacement() {
    try {
      window.sessionStorage?.setItem(placementKey, JSON.stringify(placement));
    } catch (error) {
      console.warn('[hoshimi-pet] 无法保存桌宠落点：', error);
    }
  }

  function rangeValue(field) {
    return editingControls.get(field) ?? previews[field] ?? settings?.[field] ?? ranges[field].initial;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function devicePixelRatio() {
    return Math.max(1, window.devicePixelRatio || 1);
  }

  function updateComposer() {
    let best = null;
    for (const input of inputs) {
      if (!visible(input)) continue;
      const rect = input.getBoundingClientRect();
      const left = Math.max(rect.left, 0);
      const right = Math.min(rect.right, viewport.width);
      const top = Math.max(rect.top, 0);
      const bottom = Math.min(rect.bottom, viewport.height);
      if (right <= left || bottom <= top) continue;
      const hit = document.elementsFromPoint((left + right) / 2, top + Math.min((bottom - top) / 2, 10))
        .find((node) => !panel.stage.contains(node));
      if (!(hit && (input.contains(hit) || hit.contains(input)))) continue;
      const candidate = { input, rect: { left, right, top, bottom } };
      if (input.contains(document.activeElement)) {
        best = candidate;
        break;
      }
      if (!best || input === composer) best = candidate;
    }
    const next = best?.input ?? null;
    const id = next ? cascadeFor(next) : null;
    composerRect = best?.rect ?? null;
    if (next === composer && id === panel.session.cascadeId) return;
    if (next !== composer) {
      if (composer) resizeObserver?.unobserve(composer);
      if (next) resizeObserver?.observe(next);
    }
    composer = next;
    panel.session = sessionFor(id);
    void poll();
  }

  function groundPoint(x = bounds.maxX - rightInset) {
    return { x, y: bounds.maxY };
  }

  function composerPoint(dock) {
    if (!composerRect) return groundPoint();
    const { left, right, top } = composerRect;
    const x = dock.x == null
      ? clamp(right - rightInset - bounds.halfWidth, (left + right) / 2, right)
      : left + dock.x * (right - left);
    return { x, y: top };
  }

  function placementPoint(dock = placement) {
    if (dock.dock === 'auto') return groundPoint();
    if (dock.dock === 'composer') return composerPoint(dock);
    if (dock.dock === 'ground') return groundPoint(dock.x * viewport.width);
    return { x: dock.dock === 'left' ? bounds.minX : bounds.maxX, y: dock.y * viewport.height };
  }

  function anchor(point, dock = 'ground') {
    const fraction = (value, min, max) => max === min ? 0.5 : clamp((value - min) / (max - min), 0, 1);
    const x = dock === 'composer' ? fraction(point.x, composerRect.left, composerRect.right) : fraction(point.x, 0, viewport.width);
    return { dock, x, y: point.y === bounds.maxY ? 1 : fraction(point.y, 0, viewport.height) };
  }

  function clampPoint({ x, y }) {
    return { x: clamp(x, bounds.minX, bounds.maxX), y: clamp(y, bounds.minY, bounds.maxY) };
  }

  function placeActor(point = placementPoint()) {
    position = clampPoint(point);
    panel.actor.style.setProperty('--hoshimi-pet-x', `${position.x}px`);
    panel.actor.style.setProperty('--hoshimi-pet-y', `${position.y}px`);
    panel.actor.classList.toggle(`${prefix}grounded`, !gesture?.dragging && (!travel || travel.phase === 'walk')
      && position.y === bounds.maxY);
  }

  function placePopup(node) {
    if (node.hidden || !position) return;
    const margin = Math.min(8, viewport.width / 4, viewport.height / 4);
    const gap = 6;
    node.style.maxHeight = `${Math.max(0, viewport.height - 2 * margin)}px`;
    const { width, height } = node.getBoundingClientRect();
    const above = position.y - bounds.height - gap - margin;
    const below = viewport.height - margin - position.y - gap;
    const down = above < height && below > above;
    const space = down ? below : above;
    if (space >= 32 && space < height) node.style.maxHeight = `${space}px`;
    const actualHeight = node.getBoundingClientRect().height;
    const left = position.x < viewport.width / 2 ? position.x + gap : position.x - width - gap;
    const top = down ? position.y + gap : position.y - bounds.height - gap - actualHeight;
    node.style.left = `${clamp(left, margin, Math.max(margin, viewport.width - margin - width)) - position.x}px`;
    node.style.top = `${clamp(top, margin, Math.max(margin, viewport.height - margin - actualHeight)) - position.y}px`;
  }

  function layout() {
    layoutFrame = undefined;
    const { clientWidth: width } = document.documentElement;
    const height = window.innerHeight;
    viewport = { width, height };
    updateComposer();
    if (!settings?.enabled) return;
    const pad = Math.min(edgeInset, width / 4, height / 4);
    const ground = Math.max(0, height - groundInset);
    const size = Math.max(0, Math.min(rangeValue('size'), ground - pad));
    const canvasSize = drawCanvas(panel, size);
    const dpr = devicePixelRatio();
    const hitWidth = canvasSize?.width ?? Math.round(size * panel.spriteRatio * dpr) / dpr;
    const hitHeight = canvasSize?.height ?? size;
    const halfWidth = hitWidth / 2;
    const minX = Math.min(pad + halfWidth, width / 2);
    bounds = { halfWidth, height: hitHeight, minX, maxX: width - minX, minY: Math.min(ground, pad + hitHeight), maxY: ground };
    panel.stage.style.setProperty('--hoshimi-pet-size', `${size}px`);
    panel.stage.style.setProperty('--hoshimi-pet-hit-width', `${hitWidth}px`);
    panel.stage.style.setProperty('--hoshimi-pet-hit-height', `${hitHeight}px`);
    panel.stage.style.setProperty('--hoshimi-pet-popup-width', `${width - Math.min(16, width / 2)}px`);
    panel.size = size;
    const restingPoint = !travel ? placementPoint() : travel.phase === 'walk' ? groundPoint(position.x) : position;
    placeActor(gesture?.dragging ? dragPoint() : gesture?.origin ?? restingPoint);
    panel.stage.hidden = false;
    placePopup(panel.bubble);
    if (menu) {
      syncMenu();
      placePopup(menu);
    }
  }

  function scheduleLayout() {
    if (layoutFrame === undefined) layoutFrame = requestAnimationFrame(layout);
  }

  function caption(node) {
    return (node.getAttribute('aria-label') || node.textContent).trim().replace(/\s+/g, ' ').replace(/[:：]$/, '');
  }

  function isSettingsSearch(input) {
    return input.type === 'search' || settingsSearch.test([
      input.getAttribute('placeholder'), input.getAttribute('aria-label'), input.name, input.id,
      ...[...(input.labels ?? [])].map(caption),
      ...(input.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent),
    ].join(' '));
  }

  function verticalSettingsHost(host, sidebarItems) {
    if (host.closest(excludedSettings) || host.querySelector(`${inputSelector}, ${chatSelector}`)
        || [...host.querySelectorAll('input')].some(isSettingsSearch)) return false;
    if (new Set(sidebarItems.filter(({ node }) => host.contains(node)).map(({ kind }) => kind)).size > 1) return false;
    const { display, flexDirection, gridTemplateColumns, gridAutoFlow } = getComputedStyle(host);
    if (display.includes('flex')) return flexDirection === 'column';
    if (display.includes('grid')) {
      const tracks = gridTemplateColumns.replace(/\[[^\]]*\]/g, '').trim();
      return /^(?:(?:\d*\.)?\d+(?:px|fr|%)|auto|min-content|max-content)$/.test(tracks)
        && !gridAutoFlow.includes('column');
    }
    return display === 'block' || display === 'flow-root';
  }

  function findAppearance() {
    const routeIsSettings = /(?:^|[\/#])settings(?:[\/?#]|$)/i.test(`${location.pathname}${location.hash}`);
    const rootSelector = routeIsSettings ? `${settingsSelector}, main` : settingsSelector;
    for (const root of document.querySelectorAll(rootSelector)) {
      if (root.closest(excludedSettings) || !visible(root)) continue;
      const markers = [];
      const sidebarItems = [];
      const appearanceHeadings = [];
      for (const node of root.querySelectorAll(labels)) {
        if (node.childElementCount && !node.matches(`${headings}, label, legend, button, a, [role="tab"], [aria-label]`)) continue;
        const text = caption(node);
        const sidebarKind = sidebarLabels.findIndex((pattern) => pattern.test(text));
        const isAppearance = appearanceTitle.test(text);
        if (sidebarKind !== -1) sidebarItems.push({ node, kind: sidebarKind });
        else if (isAppearance && (node.matches('a, button') || node.closest(settingsNavigation))) {
          sidebarItems.push({ node, kind: sidebarLabels.length });
        }
        const kind = appearanceSettings.findIndex((pattern) => pattern.test(text));
        const isHeading = isAppearance && node.matches(headings);
        if ((kind === -1 && !isHeading) || node.closest(excludedSettings) || !visible(node)) continue;
        if (isHeading) appearanceHeadings.push(node);
        else markers.push({ node, kind });
      }
      if (!markers.length) continue;
      const controls = [...root.querySelectorAll(nativeControls)]
        .filter((node) => !node.closest(excludedSettings) && !node.matches(inputSelector) && visible(node));
      const items = markers.flatMap(({ node, kind }) => {
        for (let row = node; row && root.contains(row); row = row.parentElement) {
          if (markers.some((other) => other.kind !== kind && row.contains(other.node))
              || appearanceHeadings.some((heading) => row.contains(heading))) break;
          if (controls.some((control) => row.contains(control))) return [{ row, kind }];
        }
        return [];
      });
      if (!items.length) continue;
      const kinds = new Set(items.map(({ kind }) => kind));
      let host;
      for (let group = items[0].row.parentElement; group && root.contains(group); group = group.parentElement) {
        if (!items.every(({ row }) => group.contains(row))) continue;
        if (kinds.size < 2 && !appearanceHeadings.some((heading) => group.contains(heading))) continue;
        if (!verticalSettingsHost(group, sidebarItems)) {
          if (host) break;
          continue;
        }
        if (!host || controls.some((control) => group.contains(control) && !host.contains(control))) host = group;
      }
      if (host) return host;
    }
    return null;
  }

  function syncRanges() {
    for (const [field, range] of Object.entries(ranges)) {
      const slider = card.querySelector(`[name="${prefix}${field}"]`);
      const number = rangeValue(field);
      const value = range.format(number);
      slider.disabled = !settings;
      if (!editingControls.has(field) && slider.value !== String(number)) slider.value = String(number);
      if (slider.getAttribute('aria-valuetext') !== value) slider.setAttribute('aria-valuetext', value);
      const readout = card.querySelector(`.${prefix}${field}-value`);
      if (readout.textContent !== value) readout.textContent = value;
    }
  }

  function syncCard() {
    if (!card) return;
    for (const toggle of card.querySelectorAll(`.${prefix}toggle`)) {
      toggle.disabled = saving || !settings;
      toggle.checked = settings?.[toggle.value] ?? false;
    }
    for (const option of card.querySelectorAll('input[type="radio"]')) {
      option.disabled = saving || !settings;
      option.checked = option.value === settings?.skin;
    }
    syncRanges();
    const status = card.querySelector(`.${prefix}settings-status`);
    const text = settingsError || apiError || assetError;
    if (status.textContent !== text) status.textContent = text;
    status.hidden = !text;
  }

  function settingsToggle(field, label) {
    const row = element('label', 'settings-row', label);
    const toggle = element('input', 'toggle');
    toggle.type = 'checkbox';
    toggle.value = field;
    toggle.setAttribute('role', 'switch');
    row.append(toggle);
    return row;
  }

  function settingsRange(field) {
    const { label, min, max, step } = ranges[field];
    const row = element('label', 'settings-row', label);
    row.classList.add(`${prefix}range-row`);
    const slider = element('input', 'range-input');
    slider.classList.add(`${prefix}${field}-input`);
    slider.type = 'range';
    slider.setAttribute('name', prefix + field);
    slider.min = String(min);
    slider.max = String(max);
    slider.step = String(step);
    const readout = element('span', `${field}-value`);
    readout.setAttribute('aria-hidden', 'true');
    row.append(slider, readout);
    return row;
  }

  function reconcileCard() {
    const host = findAppearance();
    if (host && card?.parentElement === host) {
      if (host.lastElementChild !== card) host.append(card);
      return;
    }
    if (card) {
      rangePointer = undefined;
      for (const field of Object.keys(ranges)) {
        const before = rangeValue(field);
        editingControls.delete(field);
        if (pendingRanges[field] === undefined && !activeRangeFields.includes(field)) delete previews[field];
        if (before !== rangeValue(field)) rangeChanged(field);
      }
    }
    card?.remove();
    card = undefined;
    if (!host) return;
    card = element('section', 'settings-card');
    card.setAttribute('aria-label', '星弥桌宠（Hoshimi Pet）');
    const title = element('h3', 'settings-title', '星弥桌宠（Hoshimi Pet）');
    const options = element('fieldset', 'skin-options');
    options.append(element('legend', 'skin-legend', '桌宠皮肤'));
    for (const [value, text] of skins) {
      const label = element('label', 'skin-option');
      const input = element('input', 'skin-input');
      input.type = 'radio';
      input.name = `${prefix}skin`;
      input.value = value;
      label.append(input, document.createTextNode(text));
      options.append(label);
    }
    const roam = settingsToggle('roam', '允许自由漫游');
    const hint = element('p', 'settings-hint', '按住桌宠即可拎起，松手后会缓缓落地，也可停在窗口两侧或输入框上沿。');
    const status = element('p', 'settings-status');
    status.setAttribute('role', 'status');
    card.append(title, settingsToggle('enabled', '显示桌宠'), settingsRange('size'), options,
      roam, settingsRange('idleInterval'), hint, status);
    host.append(card);
    syncCard();
  }

  function scan() {
    scanTimer = undefined;
    inputs = [...document.querySelectorAll(inputSelector)];
    reconcileCard();
    scheduleLayout();
  }

  function scheduleScan() {
    if (scanTimer === undefined) scanTimer = setTimeout(scan, 90);
  }

  function owned(node) {
    return node.nodeType === Node.ELEMENT_NODE
      ? Boolean(node.closest(`.${prefix}stage, .${prefix}settings-card`))
      : Boolean(node.parentElement && owned(node.parentElement));
  }

  function closeMenu(focus = false) {
    if (!menu) return;
    menu.remove();
    menu = undefined;
    panel.pet.setAttribute('aria-expanded', 'false');
    if (focus && !panel.stage.hidden) panel.pet.focus({ preventScroll: true });
  }

  function syncMenu() {
    if (!menu) return;
    for (const button of menu.querySelectorAll('[role="menuitemradio"]')) {
      button.setAttribute('aria-checked', String(button.value === settings?.skin));
    }
    const roam = menu.querySelector('[role="menuitemcheckbox"]');
    roam.textContent = `自由漫游：${settings?.roam ? '开' : '关'}`;
    roam.setAttribute('aria-checked', String(Boolean(settings?.roam)));
    menu.querySelector('[value="composer"]').disabled = !composerRect;
  }

  function openMenu() {
    if (gesture || panel.stage.hidden) return;
    if (menu) return closeMenu(true);
    stopTravel();
    touch(panel.session, performance.now());
    const node = element('div', 'menu');
    node.setAttribute('role', 'menu');
    node.setAttribute('aria-label', '星弥桌宠菜单');
    node.append(element('div', 'menu-title', '✦ 星弥桌宠'));
    for (const [value, title] of [...skins, ['pat', '摸摸头'], ['ground', '回到地面（右下）'],
      ['composer', '停到输入框上沿'], ['roam', ''], ['hide', '隐藏桌宠']]) {
      const button = element('button', 'menu-button', title);
      button.type = 'button';
      button.setAttribute('value', value);
      button.tabIndex = -1;
      button.setAttribute('role', value.startsWith('gemini') ? 'menuitemradio'
        : value === 'roam' ? 'menuitemcheckbox' : 'menuitem');
      node.append(button);
    }
    node.append(element('div', 'menu-hint', 'Alt+Shift+P 或外观设置可重新显示'));
    menu = node;
    panel.actor.append(node);
    panel.pet.setAttribute('aria-expanded', 'true');
    syncMenu();
    placePopup(node);
    paint();
    node.querySelector('button').focus({ preventScroll: true });
  }

  function applySettings(next) {
    const previousInterval = rangeValue('idleInterval');
    if (next?.skin !== settings?.skin) {
      panel.session.idleAction = null;
    }
    settings = next;
    if (previousInterval !== rangeValue('idleInterval')) rescheduleIdle();
    if (!settings.enabled) {
      cancelDrag();
      stopTravel(true);
      closeMenu();
      panel.stage.hidden = true;
      paint();
    } else if (!settings.roam) stopTravel();
    syncCard();
    syncMenu();
    scheduleLayout();
  }

  function saveRanges() {
    if (saving || !Object.keys(pendingRanges).length) return;
    const patch = { ...pendingRanges };
    for (const field of Object.keys(patch)) delete pendingRanges[field];
    void changeSettings(patch);
  }

  async function changeSettings(patch) {
    if (saving || life.signal.aborted) return;
    saving = true;
    activeRangeFields = Object.keys(patch);
    settingsSeq++;
    settingsError = '';
    syncCard();
    let saved = false;
    try {
      const next = await api('settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Hoshimi-Pet-Token': token },
        body: JSON.stringify(patch),
      });
      if (life.signal.aborted) return;
      applySettings(next);
      saved = true;
      bus?.postMessage('changed');
    } catch (error) {
      if (!life.signal.aborted) {
        settingsError = '保存失败：请先在插件页重新开关星弥桌宠以重载后台。';
        console.warn('[hoshimi-pet] 无法保存设置：', error.message);
      }
    } finally {
      saving = false;
      activeRangeFields = [];
      if (!life.signal.aborted) {
        if (saved) {
          for (const field of Object.keys(ranges)) {
            if (patch[field] === undefined || previews[field] !== patch[field] || pendingRanges[field] !== undefined) continue;
            const before = rangeValue(field);
            delete previews[field];
            if (before !== rangeValue(field)) rangeChanged(field);
          }
        }
        syncCard();
        saveRanges();
      }
    }
  }

  function edgePeek(session, now) {
    const action = session.idleAction;
    return action?.until > now && action.pose.startsWith('edge_') ? action.pose : null;
  }

  function touch(session, now, keepIdleAction = false) {
    session.lastActivity = now;
    session.nextIdle = 0;
    if (!keepIdleAction) session.idleAction = null;
  }

  function idleDeadline(now) {
    return now + rangeValue('idleInterval') * 1000 * (1 + Math.random() * 0.5);
  }

  function rescheduleIdle() {
    panel.session.nextIdle = idleDeadline(performance.now());
  }

  function rangeChanged(field) {
    if (field === 'size') scheduleLayout();
    else rescheduleIdle();
  }

  function previewRange(target) {
    const field = target.getAttribute('name').slice(prefix.length);
    const before = rangeValue(field);
    editingControls.set(field, target.valueAsNumber);
    if (before !== rangeValue(field)) rangeChanged(field);
    syncRanges();
    return field;
  }

  function finishRangePointer(event) {
    const pointer = rangePointer;
    if (!pointer || pointer.id !== event.pointerId) return;
    // Let the native change event claim the slider value before releasing an uncommitted drag.
    requestAnimationFrame(() => {
      if (life.signal.aborted || rangePointer !== pointer) return;
      rangePointer = undefined;
      const before = rangeValue(pointer.field);
      editingControls.delete(pointer.field);
      if (before !== rangeValue(pointer.field)) rangeChanged(pointer.field);
      syncCard();
    });
  }

  function pat(panel) {
    const now = performance.now();
    touch(panel.session, now);
    panel.session.patUntil = now + DWELL;
    panel.session.patText = reactions[Math.floor(Math.random() * reactions.length)];
    paint();
  }

  function acceptState(session, state) {
    const now = performance.now();
    const keepPeek = Boolean(multi && edgePeek(session, now));
    if ((state.justCompacted && !session.compactFlag && (session.count === null || state.compactionCount >= session.count))
        || (session.count !== null && state.compactionCount > session.count)) {
      session.compactUntil = now + 4500;
      touch(session, now, keepPeek);
    }
    if (session.count === null || state.compactionCount >= session.count) {
      session.count = state.compactionCount;
      session.compactFlag = state.justCompacted;
    }
    if (state.pose !== 'idle' || (state.event && state.ts !== session.hook?.ts)) touch(session, now, keepPeek);
    session.hook = state;
    session.lastHookAt = now;
  }

  function stopMultiFlip() {
    if (multiFlipTimer === undefined) return;
    clearTimeout(multiFlipTimer);
    multiFlipTimer = undefined;
  }

  function nextChatter(now) {
    return now + 35_000 + Math.random() * 20_000;
  }

  function sayMulti(now) {
    const lines = multiLines[multi.level];
    multi.line = lines[Math.floor(Math.random() * lines.length)];
    multi.lineUntil = now + MULTI_LINE_SHOW;
  }

  function refreshMulti(summary, now) {
    const sessions = summary?.sessions ?? [];
    const busyCount = summary?.busyCount ?? 0;
    const finishedCount = sessions.filter(({ kind }) => kind === 'done' || kind === 'error').length;
    const entries = new Map(sessions.map((session) => [session.id, session]));
    for (const id of multiSessions.keys()) {
      if (!entries.has(id)) multiSessions.delete(id);
    }
    for (const [id, session] of entries) multiSessions.set(id, session);
    if (busyCount < 2 && !(multi && finishedCount)) {
      multi = undefined;
      stopMultiFlip();
      return;
    }
    multi ??= { side: 'left', slots: Array(4).fill(null), lineUntil: 0 };
    multi.slots = multi.slots.map((id) => entries.has(id) ? id : null);
    for (const id of multiSessions.keys()) {
      const slot = multi.slots.indexOf(null);
      if (slot === -1) break;
      if (!multi.slots.includes(id)) multi.slots[slot] = id;
    }
    const previousLevel = multi.level;
    multi.level = summary.asking ? 'asking' : busyCount >= 3 ? 'swamped' : 'busy';
    if (previousLevel !== multi.level || multi.busyCount < 2 && busyCount >= 2) {
      multi.chatterAt = nextChatter(now);
      if (busyCount >= 2 && previousLevel !== multi.level && !(previousLevel === 'swamped' && multi.level === 'busy')) {
        sayMulti(now);
      } else {
        multi.lineUntil = 0;
      }
    }
    if (multi.level === 'asking') stopMultiFlip();
    multi.total = Math.max(sessions.length, busyCount + finishedCount);
    multi.busyCount = busyCount;
    multi.updatedAt = now;
  }

  function multiPose(now) {
    const { level, side } = multi;
    if (level !== 'asking' && multi.busyCount >= 2 && now >= multi.chatterAt) {
      sayMulti(now);
      multi.chatterAt = nextChatter(now);
    }
    return [level === 'asking' ? level : `${level}_${side}`, now < multi.lineUntil ? multi.line : '', side];
  }

  function paintTaskCard(card, task, side, now) {
    const { node } = card;
    const { id, kind } = task;
    const pose = kind === 'done' ? 'happy' : task.pose;
    if (card.id === id && card.kind === kind && (card.pose === pose || now - card.changedAt < CARD_HOLD)) return;
    const label = taskResultLabels[kind] ?? taskLabels[task.pose] ?? '✦ 工作';
    let svg;
    if (typeof crossFx?.cardProp === 'function') {
      try {
        const prop = crossFx.cardProp(pose);
        svg = createFxSvg(prop);
        if (svg) {
          svg.setAttribute('class', `${prefix}multi-svg`);
          svg.setAttribute('role', 'img');
          svg.setAttribute('aria-label', label);
          if (side === 'left' && (pose === 'thinking' || prop === crossFx.cardProp('thinking'))) {
            svg.style.transform = 'scaleX(-1)';
          }
        }
      } catch (error) {
        svg = undefined;
        console.warn('[hoshimi-pet] 无法渲染 CrossPet 道具：', error.message);
      }
    }
    Object.assign(card, { id, kind, pose, svg, changedAt: now });
    if (svg) {
      node.replaceChildren(svg);
      cropCardSvg(svg);
    } else if (node.textContent !== label || node.childElementCount) {
      node.textContent = label;
    }
  }

  function paintMulti(side, now) {
    panel.actor.classList.toggle(`${prefix}multi`, Boolean(side));
    panel.cards.hidden = !side || panel.pet.hidden;
    if (!side || multi.level === 'asking') {
      stopMultiFlip();
    } else if (multiFlipTimer === undefined) {
      multiFlipTimer = setTimeout(() => {
        multiFlipTimer = undefined;
        if (multi) multi.side = multi.side === 'left' ? 'right' : 'left';
        paint();
      }, SESSION_FLIP);
    }
    if (panel.cards.hidden) return;
    let shown = 0;
    for (const [index, card] of panel.taskCards.entries()) {
      const { node } = card;
      const task = multiSessions.get(multi.slots[index]);
      node.hidden = !task;
      if (!task) {
        if (card.id !== undefined) {
          node.replaceChildren();
          card.id = card.svg = undefined;
        }
        continue;
      }
      shown++;
      const slotSide = index % 2 === 0 ? 'left' : 'right';
      paintTaskCard(card, task, slotSide, now);
      const className = `${prefix}multi-card ${prefix}multi-${task.kind}`
        + (card.svg ? ` ${prefix}multi-prop` : '') + (side === slotSide ? ' focus' : '');
      if (node.className !== className) node.className = className;
    }
    const remaining = multi.total - shown;
    panel.more.hidden = remaining <= 0;
    if (remaining > 0 && panel.more.textContent !== `+${remaining}`) panel.more.textContent = `+${remaining}`;
  }

  async function poll() {
    if (life.signal.aborted) return;
    if (polling) {
      repoll = true;
      return;
    }
    polling = true;
    const currentSeq = settingsSeq;
    const startedWhileSaving = saving;
    const { session } = panel;
    try {
      const next = await api(session.cascadeId ? `state?${new URLSearchParams({ cascadeId: session.cascadeId })}` : 'state');
      if (life.signal.aborted) return;
      refreshMulti(next.multi, performance.now());
      if (panel.session === session) acceptState(session, next);
      apiError = '';
      if (currentSeq === settingsSeq && !startedWhileSaving && !saving) applySettings(next.settings);
      else syncCard();
    } catch (error) {
      if (!life.signal.aborted) {
        apiError = `无法连接星弥桌宠服务：${error.message}`;
        syncCard();
      }
    } finally {
      polling = false;
      if (repoll && !life.signal.aborted) {
        repoll = false;
        void poll();
      }
    }
  }

  function hasStop(input) {
    for (let box = input, depth = 0; box && box !== document.body && depth <= 4; box = box.parentElement, depth++) {
      if (box.querySelectorAll(inputSelector).length > (depth === 0 ? 0 : 1)
          || (depth > 1 && box.getBoundingClientRect().height > 280)) break;
      if ([...box.querySelectorAll(stopSelector)].some(visible)) return true;
    }
    return false;
  }

  function clearTravel() {
    if (travelFrame !== undefined) cancelAnimationFrame(travelFrame);
    travelFrame = undefined;
    travel = undefined;
    panel.actor.classList.toggle(`${prefix}moving`, false);
    panel.actor.classList.toggle(`${prefix}flipped`, false);
  }

  function eased(progress, [x1, y1, x2, y2]) {
    const bezier = (t, a, b) => t * (3 * (1 - t) * ((1 - t) * a + t * b) + t * t);
    let low = 0, high = 1;
    for (let i = 0; i < 12; i++) {
      const t = (low + high) / 2;
      if (bezier(t, x1, x2) < progress) low = t;
      else high = t;
    }
    return bezier((low + high) / 2, y1, y2);
  }

  function setTravel(phase, start, duration, face, details) {
    travel = { phase, start, duration, face, from: position, ...details };
    panel.actor.classList.toggle(`${prefix}moving`, phase !== 'hover');
    panel.actor.classList.toggle(`${prefix}flipped`, face === -1);
    if (travelFrame === undefined) travelFrame = requestAnimationFrame(advanceTravel);
  }

  function finishTravel(next, now, manual = false, peek = false) {
    clearTravel();
    placement = next;
    placeActor();
    if (manual) {
      stayUntil = now + stayTime;
      touch(panel.session, now);
      savePlacement();
    }
    if (peek) panel.session.idleAction = { pose: `edge_${next.dock}_peek`, until: now + DWELL };
  }

  function beginLanding(next, now, { manual = false, fromFlight = false, face = 1 } = {}) {
    const distance = bounds.maxY - position.y;
    if (distance < 1 || motion.matches) {
      finishTravel(next, now, manual);
      return;
    }
    const duration = Math.max(fromFlight ? 3000 : 650, distance / (fromFlight ? 0.065 : 0.07));
    setTravel('land', now, duration, face, { next, manual });
  }

  function airPoint(air) {
    return clampPoint({ x: air.x * viewport.width, y: bounds.maxY - air.height });
  }

  function advanceTravel(now) {
    travelFrame = undefined;
    let changed = false;
    while (travel) {
      const { phase, start, duration, from, face, next, air, hoverTime, manual } = travel;
      const inFlight = phase === 'takeoff' || phase === 'hover';
      const to = inFlight ? airPoint(air) : clampPoint(placementPoint(next));
      const progress = clamp((now - start) / duration, 0, 1);
      if (progress < 1) {
        if (phase === 'hover') placeActor(to);
        else {
          const t = progress === 0 ? 0 : eased(progress, phase === 'takeoff' ? takeoffEase : phase === 'land' ? landingEase : walkEase);
          const startY = phase === 'walk' ? bounds.maxY : from.y;
          placeActor({ x: from.x + (to.x - from.x) * t, y: startY + (to.y - startY) * t });
        }
        if (travelFrame === undefined) travelFrame = requestAnimationFrame(advanceTravel);
        break;
      }
      placeActor(to);
      const end = start + duration;
      if (phase === 'takeoff') setTravel('hover', end, hoverTime, face, { air });
      else if (phase === 'hover') beginLanding(anchor(to), end, { fromFlight: true, face });
      else finishTravel(next, now, manual, phase === 'walk' && (next.dock === 'left' || next.dock === 'right'));
      changed = true;
    }
    if (menu) placePopup(menu);
    if (changed) paint();
  }

  function stopTravel(immediate = false) {
    if (!travel || (!immediate && (travel.manual || travel.phase === 'land'))) return;
    const now = performance.now();
    const next = travel.manual ? travel.next : anchor(position);
    if (immediate || travel.phase === 'walk') finishTravel(next, now, travel.manual);
    else beginLanding(next, now, { face: travel.face });
  }

  function returnToDock(dock) {
    updateComposer();
    if (dock === 'composer' && !composerRect) return;
    const now = performance.now();
    finishTravel(dock === 'ground' ? { dock: 'auto' } : { dock, x: null, y: 1 }, now, true);
    paint();
  }

  function dragPoint() {
    return { x: gesture.x + gesture.grabX, y: gesture.y + gesture.grabY };
  }

  function beginDrag(event) {
    if (gesture || event.button !== 0 || event.isPrimary === false || panel.stage.hidden || !position) return;
    closeMenu();
    const interrupted = Boolean(travel);
    if (interrupted) {
      placement = anchor(position);
      clearTravel();
    }
    panel.pet.setPointerCapture(event.pointerId);
    const { clientX: x, clientY: y } = event;
    gesture = {
      id: event.pointerId, x, y, startX: x, startY: y, origin: position,
      grabX: position.x - x, grabY: position.y - y, dragging: false, interrupted,
    };
  }

  function moveDrag(event) {
    if (!gesture || gesture.id !== event.pointerId) return;
    gesture.x = event.clientX;
    gesture.y = event.clientY;
    if (!gesture.dragging) {
      if (Math.hypot(gesture.x - gesture.startX, gesture.y - gesture.startY) < 6) return;
      gesture.dragging = true;
      gesture.liftedAt = performance.now();
      gesture.bubble = liftLines[Math.floor(Math.random() * liftLines.length)];
      panel.actor.classList.toggle(`${prefix}dragging`, true);
      placeActor(dragPoint());
      paint();
    } else {
      placeActor(dragPoint());
      placePopup(panel.bubble);
    }
  }

  function releaseDrag() {
    const previous = gesture;
    gesture = undefined;
    panel.actor.classList.toggle(`${prefix}dragging`, false);
    if (panel.pet.hasPointerCapture(previous.id)) panel.pet.releasePointerCapture(previous.id);
    return previous;
  }

  function cancelDrag(event) {
    if (!gesture || (event && gesture.id !== event.pointerId)) return;
    const { origin, interrupted } = releaseDrag();
    if (interrupted) {
      placeActor(origin);
      beginLanding(placement, performance.now(), { manual: true });
    } else placeActor();
    paint();
  }

  function finishDrag(event) {
    if (!gesture || gesture.id !== event.pointerId) return;
    moveDrag(event);
    const { dragging, interrupted } = releaseDrag();
    const now = performance.now();
    if (!dragging) {
      if (interrupted) beginLanding(placement, now, { manual: true });
      else placeActor();
      pat(panel);
      return;
    }
    const { x, y } = position;
    const leftGap = x - bounds.minX;
    const rightGap = bounds.maxX - x;
    const dock = Math.min(leftGap, rightGap) <= 22 ? (leftGap <= rightGap ? 'left' : 'right')
      : composerRect && Math.abs(y - composerRect.top) <= 24 && x >= composerRect.left && x <= composerRect.right
        ? 'composer' : 'ground';
    touch(panel.session, now);
    panel.session.patUntil = 0;
    const next = anchor(position, dock);
    if (dock === 'ground') beginLanding(next, now, { manual: true });
    else finishTravel(next, now, true);
    paint();
  }

  function avoidsComposer(from, to) {
    if (!composerRect) return true;
    const left = composerRect.left - bounds.halfWidth;
    const right = composerRect.right + bounds.halfWidth;
    const top = composerRect.top;
    const bottom = composerRect.bottom + bounds.height;
    const inside = ({ x, y }) => x > left && x < right && y > top && y < bottom;
    if (inside(to)) return false;
    if (inside(from)) return true; // A manually placed pet must be able to leave the composer.
    const dx = to.x - from.x;
    if (!dx && (from.x <= left || from.x >= right)) return true;
    const enter = dx ? Math.max(0, ((dx > 0 ? left : right) - from.x) / dx) : 0;
    const exit = dx ? Math.min(1, ((dx > 0 ? right : left) - from.x) / dx) : 1;
    const yAt = (t) => from.y + (to.y - from.y) * t;
    return enter >= exit || Math.max(yAt(enter), yAt(exit)) <= top || Math.min(yAt(enter), yAt(exit)) >= bottom;
  }

  function roam(now, walk) {
    const { minX, maxX, minY, maxY } = bounds;
    if (walk && position.y !== maxY) return null;
    const height = walk ? 0 : Math.min(110 + 150 * Math.random(), maxY - minY);
    if (!walk && height < 32) return null;
    const step = walk ? (maxX - minX) * (0.25 + 0.45 * Math.random()) : 0;
    const inset = Math.min(rightInset, (maxX - minX) / 2);
    const xs = walk ? [Math.max(minX, position.x - step), Math.min(maxX, position.x + step)]
      : [minX + inset, maxX - inset];
    const options = xs.map((x) => ({ x, y: maxY - height }))
      .filter((point) => Math.hypot(point.x - position.x, point.y - position.y) >= 32
        && avoidsComposer(position, point)
        && (walk || avoidsComposer(point, groundPoint(point.x))));
    const to = options[Math.floor(Math.random() * options.length)];
    if (!to) return null;
    const face = to.x < position.x ? -1 : 1;
    if (walk) {
      // A ground-edge anchor follows the floor on resize, unlike a manually hung pet.
      const edge = to.x === minX ? 'left' : to.x === maxX ? 'right' : null;
      setTravel('walk', now, 2100, face, { next: edge ? { dock: edge, y: 1 } : anchor(to) });
    } else {
      setTravel('takeoff', now, 2200 + 600 * Math.random(), face, {
        air: { x: to.x / viewport.width, height }, hoverTime: 1600 + 1000 * Math.random(),
      });
    }
    return walk ? 'running' : 'float';
  }

  function choosePose(panel, now) {
    const { session } = panel;
    const hook = now - session.lastHookAt < HOOK_FRESH ? session.hook?.pose : 'idle';
    const desired = hook && hook !== 'idle' ? hook : hasStop(composer) ? 'thinking' : null;
    const peek = multi && edgePeek(session, now);
    if (desired || multi) touch(session, now, Boolean(peek));
    if (desired || multi || session.compactUntil > now || document.hidden) stopTravel();
    if (gesture?.dragging) return [now - gesture.liftedAt < 800 ? 'surprised' : 'float', gesture.bubble];
    if (peek) return [peek];
    if (multi && !document.hidden) return multiPose(now);
    if (travel) return [travel.phase === 'walk' ? 'running' : 'float'];
    if (session.compactUntil > now) return ['compact', '上下文压缩好啦~'];
    if (session.patUntil > now) return ['pat', session.patText];
    if (desired) return [desired];
    const idlePose = idlePoses[settings.skin];
    if (gesture || menu || document.hidden) return [idlePose];
    const quiet = now - session.lastActivity;
    if (!session.nextIdle) session.nextIdle = idleDeadline(now);
    if (session.idleAction?.until > now) return [now >= session.idleAction.sleepAt ? 'sleeping' : session.idleAction.pose];
    session.idleAction = null;
    if (placement.dock === 'ground' && now < stayUntil) return [idlePose];
    if (now < session.nextIdle) return [idlePose];

    session.nextIdle = idleDeadline(now);
    const roll = Math.random();
    const dock = placement.dock;
    if ((dock === 'left' || dock === 'right') && roll < 0.28) {
      session.idleAction = { pose: `edge_${dock}_peek`, until: now + DWELL };
      return [session.idleAction.pose];
    }
    if (settings.roam && !motion.matches && now >= stayUntil && roll < 0.72
        && (dock !== 'left' && dock !== 'right' || placement.y === 1)) {
      const pose = roam(now, roll < 0.45 && position.y === bounds.maxY);
      if (pose) return [pose];
    }
    if (quiet >= 180000) {
      session.idleAction = { pose: 'yawn', sleepAt: now + DWELL, until: session.nextIdle };
      return ['yawn'];
    }
    if (settings.skin === 'gemini-magician') {
      session.idleAction = { pose: 'idle-blink', until: now + BLINK };
      clearTimeout(blinkTimer);
      blinkTimer = setTimeout(paint, BLINK);
    } else {
      session.idleAction = { pose: 'idle-2', until: now + DWELL };
    }
    return [session.idleAction.pose];
  }

  async function decodeAsset(record) {
    const preload = new Image();
    preload.src = record.dataUrl;
    try {
      await preload.decode();
      return { ...record, srcUrl: record.dataUrl, ratio: preload.naturalWidth / preload.naturalHeight };
    } catch {
      // A host can allow blob: images while blocking data: in img-src.
    }
    if (life.signal.aborted) throw life.signal.reason;
    const bytes = Uint8Array.from(atob(record.dataUrl.slice('data:image/webp;base64,'.length)), (char) => char.charCodeAt(0));
    const blob = new Blob([bytes], { type: 'image/webp' });
    if (typeof URL.createObjectURL === 'function') {
      const image = new Image();
      let blobUrl;
      try {
        blobUrl = URL.createObjectURL(blob);
        objectUrls.add(blobUrl);
        image.src = blobUrl;
        await image.decode();
      } catch {
        if (objectUrls.delete(blobUrl)) URL.revokeObjectURL(blobUrl);
        blobUrl = undefined;
      }
      if (life.signal.aborted) throw life.signal.reason;
      if (blobUrl) return { ...record, srcUrl: blobUrl, ratio: image.naturalWidth / image.naturalHeight };
    }
    const bitmap = await createImageBitmap(blob);
    if (life.signal.aborted) {
      bitmap.close();
      throw life.signal.reason;
    }
    bitmaps.set(bitmap, bitmaps.size);
    return { ...record, bitmap, ratio: bitmap.width / bitmap.height };
  }

  function asset(skin, pose) {
    const key = `${skin}:${pose}`;
    if (!assets.has(key)) {
      const pending = api(`asset?${new URLSearchParams({ skin, pose })}`).then(decodeAsset)
        .catch((error) => {
          assets.delete(key);
          throw error;
        });
      assets.set(key, pending);
    }
    return assets.get(key);
  }

  function lanczosWeights(sourceSize, targetSize) {
    const scale = sourceSize / targetSize;
    const filterScale = Math.max(1, scale);
    const radius = 3 * filterScale;
    const sinc = (x) => x === 0 ? 1 : Math.sin(x) / x;
    return Array.from({ length: targetSize }, (_, index) => {
      const center = (index + 0.5) * scale - 0.5;
      const start = Math.max(0, Math.ceil(center - radius));
      const end = Math.min(sourceSize - 1, Math.floor(center + radius));
      const weights = [];
      let sum = 0;
      for (let sample = start; sample <= end; sample++) {
        const x = (sample - center) * Math.PI / filterScale;
        const weight = sinc(x) * sinc(x / 3);
        weights.push(weight);
        sum += weight;
      }
      return { start, weights: weights.map((weight) => weight / sum) };
    });
  }

  function downsampleLanczos(source, target) {
    const { width, height, data } = target;
    const horizontal = lanczosWeights(source.width, width);
    const vertical = lanczosWeights(source.height, height);
    const rows = new Float32Array(source.height * width * 4);
    const input = source.data;
    // Keep both passes in premultiplied RGBA so transparent RGB cannot darken edges.
    for (let y = 0; y < source.height; y++) {
      for (let x = 0; x < width; x++) {
        const { start, weights } = horizontal[x];
        let r = 0, g = 0, b = 0, a = 0;
        for (let i = 0, offset = (y * source.width + start) * 4; i < weights.length; i++, offset += 4) {
          const alpha = input[offset + 3] * weights[i];
          r += input[offset] * alpha;
          g += input[offset + 1] * alpha;
          b += input[offset + 2] * alpha;
          a += alpha;
        }
        const offset = (y * width + x) * 4;
        rows[offset] = r;
        rows[offset + 1] = g;
        rows[offset + 2] = b;
        rows[offset + 3] = a;
      }
    }
    for (let y = 0; y < height; y++) {
      const { start, weights } = vertical[y];
      for (let x = 0; x < width; x++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let i = 0, offset = (start * width + x) * 4; i < weights.length; i++, offset += width * 4) {
          const weight = weights[i];
          r += rows[offset] * weight;
          g += rows[offset + 1] * weight;
          b += rows[offset + 2] * weight;
          a += rows[offset + 3] * weight;
        }
        const offset = (y * width + x) * 4;
        data[offset + 3] = a;
        if (data[offset + 3]) {
          // ImageData's Uint8ClampedArray clamps after unpremultiplication.
          data[offset] = r / a;
          data[offset + 1] = g / a;
          data[offset + 2] = b / a;
        }
      }
    }
    return target;
  }

  function resampleBitmap(bitmap, width, height, ctx) {
    const key = `${bitmaps.get(bitmap)}:${width}x${height}`;
    const cached = resizedSprites.get(key);
    if (cached) {
      resizedSprites.delete(key);
      resizedSprites.set(key, cached);
      return cached;
    }
    const source = document.createElement('canvas');
    source.width = bitmap.width;
    source.height = bitmap.height;
    const sourceCtx = source.getContext('2d', { willReadFrequently: true });
    if (typeof sourceCtx?.getImageData !== 'function') return;
    sourceCtx.drawImage(bitmap, 0, 0);
    const pixels = sourceCtx.getImageData(0, 0, bitmap.width, bitmap.height);
    const resized = downsampleLanczos(pixels, ctx.createImageData(width, height));
    resizedSprites.set(key, resized);
    if (resizedSprites.size > 24) resizedSprites.delete(resizedSprites.keys().next().value);
    return resized;
  }

  function drawCanvas(panel, size, bitmap = panel.bitmap) {
    if (!bitmap) return;
    const dpr = devicePixelRatio();
    const targetHeight = Math.max(1, Math.round(size * dpr));
    const physHeight = bitmap.height ? Math.min(bitmap.height, targetHeight) : targetHeight;
    const physWidth = Math.max(1, Math.round(physHeight * panel.spriteRatio));
    const width = physWidth / dpr;
    const height = physHeight / dpr;
    const { canvas } = panel;
    canvas.style.setProperty('--hoshimi-pet-canvas-width', `${width}px`);
    canvas.style.setProperty('--hoshimi-pet-canvas-height', `${height}px`);
    if (bitmap !== panel.bitmap || canvas.width !== physWidth || canvas.height !== physHeight) {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable');
      canvas.width = physWidth;
      canvas.height = physHeight;
      const pixels = bitmap.height > physHeight && typeof ctx.createImageData === 'function'
        && typeof ctx.putImageData === 'function' && resampleBitmap(bitmap, physWidth, physHeight, ctx);
      if (pixels) {
        ctx.putImageData(pixels, 0, 0);
      } else {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, 0, 0, physWidth, physHeight);
      }
    }
    return { width, height };
  }

  function showSprite(panel, skin, pose, now) {
    const key = `${skin}:${pose}`;
    if (panel.requestKey === key && (!panel.retryAt || panel.retryAt > now)) return;
    panel.requestKey = key;
    panel.retryAt = 0;
    const attempt = ++panel.assetAttempt;
    void asset(skin, pose).then((record) => pose === 'pat' && record.resolvedPose !== 'pat' ? asset(skin, 'happy') : record)
      .then(({ srcUrl, bitmap, ratio }) => {
        if (life.signal.aborted || panel.assetAttempt !== attempt || !panel.stage.isConnected) return;
        panel.spriteRatio = ratio;
        if (bitmap) {
          drawCanvas(panel, panel.size, bitmap);
        } else if (panel.image.getAttribute('src') !== srcUrl) {
          panel.image.src = srcUrl;
        }
        panel.bitmap = bitmap;
        panel.image.hidden = Boolean(bitmap);
        panel.canvas.hidden = !bitmap;
        panel.pet.hidden = false;
        panel.pet.title = '点击摸摸头 · 按住拖拽 · 右键打开菜单';
        scheduleLayout();
        if (assetError) {
          assetError = '';
          syncCard();
        }
      }).catch(() => {
        if (life.signal.aborted || panel.assetAttempt !== attempt) return;
        panel.retryAt = performance.now() + 5000;
        panel.pet.title = '当前动作的素材暂时无法显示';
        if (panel.pet.hidden) {
          assetError = '未能加载桌宠素材，请检查本地 CrossPet 素材目录。';
          syncCard();
        }
      });
  }

  function paint() {
    if (!settings?.enabled || panel.stage.hidden) {
      paintFx();
      paintMulti();
      return;
    }
    const now = performance.now();
    if (multi && now - multi.updatedAt >= HOOK_FRESH) multi = undefined;
    const [pose, bubble = poseBubbles[pose] ?? '', side] = choosePose(panel, now);
    const movement = poseMotion[pose] ?? '';
    if (movement !== panel.bodyMotion) {
      if (panel.bodyMotion) panel.pet.classList.toggle(`${prefix}m-${panel.bodyMotion}`, false);
      if (movement) panel.pet.classList.toggle(`${prefix}m-${movement}`, true);
      panel.bodyMotion = movement;
    }
    if (panel.bubble.textContent !== bubble) panel.bubble.textContent = bubble;
    panel.bubble.hidden = !bubble || panel.pet.hidden || Boolean(menu);
    placePopup(panel.bubble);
    paintFx(pose);
    paintMulti(side, now);
    showSprite(panel, settings.skin, pose, now);
  }

  function teardown() {
    if (life.signal.aborted) return;
    life.abort();
    observer?.disconnect();
    resizeObserver?.disconnect();
    bus?.close();
    clearInterval(pollTimer);
    clearInterval(paintTimer);
    clearTimeout(scanTimer);
    clearTimeout(blinkTimer);
    stopMultiFlip();
    cancelAnimationFrame(layoutFrame);
    clearTravel();
    if (gesture) releaseDrag();
    closeMenu();
    panel.stage.remove();
    assets.clear();
    for (const url of objectUrls) URL.revokeObjectURL(url);
    objectUrls.clear();
    resizedSprites.clear();
    for (const bitmap of bitmaps.keys()) bitmap.close();
    bitmaps.clear();
    card?.remove();
    if (typeof __hoshimi_pet_remove_style__ === 'function') __hoshimi_pet_remove_style__();
    else document.getElementById(`${prefix}style`)?.remove();
    if (window.__hoshimi_pet_teardown__ === teardown) {
      delete window.__hoshimi_pet_teardown__;
      delete window.__hoshimi_pet_installation__;
      delete window.__HOSHIMI_PET_API_BASE__;
    }
  }

  const panel = createPet();
  window.__hoshimi_pet_teardown__ = teardown;
  resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(scheduleLayout) : null;
  observer = new MutationObserver((records) => {
    if (records.some((record) => !owned(record.target)
        && (record.type !== 'childList' || [...record.addedNodes, ...record.removedNodes].some((node) => !owned(node))))) {
      scheduleScan();
      scheduleLayout();
    }
  });
  observer.observe(document.body, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ['id', 'class', 'hidden', 'inert', 'role', 'aria-label', 'aria-labelledby', 'aria-hidden', 'aria-selected',
      'data-cascade-id', 'placeholder', 'style', 'type'],
  });
  listen(window, 'resize', scheduleLayout);
  listen(window, 'scroll', scheduleLayout, { capture: true, passive: true });
  listen(window, 'hashchange', scheduleScan);
  listen(window, 'popstate', scheduleScan);
  listen(motion, 'change', () => {
    if (motion.matches) stopTravel(true);
    paint();
  });
  listen(document, 'focusin', scheduleLayout);
  listen(document, 'focusout', scheduleLayout);
  listen(document, 'visibilitychange', paint);
  if (bus) listen(bus, 'message', ({ data }) => { if (data === 'changed') void poll(); });
  listen(document, 'input', ({ target }) => {
    if (card?.contains(target) && target.matches(`.${prefix}range-input`)) previewRange(target);
  });
  listen(document, 'change', ({ target }) => {
    if (!card?.contains(target)) return;
    if (target.matches(`.${prefix}toggle`)) void changeSettings({ [target.value]: target.checked });
    else if (target.matches(`.${prefix}skin-input`) && target.checked) void changeSettings({ skin: target.value });
    else if (target.matches(`.${prefix}range-input`)) {
      const field = previewRange(target);
      pendingRanges[field] = previews[field] = editingControls.get(field);
      editingControls.delete(field);
      if (rangePointer?.field === field) rangePointer = undefined;
      saveRanges();
    }
  });
  listen(document, 'contextmenu', (event) => {
    if (!panel.pet.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    openMenu();
  }, { capture: true });
  listen(document, 'pointerdown', (event) => {
    if (event.button === 0 && event.isPrimary !== false && card?.contains(event.target)
        && event.target.matches(`.${prefix}range-input`)) {
      rangePointer = { id: event.pointerId, field: previewRange(event.target) };
    }
    if (panel.pet.contains(event.target)) beginDrag(event);
    else if (menu && !menu.contains(event.target)) closeMenu();
  }, { capture: true });
  listen(document, 'pointermove', moveDrag, { capture: true });
  listen(document, 'pointerup', (event) => {
    finishRangePointer(event);
    finishDrag(event);
  }, { capture: true });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    listen(document, type, (event) => {
      finishRangePointer(event);
      cancelDrag(event);
    }, { capture: true });
  }
  listen(document, 'click', (event) => {
    if (panel.pet.contains(event.target)) {
      // Pointer taps are resolved on pointerup; keyboard and assistive clicks have no click count.
      if (event.detail === 0 && !gesture) {
        closeMenu();
        pat(panel);
      }
    } else if (menu?.contains(event.target)) {
      const button = event.target.closest(`.${prefix}menu-button`);
      const choice = !button?.disabled && button?.value;
      if (!choice) return;
      closeMenu(choice !== 'hide');
      if (choice === 'pat') pat(panel);
      else if (choice === 'hide') void changeSettings({ enabled: false });
      else if (choice === 'ground' || choice === 'composer') returnToDock(choice);
      else if (choice === 'roam') void changeSettings({ roam: !settings.roam });
      else void changeSettings({ skin: choice });
    }
  });
  listen(window, 'keydown', (event) => {
    if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey
        && !event.isComposing && (event.code === 'KeyP' || event.key.toLowerCase() === 'p')) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && settings) void changeSettings({ enabled: !settings.enabled });
      return;
    }
    if ((event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))
        && event.target instanceof Element && panel.pet.contains(event.target)) {
      event.preventDefault();
      openMenu();
      return;
    }
    if (!menu) return;
    if (event.key === 'Tab') {
      closeMenu(true);
      return;
    }
    if (!['Escape', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') return closeMenu(true);
    const buttons = [...menu.querySelectorAll('button')].filter((button) => !button.disabled);
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus({ preventScroll: true });
  }, { capture: true });

  scan();
  if (!polling) void poll();
  pollTimer = setInterval(() => { scheduleScan(); if (!polling) void poll(); }, 900);
  paintTimer = setInterval(paint, 140);
})();
