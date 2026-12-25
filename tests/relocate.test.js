'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Relocate = require('../src/relocate.js');

const OLD = 'C:\\Users\\me\\Pictures\\お絵描き練習';
const NEW = 'G:\\マイドライブ\\お絵描き練習';
const move = { from: [{ dir: OLD, template: null }], to: NEW };
const state = (over = {}) => ({
  settings: { watch_dir: OLD, canvas_dir: null, canvas_template: null, copy_dirs: ['H:\\マイドライブ\\模写'], copy_sel: ['H:\\マイドライブ\\模写\\矢野茜'], ...over.settings },
  artworks: { 'oekaki_2026-12-16_課題.psd': { kind: 'drill', note: 'メモ' }, 'sub/絵.png': { kind: 'free', note: '' } },
  studies: { 'H:\\マイドライブ\\模写\\a.png': { name: 'a.png' } },
  mistakes: [{ study: 'H:\\マイドライブ\\模写\\a.png' }, { study: '' }],
  ink_checks: { [`${OLD}\\oekaki_2026-12-16_課題.psd`]: { items: [1] }, 'D:\\ほか\\b.png': { items: [2] }, 'file:c.png': { items: [3] } },
  piece_templates: [{ id: 't1', path: `${OLD}\\ひな形\\紙.psd` }, { id: 't2', path: 'H:\\バックアップ\\漫画.psd' }],
  pieces: [
    { id: 'p1', path: `${OLD}\\oekaki_作品_夏.psd`, template: 'builtin:koma' },
    { id: 'p2', path: 'D:\\ほか\\oekaki_作品_冬.psd', template: `${OLD}\\ひな形\\紙.psd` },
    { id: 'p3', path: `${OLD}\\oekaki_作品_春.psd`, template: '' },
  ],
  days: { '2026-12-16': { memo: 'x', copy_offer: ['H:\\マイドライブ\\模写\\a.png'], copy_pick: '' } },
  ...over.rest,
});

test('全部の場所が新しいフォルダになり、ほかの場所のものは変わらない', () => {
  const S = state();
  const before = JSON.stringify(S);
  const r = Relocate.apply(S, move);
  assert.strictEqual(JSON.stringify(S), before, 'もとの記録は変えない');
  assert.strictEqual(r.settings.watch_dir, NEW);
  assert.strictEqual(r.settings.canvas_dir, NEW);
  assert.strictEqual(r.settings.canvas_template, null);
  assert.deepStrictEqual(r.artworks, S.artworks); // フォルダの中の位置で覚えているので、そのまま
  assert.deepStrictEqual(Object.keys(r.ink_checks), [`${NEW}\\oekaki_2026-12-16_課題.psd`, 'D:\\ほか\\b.png', 'file:c.png']);
  assert.deepStrictEqual(r.piece_templates.map((t) => t.path), [`${NEW}\\ひな形\\紙.psd`, 'H:\\バックアップ\\漫画.psd']);
  assert.deepStrictEqual(r.pieces.map((p) => [p.path, p.template]), [
    [`${NEW}\\oekaki_作品_夏.psd`, 'builtin:koma'],
    ['D:\\ほか\\oekaki_作品_冬.psd', `${NEW}\\ひな形\\紙.psd`],
    [`${NEW}\\oekaki_作品_春.psd`, ''],
  ]);
  for (const k of ['studies', 'mistakes', 'days']) assert.deepStrictEqual(r[k], S[k], k);
  assert.deepStrictEqual(r.settings.copy_dirs, S.settings.copy_dirs);
  assert.deepStrictEqual(r.settings.copy_sel, S.settings.copy_sel);
  assert.ok(!JSON.stringify(r).includes('Pictures'), '古い場所が残っていない');
});

test('大文字小文字・区切りの違い・最後の区切りがあっても同じ場所とみなす', () => {
  const m = { from: [{ dir: 'c:/users/ME/pictures/お絵描き練習/', template: null }], to: `${NEW}\\` };
  assert.strictEqual(Relocate.target(`${OLD}\\sub\\a.png`, m), `${NEW}\\sub\\a.png`);
  assert.strictEqual(Relocate.target('C:/Users/me/Pictures/お絵描き練習/sub/a.png', m), `${NEW}\\sub\\a.png`);
  // 名前の頭が同じだけのフォルダ・フォルダそのもの・場所でないもの
  for (const p of [`${OLD}2\\a.png`, OLD, 'builtin:koma', '', null, undefined]) assert.strictEqual(Relocate.target(p, m), null, String(p));
});

test('作品の画面のフォルダと、作る場所が違うとき', () => {
  // 見ているのは、作る場所の1つ上。作る場所だけでなく、上のフォルダごと写す
  const up = 'C:\\Users\\me\\Pictures';
  const a = Relocate.apply(state({ settings: { watch_dir: up, canvas_dir: OLD }, rest: { artworks: { 'お絵描き練習/x.psd': { note: '1' }, 'y.png': { note: '2' } } } }), { from: [{ dir: up, template: null }], to: NEW });
  assert.deepStrictEqual(Object.keys(a.artworks), ['お絵描き練習/x.psd', 'y.png']);
  assert.strictEqual(a.pieces[0].path, `${NEW}\\お絵描き練習\\oekaki_作品_夏.psd`);

  // 見ているのは、作る場所の中のフォルダ：メモの位置に、そのフォルダの名前が付く
  const b = Relocate.apply(state({ settings: { watch_dir: `${OLD}\\png`, canvas_dir: OLD }, rest: { artworks: { 'x.png': { note: '1' } } } }), move);
  assert.deepStrictEqual(b.artworks, { 'png/x.png': { note: '1' } });
  assert.strictEqual(b.settings.watch_dir, NEW);

  // 見ているフォルダは、もう新しい場所の中にあった（作る場所だけ写した）
  const c = Relocate.apply(state({ settings: { watch_dir: `${NEW}\\png`, canvas_dir: OLD }, rest: { artworks: { 'x.png': { note: '1' } } } }), move);
  assert.deepStrictEqual(c.artworks, { 'png/x.png': { note: '1' } });
});

test('ひな形のフォルダからは、ひな形と日付のキャンバスだけが動く', () => {
  const dir = 'D:\\SAI2';
  const m = { from: [{ dir, template: '紙.sai2' }], to: NEW };
  assert.strictEqual(Relocate.target(`${dir}\\紙.sai2`, m), `${NEW}\\紙.sai2`);
  assert.strictEqual(Relocate.target(`${dir}\\oekaki_2026-12-16_課題.sai2`, m), `${NEW}\\oekaki_2026-12-16_課題.sai2`);
  assert.strictEqual(Relocate.target(`${dir}\\ほかの絵.psd`, m), null);
  assert.strictEqual(Relocate.target(`${dir}\\sub\\oekaki_1.psd`, m), null);
  const r = Relocate.apply(state({ settings: { watch_dir: dir, canvas_template: `${dir}\\紙.sai2`, copy_dirs: [dir] } }), m);
  assert.strictEqual(r.settings.canvas_template, `${NEW}\\紙.sai2`);
  assert.deepStrictEqual(r.settings.copy_dirs, [dir]); // 全部は写していないので、模写のフォルダは動かさない
});

test('模写の絵が作品と同じフォルダにあれば、いっしょに書き換える', () => {
  const S = state({
    settings: { copy_dirs: [OLD], copy_sel: [`${OLD}\\模写`] },
    rest: { studies: { [`${OLD}\\模写\\a.png`]: { due: 'd' } }, mistakes: [{ study: `${OLD}\\模写\\a.png` }], days: { d: { copy_offer: [`${OLD}\\模写\\a.png`], copy_pick: `${OLD}\\模写\\a.png` } } },
  });
  const r = Relocate.apply(S, move);
  const p = `${NEW}\\模写\\a.png`;
  assert.deepStrictEqual([r.settings.copy_dirs, r.settings.copy_sel], [[NEW], [`${NEW}\\模写`]]);
  assert.deepStrictEqual(r.studies, { [p]: { due: 'd' } });
  assert.strictEqual(r.mistakes[0].study, p);
  assert.deepStrictEqual(r.days.d, { copy_offer: [p], copy_pick: p });
});

test('大きさの書き方', () => {
  assert.deepStrictEqual([0, 1500, 5 * 1024 * 1024, 300 * 1024 * 1024, 3.25 * 1024 ** 3].map(Relocate.sizeText), ['0KB', '2KB', '5.0MB', '300MB', '3.3GB']);
});

test('写さなかったリンクのフォルダの中を指している記録は、元の場所のまま', () => {
  const m = { ...move, links: [`${OLD}\\手本`] };
  assert.strictEqual(Relocate.target(`${OLD}\\手本\\a.png`, m), null);
  assert.strictEqual(Relocate.target(`${OLD}\\手本`, m), null);
  assert.strictEqual(Relocate.target(`${OLD}\\手本2\\a.png`, m), `${NEW}\\手本2\\a.png`);
});
