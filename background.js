// Service worker: all kenkoooo fetches, problem selection, reveal.
importScripts('lib/core.js');

const K = 'https://kenkoooo.com/atcoder';
const DEFAULT_SETTINGS = { username: '', letters: ['D', 'E', 'F'], timerMin: 75, sheetUrl: '' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// kenkoooo can add rows or finalize results late, so each refresh re-reads a little overlap.
const OVERLAP_SEC = 2 * 24 * 60 * 60;
const throttle = AB.makeThrottle(1100, () => Date.now(), sleep);

function kfetch(url) {
  return throttle(async () => {
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`kenkoooo returned HTTP ${res.status}`);
    return res.json();
  });
}

const get = (keys) => chrome.storage.local.get(keys);
const set = (obj) => chrome.storage.local.set(obj);

async function getSettings() {
  const { settings } = await get('settings');
  return { ...DEFAULT_SETTINGS, ...settings };
}

async function getPool() {
  const { poolAG: pool } = await get('poolAG');
  if (pool && Date.now() - pool.fetchedAt < AB.DAY_MS) return pool.ids;
  try {
    const ids = AB.buildPool(await kfetch(`${K}/resources/contests.json`), Date.now());
    await set({ poolAG: { fetchedAt: Date.now(), ids } });
    return ids;
  } catch (e) {
    if (pool) return pool.ids;
    throw new Error(`Could not load the contest list from kenkoooo: ${e.message}`);
  }
}

// Returns the set of problem ids the user has AC'd, per kenkoooo.
async function getSolved(user) {
  let { history } = await get('history');
  if (!history || history.user !== user) history = { user, solved: [], nextFrom: 0, complete: false, lastRefresh: 0 };
  if (history.complete && Date.now() - history.lastRefresh < AB.DAY_MS) return history.solved;

  const base = new Set(history.solved);
  const save = (ac, last, complete) => {
    for (const id of ac) base.add(id);
    history = { ...history, solved: [...base], nextFrom: last, complete: history.complete || complete };
    if (complete) history.lastRefresh = Date.now();
    return set({ history });
  };
  try {
    const page = (from) =>
      kfetch(`${K}/atcoder-api/v3/user/submissions?user=${encodeURIComponent(user)}&from_second=${from}`);
    const res = await AB.fetchHistory(page, Math.max(0, history.nextFrom - OVERLAP_SEC), (ac, last) => save(ac, last, false));
    if (res.last === 0) throw new Error(`no submissions found for "${user}", check the username`);
    await save(res.solved, Math.max(res.last, history.nextFrom), true);
    return history.solved;
  } catch (e) {
    if (history.complete) return history.solved; // stale but usable
    throw new Error(`Could not load your submission history from kenkoooo (${e.message}). ` +
      'Not serving a problem you may already have solved.');
  }
}

async function getDifficulty(id) {
  let { models } = await get('models');
  if (!models || Date.now() - models.fetchedAt >= AB.DAY_MS) {
    try {
      const all = await kfetch(`${K}/resources/problem-models.json`);
      const diff = {};
      for (const [pid, m] of Object.entries(all)) {
        if (/^abc\d{3}_[a-z]$/.test(pid) && typeof m.difficulty === 'number') diff[pid] = AB.clipDifficulty(m.difficulty);
      }
      models = { fetchedAt: Date.now(), diff };
      await set({ models });
    } catch (e) {
      if (!models) return null;
    }
  }
  return models.diff[id] ?? null;
}

let nextInFlight = null;

async function nextProblem() {
  const { active, detectedUser, records = {} } = await get(['active', 'detectedUser', 'records']);
  if (active) return { error: 'A blind problem is already active.' };
  const settings = await getSettings();
  const user = settings.username || detectedUser;
  if (!user) return { error: 'Set your AtCoder username first (or open atcoder.jp while logged in).' };

  const pool = await getPool();
  const solved = new Set(await getSolved(user));
  const givenUp = new Set();
  for (const r of Object.values(records)) (r.outcome === 'solved' ? solved : givenUp).add(r.id);
  const id = AB.pickProblem(pool, settings.letters, solved, givenUp, Math.random);
  if (!id) return { error: 'No unsolved problems left for the selected letters.' };

  const p = AB.parseProblemId(id);
  const now = Date.now();
  await set({
    active: { problemId: id, contest: p.contest, letter: p.letter, openedAt: now, timerMin: settings.timerMin, points: null },
    lastReveal: null,
  });
  await chrome.tabs.create({ url: `https://atcoder.jp/contests/${p.contest}/tasks/${id}` });
  getDifficulty(id).catch(() => {}); // warm the cache for the reveal
  return { ok: true };
}

async function reveal({ problemId, outcome, endedAt }) {
  const { active, records = {} } = await get(['active', 'records']);
  if (!active || active.problemId !== problemId) return { error: 'That problem is not active.' };
  const difficulty = await getDifficulty(active.problemId).catch(() => null);
  const record = {
    id: active.problemId, contest: active.contest, letter: active.letter, points: active.points,
    difficulty, openedAt: active.openedAt, endedAt: endedAt || Date.now(), outcome,
    note: records[active.problemId]?.note || '',
  };
  records[record.id] = record;
  await set({ records, active: null, lastReveal: record.id });
  if (outcome === 'solved') syncSheet();
  return { ok: true, record };
}

// ---- Google Sheet ----
// Sends every solved record whose note changed since its last upload. One sync at a time;
// a request that arrives mid-sync makes it run once more afterwards.
let syncing = null;
let syncAgain = false;
function syncSheet() {
  if (syncing) {
    syncAgain = true;
    return syncing;
  }
  syncing = (async () => {
    do {
      syncAgain = false;
      await syncOnce();
    } while (syncAgain);
  })().finally(() => (syncing = null));
  return syncing;
}

async function syncOnce() {
  const { sheetUrl } = await getSettings();
  if (!sheetUrl) return;
  const { records = {} } = await get('records');
  for (const r of AB.unsynced(records)) {
    const row = AB.sheetRow(r);
    try {
      const res = await fetch(sheetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(row),
        signal: AbortSignal.timeout(30000),
      });
      const text = await res.text();
      if (!res.ok || text.trim() !== 'ok') throw new Error(res.ok ? 'unexpected reply (check the deployment access is "Anyone")' : `HTTP ${res.status}`);
    } catch (e) {
      await set({ sheetStatus: { error: e.message, at: Date.now() } });
      return;
    }
    const fresh = (await get('records')).records || {};
    if (fresh[r.id]) {
      fresh[r.id].sheetNote = r.note || '';
      await set({ records: fresh });
    }
  }
  await set({ sheetStatus: { at: Date.now() } });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handlers = {
    next: () => (nextInFlight ||= nextProblem().finally(() => (nextInFlight = null))),
    reveal: () => reveal(msg),
    syncSheet: () => syncSheet().then(() => ({ ok: true })),
  };
  const h = handlers[msg.type];
  if (!h) return false;
  h().then(sendResponse, (e) => sendResponse({ error: e.message }));
  return true;
});
