'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Skill = require('../src/skill.js');

const line = (bow, wob) => ({ kind: 'line', m: { bow, wob, spread: 1 } });
const set = (spread) => ({ kind: 'line', m: { set: 1, bow: 0, wob: 0, spread } });
const ell = (err, spread) => ({ kind: 'ellipse', m: { err, spread } });

test('測るのは、線の練習の絵だけ', () => {
  const day = { warmup_picks: ['l1-superimposed', 'l1-ghosted-lines'], drill_sec: { 'l1-ghosted-planes': 300 }, drill_counts: {} };
  for (const k of ['free', 'copy', 'piece', '']) assert.strictEqual(Skill.practice(k, day), null, k);
  assert.deepStrictEqual(Skill.practice('warmup', day).want, ['sets', 'lines']);
  assert.deepStrictEqual(Skill.practice('drill', day), { exs: ['l1-ghosted-planes'], want: ['lines'] });
  // 線の課題でない日（箱・植物など）は、課題の絵でも測らない
  assert.strictEqual(Skill.practice('drill', { drill_sec: { 'c250-boxes': 600 } }), null);
  assert.strictEqual(Skill.practice('drill', undefined), null);
  assert.deepStrictEqual(Skill.practice('drill', {}, { ex: 'l1-ellipse-tables' }).want, ['ellipses']);
  // 種類を自分で付けた絵（紙に描いた写真など）は、全部測る
  assert.deepStrictEqual(Skill.practice('drill', {}, { manual: true }).want, ['sets', 'lines', 'ellipses']);
  assert.strictEqual(Skill.practice('drill', { drill_sec: { 'c250-boxes': 600 } }, { manual: true }), null, '箱の日の絵は測らない');
  assert.strictEqual(Skill.practice('free', day, { manual: true }), null);
});

test('まとめ：重ね線の束は、1回ずつ引いた線と分ける', () => {
  const s = Skill.summary([line(1, 0.2), line(3, 0.4), line(2, 0.3), set(5), ell(4, 8)]);
  assert.deepStrictEqual(s.bow, { n: 3, v: 2 });
  assert.deepStrictEqual(s.wob, { n: 3, v: 0.3 });
  assert.deepStrictEqual(s.set, { n: 1, v: 5 });
  assert.deepStrictEqual(s.err, { n: 1, v: 4 });
  assert.deepStrictEqual(Skill.summary([set(5)]).bow, undefined);
  assert.deepStrictEqual(Skill.summary([]), {});
});

test('いつもの値：その値のある前の絵、5枚まで', () => {
  const list = [2, 4, 6, 8, 10, 100].map((b) => ({ items: [line(b, 0.1)] }));
  list.splice(1, 0, { items: [set(3)] });
  assert.deepStrictEqual(Skill.usual(list, 'bow'), { v: 6, n: 5 });
  assert.strictEqual(Skill.usual(list, 'err'), null);
  assert.strictEqual(Skill.compare(5, 6), 'better');
  assert.strictEqual(Skill.compare(6.2, 6), 'same');
  assert.strictEqual(Skill.compare(8, 6), 'worse');
});

test('でき具合は、いちばん悪い値で決める', () => {
  assert.strictEqual(Skill.level(line(0.5, 0.1)), 'good');
  assert.strictEqual(Skill.level(line(0.5, 0.4)), 'ok');
  assert.strictEqual(Skill.level(line(4, 0.1)), 'off');
  assert.strictEqual(Skill.level(set(2)), 'good');
  assert.strictEqual(Skill.level(ell(9, 1)), 'off');
  assert.ok(Skill.score(line(0.5, 0.1)) < Skill.score(line(4, 0.1)));
});

test('言葉での説明', () => {
  assert.strictEqual(Skill.plain('bow', 1.2), '10cmの線なら、真ん中が約1mmふくらむ');
  assert.strictEqual(Skill.plain('wob', 0.2), '10cmの線なら、約0.2mmずつ揺れる');
  assert.strictEqual(Skill.plain('err', 6), '直径10cmの楕円なら、約3mmずれる');
  assert.strictEqual(Skill.advice(Skill.summary([line(4, 0.1)])).key, 'bow');
  assert.strictEqual(Skill.advice(Skill.summary([line(1.2, 1)])).key, 'wob');
  assert.strictEqual(Skill.advice(Skill.summary([line(0.5, 0.1)])).key, '');
  assert.strictEqual(Skill.advice({}), null);
});
