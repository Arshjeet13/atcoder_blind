// Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const AB = require('../lib/core.js');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
const textOf = (html) => html.replace(/<[^>]*>/g, '');

// ---- problem selection ----

test('pool from the saved contests.json has A to G of 275 contests, 825 of them D/E/F', () => {
  const contests = JSON.parse(fixture('contests_2026-12-08.json'));
  const pool = AB.buildPool(contests, Date.parse('2026-12-08T12:00:00Z'));
  assert.equal(pool.length, 275 * 7);
  assert.equal(pool.filter((id) => /_[def]$/.test(id)).length, 825);
  assert.ok(pool.includes('abc212_d') && pool.includes('abc300_f'));
  assert.ok(!pool.includes('abc211_d'));
  assert.ok(pool.every((id) => /^abc\d{3}_[a-g]$/.test(id)));
});

test('pool keeps only abcNNN >= 212 that ended at least a day ago', () => {
  const now = Date.parse('2026-12-08T00:00:00Z');
  const s = now / 1000;
  const contests = [
    { id: 'abc211', start_epoch_second: 0, duration_second: 6000 },
    { id: 'abc212', start_epoch_second: 0, duration_second: 6000 },
    { id: 'abc999', start_epoch_second: s - 86400 - 6000, duration_second: 6000 }, // ended exactly 1 day ago
    { id: 'abc998', start_epoch_second: s - 86400, duration_second: 6000 }, // ended < 1 day ago
    { id: 'arc212', start_epoch_second: 0, duration_second: 6000 },
    { id: 'abc1000', start_epoch_second: 0, duration_second: 6000 },
  ];
  assert.deepEqual(AB.buildPool(contests, now),
    ['abc212', 'abc999'].flatMap((c) => [...'abcdefg'].map((l) => `${c}_${l}`)));
});

test('parseProblemId takes contest and letter from the id only', () => {
  assert.deepEqual(AB.parseProblemId('abc300_d'), { contest: 'abc300', letter: 'D' });
  assert.equal(AB.parseProblemId('adt_all_20240101_3_d'), null);
});

test('pickProblem filters by letter and exclusions, and is uniform', () => {
  const pool = ['abc300_d', 'abc300_e', 'abc300_f', 'abc301_d', 'abc301_e', 'abc301_f'];
  const exclude = new Set(['abc300_d']);
  assert.equal(AB.pickProblem(pool, ['D'], exclude, new Set(), () => 0), 'abc301_d');
  assert.equal(AB.pickProblem(pool, ['D'], new Set(['abc300_d', 'abc301_d']), new Set(), () => 0), null);

  const counts = {};
  let seed = 1;
  const rand = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  for (let i = 0; i < 50000; i++) {
    const id = AB.pickProblem(pool, ['D', 'E', 'F'], exclude, new Set(), rand);
    counts[id] = (counts[id] || 0) + 1;
  }
  assert.deepEqual(Object.keys(counts).sort(), pool.slice(1));
  for (const c of Object.values(counts)) assert.ok(Math.abs(c - 10000) < 500, `count ${c}`);
});

test('pickProblem finishes the newest 15 contests before moving to the next 15', () => {
  const pool = AB.buildPool(JSON.parse(fixture('contests_2026-12-08.json')), Date.parse('2026-12-08T12:00:00Z'));
  const done = new Set();
  const order = [];
  for (let id; (id = AB.pickProblem(pool, ['D', 'E', 'F'], done, new Set(), Math.random)); done.add(id)) order.push(id);
  assert.equal(order.length, 825); // everything is served once
  const newestFirst = [...new Set(pool.map((id) => id.slice(0, 6)))].sort().reverse();
  for (let b = 0; b * 45 < order.length; b++) {
    const served = new Set(order.slice(b * 45, b * 45 + 45).map((id) => id.slice(0, 6)));
    assert.deepEqual([...served].sort().reverse(), newestFirst.slice(b * 15, b * 15 + 15));
  }
});

test('given-up problems return after the rest of their batch, before older batches', () => {
  const pool = [];
  for (let n = 301; n <= 316; n++) pool.push(`abc${n}_d`); // newest 15 are 302-316
  const givenUp = new Set(['abc310_d']);
  const solved = new Set();
  const order = [];
  for (let id; (id = AB.pickProblem(pool, ['D'], solved, givenUp, Math.random)); solved.add(id)) order.push(id);
  assert.equal(order.length, 16);
  assert.deepEqual(order.slice(14), ['abc310_d', 'abc301_d']);
});

test('every selectable letter can be served on its own', () => {
  const pool = AB.buildPool([{ id: 'abc300', start_epoch_second: 0, duration_second: 6000 }], Date.now());
  for (const l of 'ABCDEFG') {
    assert.equal(AB.pickProblem(pool, [l], new Set(), new Set(), Math.random), `abc300_${l.toLowerCase()}`);
  }
});

// ---- history paging ----

function fakeApi(rows, inclusive = true) {
  const calls = [];
  const fetchPage = async (from) => {
    calls.push(from);
    return rows.filter((r) => (inclusive ? r.epoch_second >= from : r.epoch_second > from)).slice(0, 500);
  };
  return { fetchPage, calls };
}

function makeRows(n, start = 1000) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    rows.push({
      id: i + 1, epoch_second: start + Math.floor(i / 3), // several submissions share a second
      problem_id: `abc${300 + (i % 50)}_${'def'[i % 3]}`, contest_id: 'adt_wrong', result: i % 4 === 0 ? 'AC' : 'WA',
    });
  }
  return rows;
}

test('history pages through an inclusive API without looping forever', async () => {
  const rows = makeRows(1234);
  const api = fakeApi(rows, true);
  const res = await AB.fetchHistory(api.fetchPage, 0);
  const expected = new Set(rows.filter((r) => r.result === 'AC').map((r) => r.problem_id));
  assert.deepEqual(new Set(res.solved), expected);
  assert.equal(res.last, rows.at(-1).epoch_second);
  assert.equal(api.calls[0], 0);
  assert.equal(api.calls[1], rows[499].epoch_second); // continues from last epoch_second received
  assert.ok(api.calls.length <= 4);
});

test('history works with an exclusive API too, and stops on a short page', async () => {
  const rows = makeRows(1000).map((r, i) => ({ ...r, epoch_second: 1000 + i }));
  const api = fakeApi(rows, false);
  const res = await AB.fetchHistory(api.fetchPage, 0);
  assert.equal(res.last, 1999);
  assert.equal(api.calls.length, 3); // 500, 500, then a short (empty) page -> stop
});

test('history matches on problem_id and only counts AC', async () => {
  const rows = [
    { id: 1, epoch_second: 5, problem_id: 'abc300_d', contest_id: 'adt_x', result: 'AC' },
    { id: 2, epoch_second: 6, problem_id: 'abc300_e', contest_id: 'abc300', result: 'WA' },
    { id: 3, epoch_second: 7, problem_id: 'abc300_f', contest_id: 'abc300', result: 'TLE' },
  ];
  const res = await AB.fetchHistory(fakeApi(rows).fetchPage, 0);
  assert.deepEqual(res.solved, ['abc300_d']);
});

test('incremental refresh starts from the stored second', async () => {
  const api = fakeApi(makeRows(10));
  const res = await AB.fetchHistory(api.fetchPage, 1003);
  assert.deepEqual(api.calls, [1003]);
  assert.equal(res.last, 1003);
});

test('throttle spaces calls more than the gap apart', async () => {
  let t = 0;
  const starts = [];
  const throttle = AB.makeThrottle(1100, () => t, async (ms) => { t += ms; });
  await Promise.all([1, 2, 3].map(() => throttle(async () => starts.push(t))));
  assert.deepEqual(starts, [0, 1100, 2200]);
});

// ---- letter removal, using saved public problem pages ----

for (const lang of ['en', 'ja']) {
  test(`letter removal on the ${lang} abc300_d page`, () => {
    const html = fixture(`problem_abc300_d_${lang}.html`);
    const title = /<title>([^<]*)<\/title>/.exec(html)[1];
    assert.equal(title, 'D - AABCC');
    assert.equal(AB.stripLetter(title, 'D'), 'AABCC');

    const h2 = /<span class="h2">([\s\S]*?)<a /.exec(html)[1];
    const cleaned = AB.stripLetter(h2, 'D');
    assert.equal(cleaned.trim(), 'AABCC');
    assert.ok(/^\s*$/.test(cleaned.slice(0, cleaned.indexOf('AABCC'))), 'keeps only whitespace before the name');

  });
}

for (const [file, points] of [
  ['problem_abc300_d_en', 400], ['problem_abc212_d', 400], ['problem_abc255_e', 500], ['problem_abc487_f', 525],
]) {
  test(`both score lines, and nothing else, are found in ${file}`, () => {
    const lines = [...fixture(`${file}.html`).matchAll(/<p>([\s\S]*?)<\/p>/g)]
      .map((m) => textOf(m[1])).filter(AB.isScoreLine);
    assert.deepEqual(lines, [`配点 : ${points} 点`, `Score : ${points} points`]);
  });
}

test('score lines are recognized after math rendering has changed the number', () => {
  assert.ok(AB.isScoreLine('Score : \\(450\\) points'));
  assert.ok(AB.isScoreLine('配点 : 450450450 点'));
  assert.ok(!AB.isScoreLine('Find the scores of all choices'));
});

test('judgeRows ignores old submissions and takes the first new AC', () => {
  const row = (timeMs, status) => ({ timeMs, ac: status === 'AC', judging: status === 'WJ' });
  const rows = [row(500, 'AC'), row(400, 'AC'), row(300, 'WA'), row(100, 'AC')];
  assert.deepEqual(AB.judgeRows(rows, 200), { count: 3, acAt: 400, judging: false });
  assert.deepEqual(AB.judgeRows(rows, 600), { count: 0, acAt: null, judging: false });
  assert.deepEqual(AB.judgeRows([row(700, 'WJ'), row(100, 'AC')], 600), { count: 1, acAt: null, judging: true });
});

test('stripLetter only removes the given letter prefix', () => {
  assert.equal(AB.stripLetter('E - D - Trick', 'E'), 'D - Trick');
  assert.equal(AB.stripLetter('D - AABCC', 'E'), 'D - AABCC');
  assert.equal(AB.stripLetter('Dice', 'D'), 'Dice');
});

test('tasks page fixture links the blind problem by id', () => {
  const html = fixture('tasks_abc300_en.html');
  assert.equal([...html.matchAll(/href="\/contests\/abc300\/tasks\/abc300_d"/g)].length, 2);
});

// ---- misc ----

test('clipDifficulty and formatDuration', () => {
  assert.equal(AB.clipDifficulty(908), 908);
  assert.equal(AB.clipDifficulty(-200), Math.round(400 / Math.exp(1.5)));
  assert.equal(AB.clipDifficulty(undefined), null);
  assert.equal(AB.formatDuration(65 * 1000), '1:05');
  assert.equal(AB.formatDuration(3723 * 1000), '1:02:03');
});

test('parseAtcoderTime reads AtCoder timestamps', () => {
  assert.equal(AB.parseAtcoderTime('2023-04-29 21:01:23+0900'), Date.parse('2023-04-29T12:01:23Z'));
  assert.ok(Number.isNaN(AB.parseAtcoderTime('garbage')));
});

// ---- export ----

test('export markdown has one entry per problem in order', () => {
  const records = {
    abc301_e: { id: 'abc301_e', letter: 'E', difficulty: null, openedAt: 0, endedAt: 4_500_000, outcome: 'gave up', note: '' },
    abc300_d: {
      id: 'abc300_d', letter: 'D', difficulty: 908, openedAt: 0, endedAt: 3_133_000, outcome: 'solved',
      note: 'Bounded c by N^(1/2)\nthen two pointers.',
    },
  };
  assert.equal(AB.toMarkdown(records), [
    '# AtCoder blind practice notes', '',
    '## abc300_d', '- Letter: D', '- Difficulty: 908', '- Time taken: 52:13', '- Result: solved',
    '- Note: Bounded c by N^(1/2) then two pointers.', '',
    '## abc301_e', '- Letter: E', '- Difficulty: not available yet', '- Time taken: 1:15:00', '- Result: gave up',
    '- Note: ', '',
  ].join('\n'));
});

test('sheetRow formats a solved record for the sheet', () => {
  const r = { id: 'abc300_e', contest: 'abc300', letter: 'E', points: 475, difficulty: null,
    openedAt: 0, endedAt: 65000, outcome: 'solved', note: '  dp on digits \n' };
  assert.deepEqual(AB.sheetRow(r), {
    site: 'atcoder', id: 'abc300_e', contest: 'abc300', letter: 'E', points: 475, difficulty: '', time: '1:05',
    endedAt: 65000, note: 'dp on digits', link: 'https://atcoder.jp/contests/abc300/tasks/abc300_e',
  });
});

test('unsynced picks solved records whose note changed since upload', () => {
  const recs = {
    a: { id: 'a', outcome: 'solved', note: '' },
    b: { id: 'b', outcome: 'solved', note: 'x', sheetNote: 'x' },
    c: { id: 'c', outcome: 'solved', note: 'y', sheetNote: 'x' },
    d: { id: 'd', outcome: 'gave up', note: 'z' },
  };
  assert.deepEqual(AB.unsynced(recs).map((r) => r.id), ['a', 'c']);
});
