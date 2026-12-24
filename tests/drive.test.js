'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Drive = require('../src/drive.js');
const Study = require('../src/study.js');

const TODAY = '2026-12-24';
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
const f = (id, rel, time = at(2026, 12, 1)) => ({ id, rel, time, size: 1 });
const state = (o = {}) => ({ drive: { roots: [{ id: 'R', name: '模写', use: 'copy' }, { id: 'W', name: 'お絵描き練習', use: 'works' }], off: [], ...o.drive }, studies: {}, days: {}, ...o });

test('名前の日付：PC 版（artworks.rs）と同じ決まり', () => {
  const same = { '2026-12-11_箱.png': '2026-12-11', '20261211.png': '2026-12-11', 'a2026_12_11.jpg': '2026-12-11', '2026.12.11.png': '2026-12-11', '12026-12-11.png': '', '2026-13-01.png': '', '2026-02-30.png': '', '202612111.png': '', '1999-12-11.png': '', '2101-01-01.png': '', '絵.png': '', '2026-99-99_2026-12-11.png': '2026-12-11', '2026-12_11.png': '2026-12-11' };
  for (const [n, d] of Object.entries(same)) assert.strictEqual(Drive.dateFromName(n), d, n);
});

test('作品：新しい順に、紙も PSD も並び、画像でないものは出ない', () => {
  const list = Drive.works([
    f('a', 'oekaki_2026-12-23_課題.psd'), f('b', 'oekaki_2026-12-24_課題_紙1_計30分.jpg', at(2026, 12, 24, 9)),
    f('c', 'png/ねこ.PNG', at(2026, 12, 24, 20)), f('d', 'oekaki_2026-12-23.sai2'), f('e', 'desktop.ini'), f('g', 'oekaki_作品_夏.psd', at(2026, 12, 2)),
  ]);
  assert.deepStrictEqual(list.map((x) => x.id), ['c', 'b', 'a', 'g']);
  assert.deepStrictEqual(list.map((x) => x.kind), ['', 'drill', 'drill', 'piece']);
  assert.deepStrictEqual(list[1].paper, { n: 1, min: 30 });
  assert.deepStrictEqual(Drive.byDate(list).map((g) => [g.date, g.items.length]), [['2026-12-24', 2], ['2026-12-23', 1], ['2026-12-02', 1]]);
  assert.deepStrictEqual(Drive.works(undefined), []);
});

test('模写：絵師ごとのフォルダを、くじから外せる', () => {
  const lists = { R: [f('1', 'A/1.png'), f('2', 'A/sub/2.jpg'), f('3', 'B/3.webp'), f('4', '4.png'), f('5', 'B/メモ.txt')], W: [f('9', '9.png')] };
  const S = state();
  assert.deepStrictEqual(Drive.groups(S, S.drive.roots[0], lists.R), [{ key: 'R/A', name: 'A', count: 2, on: true }, { key: 'R/B', name: 'B', count: 1, on: true }]);
  assert.deepStrictEqual(Drive.copyItems(S, lists).map((i) => [i.path, i.folder]), [['1', '模写 - A'], ['2', '模写 - A'], ['3', '模写 - B'], ['4', '模写']]);
  S.drive.off = ['R/A'];
  assert.deepStrictEqual(Drive.copyItems(S, lists).map((i) => i.path), ['3', '4']);
  assert.deepStrictEqual(Drive.copyItems(S, {}), []);
  // 引く：違う絵師から
  S.drive.off = [];
  const offer = Study.makeOffer(Drive.copyItems(S, lists), S, TODAY, { rnd: () => 0.5 });
  assert.strictEqual(offer.length, 3);
  assert.ok(offer.includes('3') && offer.includes('4'));
});

test('スマホに置いておく絵の入れ替え', () => {
  const items = Array.from({ length: 10 }, (_, i) => ({ path: `p${i}`, rel: `${i % 2 ? 'A' : 'B'}/${i}.png` }));
  const S = state({ days: { [TODAY]: { copy_offer: ['gone', 'p1'], copy_pick: 'p1' } } });
  const plan = (kept, limit = 4) => Drive.keepPlan(items, S, TODAY, kept, { limit, rnd: () => 0.5 });
  let r = plan([]);
  assert.strictEqual(r.get.length, 4);
  assert.strictEqual(new Set(r.get).size, 4);
  // 今日の候補は、一覧から無くなっていても消さない。ほかの無くなった絵は消す
  r = plan(['gone', 'lost', 'p1', 'p2']);
  assert.deepStrictEqual(r.drop, ['lost']);
  assert.strictEqual(r.get.length, 1);
  assert.ok(!r.get.includes('p1') && !r.get.includes('p2'));
  // 全部そろっていれば、何もしない
  r = plan(['gone', 'p1', 'p2', 'p3']);
  assert.deepStrictEqual(r, { get: [], drop: [] });
  // 模写した絵は、まだの絵と置きかえる
  S.studies = { p2: { copies: 1 } };
  r = plan(['gone', 'p1', 'p2', 'p3']);
  assert.deepStrictEqual(r.drop, ['p2']);
  assert.strictEqual(r.get.length, 1);
  assert.ok(!r.get.includes('p2'));
  // まだの絵がもう無ければ、模写した絵も置いたままにする
  S.studies = Object.fromEntries(items.map((i) => [i.path, { copies: 1 }]));
  assert.deepStrictEqual(plan(['gone', 'p1', 'p2', 'p3']), { get: [], drop: [] });
  // 多すぎる分は消す（今日の候補は残す）
  r = plan(['p5', 'p6', 'p7', 'p8', 'gone', 'p1']);
  assert.strictEqual(r.drop.length, 2);
  assert.ok(!r.drop.includes('gone') && !r.drop.includes('p1'));
});

test('自分で足した絵：くじに入る・スマホの中の絵と合わせる', () => {
  const S = state({ mine: { 'my-a': { name: '矢野/茜.png', at: 1 }, 'my-b': { name: 'b.jpg', at: 2 }, 'my-c': { name: 'c.jpg', at: 3 }, 'my-d': { name: 'd.jpg', at: 4 } } });
  assert.deepStrictEqual(Drive.mineItems(S).map((i) => i.path), ['my-d', 'my-c', 'my-b', 'my-a']);
  // 1つのまとまりしか無くても3枚引ける。まだ模写していない絵が先
  S.studies = { 'my-d': { copies: 1 } };
  assert.deepStrictEqual(Study.makeOffer(Drive.mineItems(S), S, TODAY, { rnd: () => 0.5 }).sort(), ['my-a', 'my-b', 'my-c']);
  // 絵が無くなったものは外し、記録に無い絵（記録する前にアプリが止められた）は足す
  Drive.syncMine(S, ['my-b', 'my-x'], 9);
  assert.deepStrictEqual(S.mine, { 'my-b': { name: 'b.jpg', at: 2 }, 'my-x': { name: '名前の無い絵', at: 9 } });
});

test('模写した絵は、1日に1回だけ数える', () => {
  const S = state();
  assert.ok(Drive.markCopied(S, 'x', 'x.png', TODAY));
  assert.ok(!Drive.markCopied(S, 'x', 'x.png', TODAY));
  assert.ok(Drive.markCopied(S, 'x', 'x.png', '2026-12-25'));
  assert.deepStrictEqual(S.studies.x, { name: 'x.png', copies: 2, last: '2026-12-25' });
  assert.ok(Study.copied(S.studies, 'x'));
});
