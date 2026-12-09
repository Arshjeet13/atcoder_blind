// Pure helpers shared by the service worker, content script, popup and Node tests.
// Classic script: defines globalThis.AB, and module.exports when loaded by Node.
(function () {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const PAGE_SIZE = 500;
  const MIN_CONTEST = 212;
  const BATCH_CONTESTS = 15;

  // "abc300_d" -> { contest: "abc300", letter: "D" }. Only the id is trusted.
  function parseProblemId(id) {
    const m = /^(abc\d{3})_([a-z])$/.exec(id || '');
    return m ? { contest: m[1], letter: m[2].toUpperCase() } : null;
  }

  // contests.json -> list of problem ids (A to G of eligible ABCs).
  function buildPool(contests, nowMs) {
    const ids = [];
    for (const c of contests) {
      if (!/^abc\d{3}$/.test(c.id)) continue;
      if (Number(c.id.slice(3)) < MIN_CONTEST) continue;
      const endMs = (c.start_epoch_second + c.duration_second) * 1000;
      if (endMs > nowMs - DAY_MS) continue;
      for (const l of 'abcdefg') ids.push(c.id + '_' + l);
    }
    return ids.sort();
  }

  // Works through the pool 15 contests at a time, newest first. Picks uniformly from the first
  // batch that still has an unsolved problem with an allowed letter. Given-up problems come
  // back once the rest of their batch is solved or given up too.
  function pickProblem(pool, letters, solved, givenUp, rand) {
    const contests = [...new Set(pool.map((id) => parseProblemId(id).contest))].sort().reverse();
    for (let i = 0; i < contests.length; i += BATCH_CONTESTS) {
      const batch = new Set(contests.slice(i, i + BATCH_CONTESTS));
      const unsolved = pool.filter((id) => {
        const p = parseProblemId(id);
        return batch.has(p.contest) && letters.includes(p.letter) && !solved.has(id);
      });
      const fresh = unsolved.filter((id) => !givenUp.has(id));
      const candidates = fresh.length ? fresh : unsolved;
      if (candidates.length) return candidates[Math.floor(rand() * candidates.length)];
    }
    return null;
  }

  // Pages through kenkoooo's submissions API. fetchPage(fromSecond) -> rows.
  // Continues from the last epoch_second received, dedupes by submission id,
  // stops on a page with fewer than 500 rows (never waits for an empty page).
  async function fetchHistory(fetchPage, fromSecond, onPage) {
    const seen = new Set();
    const ac = new Set();
    let from = fromSecond;
    let last = fromSecond;
    for (;;) {
      const rows = await fetchPage(from);
      let fresh = 0;
      for (const r of rows) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        fresh++;
        if (r.result === 'AC') ac.add(r.problem_id);
        if (r.epoch_second > last) last = r.epoch_second;
      }
      if (onPage) await onPage([...ac], last);
      if (rows.length < PAGE_SIZE) break;
      if (fresh === 0) break; // 500 rows sharing one second; nothing more we can do
      from = rows[rows.length - 1].epoch_second;
    }
    return { solved: [...ac], last };
  }

  // Serializes calls so consecutive ones start more than gapMs apart.
  function makeThrottle(gapMs, now, sleep) {
    let chain = Promise.resolve();
    let lastStart = -Infinity;
    return function (fn) {
      const run = chain.then(async () => {
        const wait = lastStart + gapMs - now();
        if (wait > 0) await sleep(wait);
        lastStart = now();
        return fn();
      });
      chain = run.catch(() => {});
      return run;
    };
  }

  // "D - AABCC" -> "AABCC"; leading whitespace kept so text nodes stay tidy.
  function stripLetter(text, letter) {
    const re = new RegExp('^(\\s*)' + letter + '\\s+-\\s+');
    return text.replace(re, '$1');
  }

  // Score line in either language: "Score : 400 points", "配点 : 400 点". The number is not
  // part of the match because AtCoder's math rendering may already have rewritten it.
  function isScoreLine(text) {
    return /^\s*(?:Score|配点)\s*[:：]/.test(text);
  }

  // rows: [{ timeMs, ac, judging }] for one problem. Submissions before openedAt are ignored.
  function judgeRows(rows, openedAt) {
    const mine = rows.filter((r) => r.timeMs >= openedAt);
    const acs = mine.filter((r) => r.ac).map((r) => r.timeMs);
    return {
      count: mine.length,
      acAt: acs.length ? Math.min(...acs) : null,
      judging: mine.some((r) => r.judging),
    };
  }

  // kenkoooo's display rule for low difficulties.
  function clipDifficulty(d) {
    if (typeof d !== 'number') return null;
    return Math.round(d >= 400 ? d : 400 / Math.exp(1 - d / 400));
  }

  function formatDuration(ms) {
    if (!(ms >= 0)) return '?';
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
    const ss = String(s % 60).padStart(2, '0');
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  // AtCoder raw time text, e.g. "2023-04-29 21:01:23+0900" -> epoch ms.
  function parseAtcoderTime(text) {
    const m = /(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})([+-]\d{2})(\d{2})/.exec(text || '');
    return m ? Date.parse(`${m[1]}T${m[2]}${m[3]}:${m[4]}`) : NaN;
  }

  function toMarkdown(records) {
    const list = Object.values(records).sort((a, b) => a.endedAt - b.endedAt);
    const lines = ['# AtCoder blind practice notes', ''];
    for (const r of list) {
      lines.push(`## ${r.id}`);
      lines.push(`- Letter: ${r.letter}`);
      lines.push(`- Difficulty: ${r.difficulty == null ? 'not available yet' : r.difficulty}`);
      lines.push(`- Time taken: ${formatDuration(r.endedAt - r.openedAt)}`);
      lines.push(`- Result: ${r.outcome}`);
      lines.push(`- Note: ${(r.note || '').replace(/\s*\n\s*/g, ' ').trim()}`);
      lines.push('');
    }
    return lines.join('\n');
  }

  // One sheet row per solved problem; the Apps Script in sheets/Code.gs writes these fields.
  function sheetRow(r) {
    return {
      site: 'atcoder', id: r.id, contest: r.contest, letter: r.letter, points: r.points ?? '', difficulty: r.difficulty ?? '',
      time: formatDuration(r.endedAt - r.openedAt), endedAt: r.endedAt, note: (r.note || '').trim(),
      link: `https://atcoder.jp/contests/${r.contest}/tasks/${r.id}`,
    };
  }

  // Solved records whose current note has not reached the sheet yet.
  const unsynced = (records) => Object.values(records).filter((r) => r.outcome === 'solved' && r.sheetNote !== (r.note || ''));

  const AB = {
    DAY_MS, PAGE_SIZE, parseProblemId, buildPool, pickProblem, fetchHistory, makeThrottle,
    stripLetter, isScoreLine, judgeRows, clipDifficulty, formatDuration, parseAtcoderTime, toMarkdown,
    sheetRow, unsynced,
  };
  globalThis.AB = AB;
  if (typeof module !== 'undefined') module.exports = AB;
})();
