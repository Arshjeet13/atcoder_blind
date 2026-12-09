// Content script for atcoder.jp, runs at document_start. lib/core.js is loaded first.
(() => {
  const store = chrome.storage.local;
  const onReady = (fn) =>
    document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fn, { once: true }) : fn();

  onReady(detectUser);

  const cm = /^\/contests\/(abc\d{3})(\/.*)?$/.exec(location.pathname);
  if (!cm) return;
  const contest = cm[1];
  const sub = (cm[2] || '').replace(/\/$/, '');
  const html = document.documentElement;

  // Keep the page invisible until we know whether this contest has a blind problem.
  const veil = document.createElement('style');
  veil.textContent = 'html{visibility:hidden!important}';
  html.appendChild(veil);
  const unveil = () => veil.remove();

  // Task pages: strip "X - " from the tab title as soon as <title> appears; undone below if not needed.
  let origTitle = null;
  const titleObs = /^\/tasks\/[^/]+$/.test(sub)
    ? new MutationObserver(() => {
        const t = document.querySelector('title');
        if (t && /^\s*[A-Z] - /.test(t.textContent)) {
          origTitle ??= t.textContent;
          t.textContent = t.textContent.replace(/^\s*[A-Z] - /, '');
        }
      })
    : null;
  titleObs?.observe(html, { childList: true, subtree: true, characterData: true });
  const restoreTitle = () => {
    titleObs?.disconnect();
    if (origTitle !== null) document.title = origTitle;
  };

  store.get(['active', 'lastReveal', 'records']).then(
    (st) => {
      try {
        run(st);
      } catch (e) {
        console.error('[atcoder-blind]', e);
        unveil();
      }
    },
    () => unveil()
  );

  function run(st) {
    const a = st.active && st.active.contest === contest ? st.active : null;
    const rec = st.lastReveal && st.records?.[st.lastReveal];
    if (!a) {
      restoreTitle();
      unveil();
      if (rec && rec.contest === contest) onReady(() => showBanner(rec));
      return;
    }
    const P = a.problemId;
    const L = a.letter;
    const realUrl = `/contests/${contest}/tasks/${P}`;
    const params = new URLSearchParams(location.search);

    if (sub === '/tasks' && params.get('blind') === '1') {
      const lang = params.get('lang');
      location.replace(realUrl + (lang ? `?lang=${encodeURIComponent(lang)}` : ''));
      return; // stay veiled while redirecting
    }

    const isProblem = sub === `/tasks/${P}`;
    if (!isProblem) restoreTitle();

    // Editorial lock: hide editorial and Discuss (Codeforces) links, cover editorial pages.
    const lockStyle = document.createElement('style');
    lockStyle.textContent =
      `html.ab-lock a[href*="/contests/${contest}/editorial"],` +
      'html.ab-lock a[href*="codeforces.com"],html.ab-lock #contest-nav-tabs a:has(.glyphicon-comment),' +
      `html.ab-lock a[href*="/contests/${contest}/tasks/"][href*="/editorial"]{display:none!important}`;
    html.appendChild(lockStyle);
    const locked = () => {
      const end = timerEnd(a);
      return end === null || Date.now() < end;
    };
    const isEditorial = /^\/editorial(\/|$)/.test(sub) || /^\/tasks\/[^/]+\/editorial$/.test(sub);
    if (locked()) {
      html.classList.add('ab-lock');
      if (isEditorial) html.classList.add('ab-edlock');
    }

    // Leave the blind pages once the problem is revealed (from any tab or the popup).
    store.onChanged.addListener((ch) => {
      if (ch.active && !ch.active.newValue) {
        if (isProblem) location.replace(realUrl);
        else location.reload();
      }
    });

    onReady(() => {
      try {
        if (isEditorial) insertLockMessage(a);
        rewriteLinks(P);
        if (isProblem) cleanProblemPage(a);
        else if (sub === '/tasks') cleanTasksPage();
        else if (sub === '/submit') cleanSubmitPage(a);
        else if (/^\/submissions\/\d+$/.test(sub)) cleanSubmissionDetail(a);
        else if (sub.startsWith('/submissions')) cleanSubmissionsList();
        if (sub === '/submissions/me') checkNow(a);
        if (isProblem) showWidget(a);
      } finally {
        unveil();
      }
      setInterval(() => {
        if (!locked()) html.classList.remove('ab-lock', 'ab-edlock');
        updateWidget(a);
      }, 1000);
    });
  }

  function timerEnd(a) {
    return a.timerMin > 0 ? a.openedAt + a.timerMin * 60000 : null;
  }

  // Links to the blind problem show a neutral URL; it redirects back to the problem.
  function rewriteLinks(P) {
    for (const el of document.querySelectorAll('a[href]')) {
      if (el.host !== location.host) continue;
      const q = new URL(el.href).searchParams;
      if (el.pathname === `/contests/${contest}/submit` && q.get('taskScreenName') === P) {
        el.setAttribute('href', `/contests/${contest}/submit`); // the blind problem is preselected there
      }
      if (el.pathname !== `/contests/${contest}/tasks/${P}`) continue;
      const lang = q.get('lang');
      el.dataset.abBlind = '1';
      el.setAttribute('href', `/contests/${contest}/tasks?blind=1` + (lang ? `&lang=${encodeURIComponent(lang)}` : ''));
    }
  }

  function cleanProblemPage(a) {
    document.title = AB.stripLetter(document.title, a.letter);
    const h = document.querySelector('#main-container span.h2');
    if (h) {
      for (const n of h.childNodes) {
        if (n.nodeType === Node.TEXT_NODE) n.textContent = AB.stripLetter(n.textContent, a.letter);
      }
      // Could not clean it: hide the heading rather than show the letter.
      if (/^\s*[A-Z] - /.test(h.textContent)) h.style.display = 'none';
    }
    let points = null;
    for (const p of document.querySelectorAll('#task-statement p')) {
      if (!AB.isScoreLine(p.textContent)) continue;
      p.classList.add('ab-hidden');
      // After KaTeX has run, the plain number is only in <annotation>.
      const m = /\d+/.exec((p.querySelector('annotation') || p).textContent);
      if (m) points ??= Number(m[0]);
    }
    if (points !== null && a.points == null) {
      store.get('active').then(({ active }) => {
        if (active && active.problemId === a.problemId) store.set({ active: { ...active, points } });
      });
    }
    neutralUrl('/tasks?blind=1'); // redirects back here on reload
  }

  // Swap the visible URL once AtCoder's own DOMContentLoaded handlers have run.
  function neutralUrl(rest) {
    setTimeout(() => history.replaceState(history.state, '', `/contests/${contest}${rest}`), 0);
  }

  function cleanTasksPage() {
    for (const table of document.querySelectorAll('#main-container table')) {
      if (!table.querySelector('a[href*="/tasks/"]')) continue;
      let found = false;
      for (const tr of table.querySelectorAll('tbody tr')) {
        const mine = !!tr.querySelector('a[data-ab-blind]');
        found ||= mine;
        if (!mine) tr.classList.add('ab-hidden');
      }
      for (const tr of table.querySelectorAll('tr')) tr.cells[0]?.classList.add('ab-hidden');
      if (!found) table.classList.add('ab-hidden');
    }
  }

  // Leave the blind problem as the only option. A fresh <option> is used because select2 caches
  // the old text; the change event makes AtCoder show that task's language list.
  function cleanSubmitPage(a) {
    const select = document.querySelector('#select-task');
    if (!select) return;
    const old = [...select.options].find((o) => o.value === a.problemId);
    if (!old) {
      select.closest('.form-group').classList.add('ab-hidden');
      return;
    }
    select.replaceChildren(new Option(AB.stripLetter(old.text.trim(), a.letter), a.problemId, true, true));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    neutralUrl('/submit');
  }

  // Letters are removed from every row: seeing only D and F lettered would give away E.
  function cleanSubmissionsList() {
    document.querySelector('form.form-filter #select-task')?.closest('.form-group').classList.add('ab-hidden');
    for (const table of document.querySelectorAll('#main-container table')) {
      const score = table.querySelector('td.submission-score');
      if (!score) continue;
      for (const tr of table.rows) tr.cells[score.cellIndex]?.classList.add('ab-hidden');
      for (const link of table.querySelectorAll('a[href*="/tasks"]')) {
        link.textContent = link.textContent.replace(/^\s*[A-Z][a-z]? - /, '');
      }
    }
  }

  function cleanSubmissionDetail(a) {
    const link = document.querySelector('#main-container table a[data-ab-blind]');
    if (!link) return; // a submission for another problem
    link.textContent = AB.stripLetter(link.textContent, a.letter);
    // "Score" / "得点" and "Score / Max Score" / "得点 / 配点"
    for (const tr of document.querySelectorAll('#main-container table tr')) {
      if (/^\s*(Score|得点)/.test(tr.cells[0]?.textContent)) tr.classList.add('ab-hidden');
    }
  }

  function insertLockMessage(a) {
    const div = document.createElement('div');
    div.className = 'ab-lockmsg';
    const end = timerEnd(a);
    div.textContent = end
      ? `Editorial locked until the thinking timer ends (${new Date(end).toLocaleTimeString()}) or you reveal the problem.`
      : 'Editorial locked until you reveal the problem.';
    document.body.prepend(div);
  }

  // ---- timer widget ----
  let widget = null;

  function showWidget(a) {
    widget = document.createElement('div');
    widget.className = 'ab-widget';
    widget.innerHTML =
      '<span class="ab-time"></span> <button class="ab-check">Check now</button> ' +
      '<button class="ab-giveup">Give up and reveal</button> <span class="ab-status"></span>';
    const giveUp = widget.querySelector('.ab-giveup');
    giveUp.onclick = () => {
      if (giveUp.dataset.armed) {
        chrome.runtime.sendMessage({ type: 'reveal', problemId: a.problemId, outcome: 'gave up' });
        return;
      }
      giveUp.dataset.armed = '1';
      giveUp.textContent = 'Click again to give up';
      setTimeout(() => {
        delete giveUp.dataset.armed;
        giveUp.textContent = 'Give up and reveal';
      }, 4000);
    };
    widget.querySelector('.ab-check').onclick = () => checkNow(a);
    document.body.appendChild(widget);
    updateWidget(a);
  }

  function updateWidget(a) {
    if (!widget) return;
    const now = Date.now();
    const end = timerEnd(a);
    const elapsed = AB.formatDuration(now - a.openedAt);
    widget.querySelector('.ab-time').textContent =
      end === null ? `⏱ ${elapsed}` : now < end ? `⏱ ${AB.formatDuration(end - now)} left` : `⏱ time's up · ${elapsed}`;
  }

  function setStatus(text) {
    const s = widget?.querySelector('.ab-status');
    if (s) s.textContent = text;
  }

  // ---- AC detection ----
  let checking = false;

  // Checks my submissions once, then every 3 seconds while one is still being judged.
  async function checkNow(a) {
    if (checking) return;
    checking = true;
    setStatus('checking…');
    try {
      for (;;) {
        const r = AB.judgeRows(await fetchMyRows(a.problemId), a.openedAt);
        if (r.acAt !== null) {
          setStatus('AC!');
          // Clearing the active problem reloads this page, which then shows the banner.
          await chrome.runtime.sendMessage({ type: 'reveal', problemId: a.problemId, outcome: 'solved', endedAt: r.acAt });
          return;
        }
        if (!r.judging) {
          setStatus(r.count ? 'no AC yet' : 'no submissions yet');
          return;
        }
        setStatus('judging…');
        await new Promise((done) => setTimeout(done, 3000));
      }
    } catch (e) {
      console.error('[atcoder-blind]', e);
      setStatus(`check failed: ${e.message}`);
    } finally {
      checking = false;
    }
  }

  // Uses the fetched HTML, not the live page: AtCoder rewrites the times there to local time.
  async function fetchMyRows(P) {
    const res = await fetch(`/contests/${contest}/submissions/me?f.Task=${P}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (new URL(res.url).pathname === '/login') throw new Error('not logged in');
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    return [...doc.querySelectorAll('#main-container table tbody tr')]
      .filter((tr) => tr.querySelector(`a[href="/contests/${contest}/tasks/${P}"]`))
      .map((tr) => ({
        timeMs: AB.parseAtcoderTime(tr.querySelector('time')?.textContent),
        judging: !!tr.querySelector('.waiting-judge'),
        ac: !tr.querySelector('.waiting-judge') &&
          [...tr.querySelectorAll('span.label')].some((s) => s.textContent.trim() === 'AC'),
      }));
  }

  // ---- reveal banner ----
  function showBanner(rec) {
    const box = document.createElement('div');
    box.className = 'ab-banner';
    const head = document.createElement('div');
    const diff = rec.difficulty == null ? 'not available yet' : rec.difficulty;
    const parts = [
      rec.outcome === 'solved' ? 'Solved (AC)' : 'Gave up',
      `Letter ${rec.letter}`,
      `${rec.points ?? '?'} points`,
      `difficulty ${diff}`,
      `time ${AB.formatDuration(rec.endedAt - rec.openedAt)}`,
    ];
    head.textContent = parts.join(' · ') + ' · ';
    const link = document.createElement('a');
    link.href = `/contests/${rec.contest}`;
    link.textContent = rec.contest;
    head.appendChild(link);
    const close = document.createElement('button');
    close.className = 'ab-close';
    close.textContent = '×';
    close.title = 'Dismiss';
    close.onclick = () => {
      store.set({ lastReveal: null });
      box.remove();
    };
    head.appendChild(close);
    const note = document.createElement('textarea');
    note.placeholder = 'One sentence: why you started where you did, what structure you noticed.';
    note.value = rec.note || '';
    note.oninput = () => saveNote(rec.id, note.value);
    box.append(head, note);
    (document.querySelector('#main-container') || document.body).prepend(box);
  }

  let syncTimer = null;
  async function saveNote(id, text) {
    const { records = {} } = await store.get('records');
    if (!records[id]) return;
    records[id].note = text;
    await store.set({ records });
    // Upload once typing pauses; the background only sends solved records.
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => chrome.runtime.sendMessage({ type: 'syncSheet' }).catch(() => {}), 2000);
  }

  // ---- misc ----
  function detectUser() {
    for (const s of document.querySelectorAll('script:not([src])')) {
      const m = /var userScreenName = "([^"]*)"/.exec(s.textContent);
      if (!m) continue;
      if (m[1]) {
        store.get('detectedUser').then(({ detectedUser }) => {
          if (detectedUser !== m[1]) store.set({ detectedUser: m[1] });
        });
      }
      return;
    }
  }
})();
