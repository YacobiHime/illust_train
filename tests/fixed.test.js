'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Fixed = require('../src/fixed.js');

const art = (rel, date, mtime = 0) => ({ rel, date, mtime, path: `C:/art/${rel}` });

test('月の計算', () => {
  assert.strictEqual(Fixed.monthOf('2026-12-13'), '2026-12');
  assert.strictEqual(Fixed.addMonths('2026-12', 1), '2027-01');
  assert.strictEqual(Fixed.addMonths('2027-01', -1), '2026-12');
  assert.strictEqual(Fixed.addMonths('2026-03', -15), '2024-12');
  assert.deepStrictEqual(Fixed.monthsBetween('2026-11', '2027-02'), ['2026-11', '2026-12', '2027-01', '2027-02']);
  assert.deepStrictEqual(Fixed.monthsBetween('2027-02', '2026-11'), []);
});

test('最初のお題と、重ならない id', () => {
  const t = Fixed.seed('2026-12-13');
  assert.strictEqual(t.length, 2);
  assert.ok(t.every((x) => x.added === '2026-12-13' && !x.archived && x.minutes === 15));
  t[0].name = 'x';
  assert.notStrictEqual(Fixed.DEFAULT_THEMES[0].name, 'x', '元のお題を書き換えない');
  const id = Fixed.newId([{ id: 't1' }], 1);
  assert.notStrictEqual(id, 't1');
  assert.notStrictEqual(Fixed.newId([{ id }], 1), id);
});

test('月ごとに並べる：描いていない月は空、今月まで続く', () => {
  const theme = { id: 'face', added: '2026-09-20' };
  const items = [art('d.png', '2026-12-02'), art('a.png', '2026-09-30'), art('b.png', '2026-11-05'), art('c.png', '2026-11-20'), art('x.png', '2026-10-01')];
  const artworks = { 'a.png': { fixed: 'face' }, 'b.png': { fixed: 'face' }, 'c.png': { fixed: 'face' }, 'x.png': { fixed: 'figure' }, 'd.png': { kind: 'free' } };
  const tl = Fixed.timeline(theme, artworks, items, '2027-01');
  assert.deepStrictEqual(tl.months.map((m) => m.month), ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01']);
  assert.deepStrictEqual(tl.months.map((m) => m.items.map((i) => i.rel)), [['a.png'], [], ['b.png', 'c.png'], [], []]);
  assert.strictEqual(tl.count, 2);
  assert.strictEqual(tl.gap, false);
});

test('長くなったら、最初の月と最近の月だけを並べる', () => {
  const theme = { id: 'face', added: '2024-01-05' };
  const items = [art('first.png', '2024-01-10'), art('last.png', '2026-12-01')];
  const artworks = { 'first.png': { fixed: 'face' }, 'last.png': { fixed: 'face' } };
  const tl = Fixed.timeline(theme, artworks, items, '2026-12');
  assert.strictEqual(tl.months.length, Fixed.MAX_MONTHS);
  assert.strictEqual(tl.gap, true);
  assert.strictEqual(tl.months[0].month, '2024-01');
  assert.strictEqual(tl.months[0].items[0].rel, 'first.png');
  assert.strictEqual(tl.months[1].month, Fixed.addMonths('2026-12', -(Fixed.MAX_MONTHS - 2)));
  assert.strictEqual(tl.months[tl.months.length - 1].month, '2026-12');
});

test('まだ描いていないお題と、やめたお題', () => {
  const themes = [{ id: 'face' }, { id: 'figure' }, { id: 'old', archived: true }];
  const items = [art('a.png', '2026-12-01'), art('b.png', '2026-11-30')];
  const artworks = { 'a.png': { fixed: 'face' }, 'b.png': { fixed: 'figure' } };
  assert.deepStrictEqual(Fixed.pending(themes, artworks, items, '2026-12').map((t) => t.id), ['figure']);
  assert.deepStrictEqual(Fixed.pending(themes, artworks, items, '2026-11').map((t) => t.id), ['face']);
  assert.ok(Fixed.doneIn(themes[0], artworks, items, '2026-12'));
});

test('見比べる2枚：前に描いた月と最後の月／最初と最新', () => {
  const items = [art('a.png', '2026-09-30'), art('b.png', '2026-11-05'), art('c.png', '2026-11-20'), art('d.png', '2026-12-01')];
  const artworks = { 'a.png': { fixed: 'face' }, 'b.png': { fixed: 'face' }, 'c.png': { fixed: 'face' } };
  assert.deepStrictEqual(Fixed.pair('face', artworks, items, 'prev').map((i) => i.rel), ['a.png', 'c.png']);
  assert.deepStrictEqual(Fixed.pair('face', artworks, items, 'first').map((i) => i.rel), ['a.png', 'c.png']);
  artworks['d.png'] = { fixed: 'face' };
  assert.deepStrictEqual(Fixed.pair('face', artworks, items, 'prev').map((i) => i.rel), ['c.png', 'd.png']);
  assert.strictEqual(Fixed.pair('figure', artworks, items, 'prev'), null);
  // 同じ月に2枚だけなら、最初と最新は比べられるが、前の月とは比べられない
  const two = { 'b.png': { fixed: 'x' }, 'c.png': { fixed: 'x' } };
  assert.strictEqual(Fixed.pair('x', two, items, 'prev'), null);
  assert.deepStrictEqual(Fixed.pair('x', two, items, 'first').map((i) => i.rel), ['b.png', 'c.png']);
});

test('入力されたお題をととのえる', () => {
  assert.strictEqual(Fixed.cleanTheme({ name: '  ' }), null);
  const t = Fixed.cleanTheme({ id: 'a', name: ' 箱 ', desc: ' 10個 ', minutes: '500' });
  assert.deepStrictEqual([t.id, t.name, t.desc, t.minutes], ['a', '箱', '10個', 120]);
  assert.strictEqual(Fixed.cleanTheme({ name: 'x', minutes: 'abc' }).minutes, 15);
  assert.strictEqual(Fixed.cleanTheme({ name: 'x', minutes: 0 }).minutes, 1);
});
