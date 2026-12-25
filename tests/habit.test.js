// 週の目標・休み券・気分の記録の計算のテスト（npm test で実行）
const test = require('node:test');
const assert = require('node:assert');
const H = require('../src/habit.js');

const drew = (extra = {}) => ({ checks: { warmup: false, drill: false, free: false, memo: false }, ok: true, ...extra });
const rest = () => ({ checks: {}, rest: true });
/** start から n 日続けて描いた記録 */
function run(start, n, days = {}) {
  for (let i = 0; i < n; i++) days[H.addDaysKey(start, i)] = drew();
  return days;
}

test('週は月曜はじまり（月・年をまたいでも）', () => {
  assert.strictEqual(H.weekStart('2026-12-07'), '2026-12-07'); // 月
  assert.strictEqual(H.weekStart('2026-12-12'), '2026-12-07'); // 土
  assert.strictEqual(H.weekStart('2026-12-13'), '2026-12-07'); // 日
  assert.strictEqual(H.weekStart('2027-01-01'), '2026-12-28'); // 金
  assert.deepStrictEqual(H.weekKeys('2026-12-28').slice(3, 5), ['2026-12-31', '2027-01-01']);
});

test('描いた日：チェック・ジェスチャー・2分のどれか。休み券の日は描いていない', () => {
  assert.ok(!H.practiced(undefined));
  assert.ok(!H.practiced({ checks: {}, memo: '', warmup_picks: ['a'] }));
  assert.ok(H.practiced({ checks: { memo: true } }));
  assert.ok(H.practiced({ checks: {}, heads: 2 }), "頭の角度ドリルを描いた日も数える");
  assert.ok(H.practiced({ checks: {}, figures: 1 }), "人体ドリルを描いた日も数える");
  assert.ok(H.practiced({ checks: {}, gestures: 2 }));
  assert.ok(H.practiced({ checks: {}, ok: true }));
  assert.ok(H.rested(rest()));
  // 休み券を使った日に結局描いたら、券は使わなかったことになる
  assert.ok(!H.rested({ ...drew(), rest: true }));
});

test('最初の週は、始めた日から日曜までの日数が目標の上限', () => {
  const days = run('2026-12-11', 3); // 金土日
  const w = H.week(days, '2026-12-07', 5);
  assert.strictEqual(w.target, 3);
  assert.strictEqual(w.done, 3);
  assert.ok(w.achieved);
  // 次の週からは5日
  assert.strictEqual(H.week(days, '2026-12-14', 5).target, 5);
});

test('週の連続：今週が途中なら途切れない。4日＋休み券で達成', () => {
  const days = run('2026-11-30', 5); // 11/30〜12/4（前の週は5日で達成）
  days['2026-12-07'] = drew();
  days['2026-12-08'] = drew();
  assert.strictEqual(H.weekStreak(days, '2026-12-09', 5), 1);
  // 今週：描いた4日＋休み券1枚＝5
  days['2026-12-09'] = drew();
  days['2026-12-10'] = drew();
  assert.strictEqual(H.weekStreak(days, '2026-12-11', 5), 1);
  days['2026-12-11'] = rest();
  assert.strictEqual(H.weekStreak(days, '2026-12-11', 5), 2);
  // 休み券は週に1枚まで：2枚目は数えない
  const d2 = run('2026-12-14', 3);
  Object.assign(d2, days);
  d2['2026-12-17'] = rest();
  d2['2026-12-18'] = rest();
  const w = H.week(d2, '2026-12-14', 5);
  assert.strictEqual(w.rest, 1);
  assert.ok(!w.achieved);
});

test('未達の週があると、そこで途切れる', () => {
  const days = run('2026-11-23', 5); // 11/23の週：達成
  run('2026-11-30', 2, days); // 11/30の週：2日だけ
  run('2026-12-07', 5, days); // 12/7の週：達成
  assert.strictEqual(H.weekStreak(days, '2026-12-13', 5), 1);
  assert.strictEqual(H.longestWeekStreak(days, '2026-12-13', 5), 1);
  run('2026-12-14', 5, days);
  assert.strictEqual(H.weekStreak(days, '2026-12-20', 5), 2);
  assert.strictEqual(H.longestWeekStreak(days, '2026-12-20', 5), 2);
  // 週の目標を2日に下げれば、11/30の週も達成
  assert.strictEqual(H.weekStreak(days, '2026-12-20', 2), 4);
  assert.strictEqual(H.weekStreak({}, '2026-12-20', 5), 0);
});

test('休み券：週に1枚。今日描いていたら使えない。翌週は戻る', () => {
  const days = {};
  assert.strictEqual(H.ticketsLeft(days, '2026-12-09'), 1);
  assert.ok(H.canUseTicket(days, '2026-12-09'));
  days['2026-12-09'] = rest();
  assert.strictEqual(H.ticketsLeft(days, '2026-12-09'), 0);
  assert.ok(!H.canUseTicket(days, '2026-12-09')); // 今日はもう使っている
  assert.ok(!H.canUseTicket(days, '2026-12-10')); // 同じ週の別の日
  assert.ok(H.canUseTicket(days, '2026-12-14')); // 翌週
  days['2026-12-15'] = drew();
  assert.ok(!H.canUseTicket(days, '2026-12-15')); // 描いた日には要らない
});

test('目標の日数は1〜7に収める', () => {
  assert.strictEqual(H.clampGoal(0), 5);
  assert.strictEqual(H.clampGoal(9), 7);
  assert.strictEqual(H.clampGoal('3'), 3);
  assert.strictEqual(H.clampGoal(-2), 1);
});

test('気分：前後がそろった日だけで平均する', () => {
  const days = {
    '2026-12-01': { mood_before: 2, mood_after: 4 },
    '2026-12-02': { mood_before: 1, mood_after: 3 },
    '2026-12-03': { mood_before: 3, mood_after: 0 }, // 後が無い
    '2026-12-04': { mood_before: 4, mood_after: 4 },
  };
  const m = H.moodStats(days);
  assert.strictEqual(m.n, 3);
  assert.strictEqual(m.before, 7 / 3);
  assert.strictEqual(m.after, 11 / 3);
  assert.strictEqual(m.better, 2);
  assert.deepStrictEqual(m.recent.map((p) => p.key), ['2026-12-01', '2026-12-02', '2026-12-04']);
  assert.strictEqual(H.moodStats(days, 1).recent[0].key, '2026-12-04');
  assert.strictEqual(H.moodStats({}).n, 0);
});

test('次に描く1枚：今日より前でいちばん新しいもの', () => {
  const days = {
    '2026-12-01': { next: '箱を3つ' },
    '2026-12-03': { next: '  ' },
    '2026-12-04': { next: '顔の正面' },
    '2026-12-05': { next: '今日決めたもの' },
  };
  assert.deepStrictEqual(H.latestNext(days, '2026-12-05'), { key: '2026-12-04', text: '顔の正面' });
  assert.strictEqual(H.latestNext(days, '2026-12-01'), null);
  assert.strictEqual(H.drawSeconds({ a: { draw_sec: 90 }, b: { draw_sec: 30 }, c: {} }), 120);
});

test('1週間のまとめ', () => {
  const days = {
    '2026-12-14': { draw_sec: 1800, checks: { warmup: true, drill: true }, sessions: 1, gestures: 5 },
    '2026-12-16': { draw_sec: 610, checks: { free: true }, heads: 3, figures: 2 },
    '2026-12-09': { draw_sec: 1200, checks: { warmup: true } }, // 先週
    '2026-12-21': { draw_sec: 999 }, // 次の週
  };
  const items = [
    { date: '2026-12-16', rel: 'a', k: 'drill' }, { date: '2026-12-16', rel: 'b', k: 'free' },
    { date: '2026-12-15', rel: 'c', k: '' }, { date: '2026-12-08', rel: 'd', k: 'drill' },
  ];
  const s = H.weekSummary(days, '2026-12-14', {
    items, kindOf: (i) => i.k,
    mistakes: [{ date: '2026-12-15', kind: 'copy' }, { date: '2026-12-16', kind: 'memory' }, { date: '2026-12-01', kind: 'copy' }],
    inkChecks: { x: { date: '2026-12-16', items: [{}] }, y: { date: '2026-11-01', items: [{}] }, z: { date: '2026-12-16', items: [] } },
  });
  assert.deepStrictEqual(s.keys, ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
  assert.deepStrictEqual(s.perDay.map((p) => p.min), [30, 0, 10, 0, 0, 0, 0]);
  assert.deepStrictEqual(s.perDay.map((p) => p.checks), [2, 0, 1, 0, 0, 0, 0]);
  assert.strictEqual(s.minutes, 40);
  assert.strictEqual(s.prevMinutes, 20);
  assert.strictEqual(s.practicedDays, 2);
  assert.strictEqual(s.artTotal, 3);
  assert.deepStrictEqual(s.art, { warmup: 0, drill: 1, free: 1, copy: 0, piece: 0, other: 1 });
  assert.deepStrictEqual([s.copies, s.memories, s.inkChecks, s.gestures, s.heads, s.sessions], [1, 1, 1, 5, 3, 1]);
  assert.strictEqual(s.figures, 2);
});
