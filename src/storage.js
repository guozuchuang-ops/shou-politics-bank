// Local persistence + compressed sync code (deflate-raw + base64url, with plain fallback)

const STORAGE_KEY = 'spb_state_v1';
const THEME_KEY = 'spb_theme';
const FONT_KEY = 'spb_font_size';

function defaultState() {
  return {
    // key: `${subject}:${id}` -> { ok: boolean, ans: string, ts: number }
    answered: {},
    // key: `${subject}:${id}` -> { count: number, lastAns: string, ts: number }
    wrong: {},
    // key: `${subject}:${id}` -> number (timestamp)
    favorites: {},
    // key: subject code -> number (last index in sequential all mode)
    lastPos: {},
    // last session metadata
    lastSession: null,
    prefs: {
      autoNext: true,
      removeWrongOnCorrect: true,
    },
  };
}

let state = loadState();
const listeners = new Set();

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    return {
      ...defaultState(),
      ...parsed,
      prefs: { ...defaultState().prefs, ...(parsed.prefs || {}) },
    };
  } catch {
    return defaultState();
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
  listeners.forEach((fn) => fn(state));
}

export function getState() {
  return state;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function qKey(subject, id) {
  return `${subject}:${id}`;
}

export function recordAnswer(subject, id, userAns, isCorrect) {
  const key = qKey(subject, id);
  const now = Date.now();
  state.answered[key] = { ok: isCorrect, ans: userAns, ts: now };
  if (!isCorrect) {
    const prev = state.wrong[key];
    state.wrong[key] = {
      count: (prev?.count || 0) + 1,
      lastAns: userAns,
      ts: now,
    };
  } else if (state.prefs.removeWrongOnCorrect && state.wrong[key]) {
    delete state.wrong[key];
  }
  saveState();
}

export function toggleFavorite(subject, id) {
  const key = qKey(subject, id);
  if (state.favorites[key]) {
    delete state.favorites[key];
  } else {
    state.favorites[key] = Date.now();
  }
  saveState();
  return !!state.favorites[key];
}

export function isFavorite(subject, id) {
  return !!state.favorites[qKey(subject, id)];
}

export function removeWrong(subject, id) {
  const key = qKey(subject, id);
  if (state.wrong[key]) {
    delete state.wrong[key];
    saveState();
  }
}

export function clearWrong(subjectFilter = null) {
  if (!subjectFilter) {
    state.wrong = {};
  } else {
    const prefix = `${subjectFilter}:`;
    Object.keys(state.wrong).forEach((k) => {
      if (k.startsWith(prefix)) delete state.wrong[k];
    });
  }
  saveState();
}

export function clearFavorites(subjectFilter = null) {
  if (!subjectFilter) {
    state.favorites = {};
  } else {
    const prefix = `${subjectFilter}:`;
    Object.keys(state.favorites).forEach((k) => {
      if (k.startsWith(prefix)) delete state.favorites[k];
    });
  }
  saveState();
}

export function clearSubjectProgress(subject) {
  const prefix = `${subject}:`;
  Object.keys(state.answered).forEach((k) => {
    if (k.startsWith(prefix)) delete state.answered[k];
  });
  delete state.lastPos[subject];
  saveState();
}

export function setLastPos(subject, index) {
  state.lastPos[subject] = index;
  saveState();
}

export function setLastSession(meta) {
  state.lastSession = meta;
  saveState();
}

export function setPref(key, value) {
  state.prefs[key] = value;
  saveState();
}

// Theme & font size
export function getTheme() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

export function toggleTheme() {
  const next = getTheme() === 'dark' ? 'light' : 'dark';
  if (next === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {}
  return next;
}

export function getFontSize() {
  return document.documentElement.getAttribute('data-font') || 'md';
}

export function cycleFontSize() {
  const order = ['sm', 'md', 'lg'];
  const cur = getFontSize();
  const next = order[(order.indexOf(cur) + 1) % order.length];
  document.documentElement.setAttribute('data-font', next);
  try {
    localStorage.setItem(FONT_KEY, next);
  } catch {}
  return next;
}

// Stats helpers
export function getGlobalStats() {
  const answeredKeys = Object.keys(state.answered);
  let correct = 0;
  for (const k of answeredKeys) {
    if (state.answered[k].ok) correct++;
  }
  return {
    answeredCount: answeredKeys.length,
    correctCount: correct,
    accuracy: answeredKeys.length ? Math.round((correct / answeredKeys.length) * 100) : 0,
    wrongCount: Object.keys(state.wrong).length,
    favCount: Object.keys(state.favorites).length,
  };
}

export function getSubjectStats(subject) {
  const prefix = `${subject}:`;
  let answered = 0;
  let correct = 0;
  let wrong = 0;
  let fav = 0;
  for (const k of Object.keys(state.answered)) {
    if (k.startsWith(prefix)) {
      answered++;
      if (state.answered[k].ok) correct++;
    }
  }
  for (const k of Object.keys(state.wrong)) {
    if (k.startsWith(prefix)) wrong++;
  }
  for (const k of Object.keys(state.favorites)) {
    if (k.startsWith(prefix)) fav++;
  }
  return { answered, correct, wrong, fav };
}

// Sync code helpers: compact JSON -> deflate-raw -> base64url (prefix SPB1:)
function bytesToBase64Url(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function compressText(text) {
  const raw = new TextEncoder().encode(text);
  if (typeof CompressionStream !== 'undefined') {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(raw);
    writer.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    return 'SPB1:' + bytesToBase64Url(new Uint8Array(buf));
  }
  return 'SPB0:' + bytesToBase64Url(raw);
}

async function decompressText(code) {
  const trimmed = code.trim();
  if (trimmed.startsWith('SPB1:')) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前浏览器不支持解压同步码，请改用 JSON 导入');
    }
    const bytes = base64UrlToBytes(trimmed.slice(5));
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(ds.readable).arrayBuffer();
    return new TextDecoder().decode(buf);
  }
  if (trimmed.startsWith('SPB0:')) {
    const bytes = base64UrlToBytes(trimmed.slice(5));
    return new TextDecoder().decode(bytes);
  }
  // Also allow raw JSON string directly
  if (trimmed.startsWith('{')) return trimmed;
  throw new Error('无效的同步码格式（需以 SPB1: 开头或为有效 JSON）');
}

export async function exportSyncCode() {
  const payload = {
    v: 1,
    t: Date.now(),
    a: Object.entries(state.answered).map(([k, v]) => [k, v.ok ? 1 : 0, v.ans]),
    w: Object.entries(state.wrong).map(([k, v]) => [k, v.count, v.lastAns]),
    f: Object.keys(state.favorites),
  };
  return compressText(JSON.stringify(payload));
}

export function exportJsonString() {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      answered: state.answered,
      wrong: state.wrong,
      favorites: state.favorites,
    },
    null,
    2
  );
}

export async function importSyncData(input) {
  const text = await decompressText(input);
  const data = JSON.parse(text);
  const now = Date.now();
  let addedAnswered = 0;
  let addedWrong = 0;
  let addedFav = 0;

  if (data.v === 1 && Array.isArray(data.a)) {
    for (const [k, ok, ans] of data.a) {
      if (!state.answered[k]) addedAnswered++;
      state.answered[k] = { ok: !!ok, ans: ans || '', ts: now };
    }
    for (const [k, count, lastAns] of data.w || []) {
      if (!state.wrong[k]) addedWrong++;
      const cur = state.wrong[k];
      state.wrong[k] = {
        count: Math.max(cur?.count || 0, count || 1),
        lastAns: lastAns || cur?.lastAns || '',
        ts: now,
      };
    }
    for (const k of data.f || []) {
      if (!state.favorites[k]) {
        state.favorites[k] = now;
        addedFav++;
      }
    }
  } else if (data.answered || data.wrong || data.favorites) {
    for (const [k, v] of Object.entries(data.answered || {})) {
      if (!state.answered[k]) addedAnswered++;
      state.answered[k] = v;
    }
    for (const [k, v] of Object.entries(data.wrong || {})) {
      if (!state.wrong[k]) addedWrong++;
      state.wrong[k] = v;
    }
    for (const [k, v] of Object.entries(data.favorites || {})) {
      if (!state.favorites[k]) addedFav++;
      state.favorites[k] = v;
    }
  } else {
    throw new Error('同步数据内容无法识别');
  }

  saveState();
  return { addedAnswered, addedWrong, addedFav };
}
