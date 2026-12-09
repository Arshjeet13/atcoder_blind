const store = chrome.storage.local;
const $ = (id) => document.getElementById(id);
const DEFAULTS = { username: '', letters: ['D', 'E', 'F'], timerMin: 75, sheetUrl: '' };
const SHEET_PREFIX = 'https://script.google.com/macros/s/';

function msg(text, ok) {
  $('msg').textContent = text || '';
  $('msg').className = ok ? 'ok' : '';
}

async function render() {
  const st = await store.get(['settings', 'detectedUser', 'active', 'history', 'records', 'sheetStatus']);
  const s = { ...DEFAULTS, ...st.settings };
  $('username').value = s.username || st.detectedUser || '';
  for (const cb of document.querySelectorAll('.letter')) cb.checked = s.letters.includes(cb.value);
  $('timerMin').value = s.timerMin;
  $('sheetUrl').value = s.sheetUrl;
  const waiting = AB.unsynced(st.records || {}).length;
  const ss = st.sheetStatus;
  $('sheet').textContent = !s.sheetUrl ? ''
    : ss?.error ? `Sheet upload failed (${ss.error}). ${waiting} waiting; it retries on the next AC or note edit, or when you re-save the URL.`
    : waiting ? `${waiting} solved problem(s) waiting to upload to the sheet.`
    : ss ? `Sheet up to date (${new Date(ss.at).toLocaleString()}).` : '';
  $('idle').hidden = !!st.active;
  $('busy').hidden = !st.active;
  const h = st.history;
  $('history').textContent = h && h.complete
    ? `History for ${h.user}: ${h.solved.length} AC problems, updated ${new Date(h.lastRefresh).toLocaleString()}.`
    : 'History not loaded yet (loads on first "Next").';
}

async function saveSettings() {
  const { settings } = await store.get('settings');
  const letters = [...document.querySelectorAll('.letter')].filter((c) => c.checked).map((c) => c.value);
  const timerMin = Math.max(0, Math.floor(Number($('timerMin').value) || 0));
  let sheetUrl = $('sheetUrl').value.trim();
  if (sheetUrl && !sheetUrl.startsWith(SHEET_PREFIX)) {
    msg(`The sheet URL should start with ${SHEET_PREFIX}`);
    sheetUrl = '';
  }
  await store.set({
    settings: {
      ...DEFAULTS, ...settings,
      username: $('username').value.trim(), letters, timerMin, sheetUrl,
    },
  });
}

for (const el of document.querySelectorAll('fieldset input')) el.addEventListener('change', async () => {
  await saveSettings();
  if (el.id !== 'sheetUrl') return;
  const { settings } = await store.get('settings');
  if (!settings.sheetUrl) return render();
  $('sheet').textContent = 'Uploading solved problems…';
  await chrome.runtime.sendMessage({ type: 'syncSheet' });
  render();
});

$('next').onclick = async () => {
  const letters = [...document.querySelectorAll('.letter')].filter((c) => c.checked);
  if (!letters.length) return msg('Pick at least one letter.');
  await saveSettings();
  msg('Loading (first run fetches your whole history, this can take a while)…', true);
  $('next').disabled = true;
  const res = await chrome.runtime.sendMessage({ type: 'next' });
  $('next').disabled = false;
  if (res?.error) msg(res.error);
  else window.close();
};

const problemUrl = (a) => `https://atcoder.jp/contests/${a.contest}/tasks/${a.problemId}`;

$('return').onclick = async () => {
  const { active } = await store.get('active');
  if (active) await chrome.tabs.create({ url: problemUrl(active) });
  window.close();
};

$('giveup').onclick = async () => {
  const { active } = await store.get('active');
  if (!active) return render();
  const res = await chrome.runtime.sendMessage({ type: 'reveal', problemId: active.problemId, outcome: 'gave up' });
  if (res?.error) return msg(res.error);
  await chrome.tabs.create({ url: problemUrl(active) });
  window.close();
};

$('export').onclick = async () => {
  const { records = {}, models } = await store.get(['records', 'models']);
  for (const r of Object.values(records)) r.difficulty ??= models?.diff[r.id] ?? null;
  if (!Object.keys(records).length) return msg('No notes yet.');
  const blob = new Blob([AB.toMarkdown(records)], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `atcoder-blind-notes-${new Date().toISOString().slice(0, 10)}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};

render();
