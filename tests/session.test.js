// スマホ版のタイマー（session.js）のテスト
const test = require('node:test');
const assert = require('node:assert');
const Session = require('../src/session.js');

const MIN = 60000;
const items = () => [{ key: 'warmup', min: 3 }, { key: 'warmup', min: 2 }, { key: 'drill', min: 10 }, { key: 'free', min: 15 }];
const make = () => Session.create(items(), '2026-12-24');
/** 0.25秒ごとの時計で、from から ms だけ動かす */
function run(s, from, ms) {
  const ended = [];
  for (let t = from; t <= from + ms; t += 250) ended.push(...Session.tick(s, t));
  return ended;
}

test('時間どおりに進むと、区切りごとに終わり、合計が選んだ時間になる', () => {
  const s = make();
  Session.start(s, 1000);
  assert.deepStrictEqual(run(s, 1000, 3 * MIN), [0]);
  assert.strictEqual(s.idx, 1);
  assert.strictEqual(s.left, 2 * MIN);
  assert.deepStrictEqual(run(s, 1000 + 3 * MIN, 27 * MIN), [1, 2, 3]);
  assert.ok(s.finished && !s.running);
  assert.strictEqual(s.drawn, 30 * MIN);
  assert.deepStrictEqual(s.done, [true, true, true, true]);
  assert.deepStrictEqual(s.got, [3 * MIN, 2 * MIN, 10 * MIN, 15 * MIN]);
});

test('一時停止の間は進まず、描いた時間にも入らない', () => {
  const s = make();
  Session.start(s, 0);
  run(s, 0, MIN);
  Session.pause(s, MIN + 100);
  assert.deepStrictEqual(Session.tick(s, 50 * MIN), []);
  Session.start(s, 50 * MIN);
  run(s, 50 * MIN, MIN);
  assert.strictEqual(s.drawn, 2 * MIN + 100);
});

test('「次へ」で飛ばした項目は、描いた分だけ数えて、終えた印は付けない', () => {
  const s = make();
  Session.start(s, 0);
  run(s, 0, MIN);
  Session.next(s);
  assert.deepStrictEqual([s.idx, s.left, s.got[0], s.done[0]], [1, 2 * MIN, MIN, false]);
  for (let i = 0; i < 3; i++) Session.next(s);
  assert.ok(s.finished && !s.running);
  assert.strictEqual(s.drawn, MIN);
});

test('短い間なら離れても数え、長く離れたら勝手には進めない', () => {
  const s = make();
  Session.start(s, 0);
  Session.tick(s, 30 * 1000);
  assert.strictEqual(s.drawn, 30 * 1000);
  const back = 30 * 1000 + 12 * MIN;
  assert.ok(Session.isAway(s, back));
  assert.deepStrictEqual(Session.tick(s, back), []);
  assert.strictEqual(s.drawn, 30 * 1000);
  assert.strictEqual(Session.awayMs(s, back), 12 * MIN);
});

test('離れていた間も描いていたと答えると、その分だけ進む', () => {
  const s = make();
  Session.start(s, 0);
  // 6分だけ描いていた：ウォームアップ2つ（5分）が終わり、課題を1分
  assert.deepStrictEqual(Session.credit(s, 20 * MIN, 6 * MIN), [0, 1]);
  assert.deepStrictEqual([s.idx, s.left, s.running, s.drawn], [2, 9 * MIN, false, 6 * MIN]);
  // 描いていないと答えると、何も変わらない
  Session.start(s, 30 * MIN);
  assert.deepStrictEqual(Session.credit(s, 60 * MIN, 0), []);
  assert.strictEqual(s.drawn, 6 * MIN);
});

test('何日も離れていても、数えられるのはメニューの残りまで', () => {
  const s = make();
  Session.start(s, 0);
  const now = 3 * 24 * 60 * MIN;
  assert.strictEqual(Session.awayMs(s, now), 30 * MIN);
  Session.credit(s, now, now);
  assert.ok(s.finished);
  assert.strictEqual(s.drawn, 30 * MIN);
});

test('時計が戻っても、描いた時間は減らない', () => {
  const s = make();
  Session.start(s, 10 * MIN);
  Session.tick(s, 10 * MIN + 500);
  Session.tick(s, 5 * MIN);
  assert.strictEqual(s.drawn, 500);
  Session.tick(s, 5 * MIN + 500);
  assert.strictEqual(s.drawn, 1000);
});

test('お知らせを鳴らす時刻：残りの区切りの分だけ、最後には印を付ける', () => {
  const s = make();
  assert.deepStrictEqual(Session.bells(s), []);
  Session.start(s, 0);
  Session.tick(s, 1000);
  assert.deepStrictEqual(Session.bells(s), [
    { i: 0, at: 3 * MIN, last: false }, { i: 1, at: 5 * MIN, last: false },
    { i: 2, at: 15 * MIN, last: false }, { i: 3, at: 30 * MIN, last: true },
  ]);
  Session.next(s);
  assert.deepStrictEqual(Session.bells(s).map((b) => b.at), [1000 + 2 * MIN, 1000 + 12 * MIN, 1000 + 27 * MIN]);
});

test('保存した形（JSON）から続きを始められる', () => {
  const s = make();
  Session.start(s, 0);
  run(s, 0, 4 * MIN);
  const back = JSON.parse(JSON.stringify(s));
  assert.deepStrictEqual(Session.credit(back, 5 * MIN, MIN), [1]);
  assert.strictEqual(back.drawn, 5 * MIN);
});
