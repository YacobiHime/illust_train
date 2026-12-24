'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Study = require('../src/study.js');
const Paper = require('../src/paper.js');

test('ずれの種類：知らないもの・重複・反対向きの両方選びを除く', () => {
  assert.deepStrictEqual(Study.cleanTags(['eye-high', 'nope', 'eye-high', 'tilt']), ['eye-high', 'tilt']);
  // 後から選んだ方が残る
  assert.deepStrictEqual(Study.cleanTags(['eye-high', 'eye-low']), ['eye-low']);
  assert.deepStrictEqual(Study.cleanTags(null), []);
  // すべての種類に、名前と気をつけることがあり、反対向きは互いを指している
  for (const t of Study.MISTAKE_TAGS) {
    assert.ok(t.label && t.tip && t.group, t.id);
    if (t.pair) assert.strictEqual(Study.TAG[t.pair].pair, t.id, t.id);
  }
});

test('模写すると翌日に記憶で描く予定になり、描けるたびに間があく', () => {
  const S = {};
  const p = 'C:\\絵\\a.png';
  let r = Study.record(S, { date: '2026-12-12', kind: 'copy', path: p, tags: ['eye-high'] });
  assert.strictEqual(r.study.name, 'a.png');
  assert.strictEqual(r.study.due, '2026-12-13');
  assert.strictEqual(r.study.copies, 1);
  const steps = [['2026-12-13', '2026-12-16'], ['2026-12-16', '2026-12-23'], ['2026-12-23', '2027-01-06'], ['2027-01-06', '2027-02-05']];
  for (const [day, next] of steps) {
    r = Study.record(S, { date: day, kind: 'memory', path: p, recall: 3 });
    assert.strictEqual(r.study.due, next, day);
  }
  // 30日あけても描けたら、覚えたとして予定から外れる
  r = Study.record(S, { date: '2027-02-05', kind: 'memory', path: p, recall: 3 });
  assert.strictEqual(r.study.learned, true);
  assert.strictEqual(r.study.due, '');
  assert.deepStrictEqual(Study.due(S.studies, '2027-12-31'), []);
  assert.strictEqual(S.mistakes.length, 6);
});

test('半分くらいなら同じ間隔、描けなかったら翌日からやり直し', () => {
  const S = {};
  const p = 'C:/a.png';
  Study.record(S, { date: '2026-12-01', kind: 'copy', path: p });
  Study.record(S, { date: '2026-12-02', kind: 'memory', path: p, recall: 3 }); // → 3日後
  let r = Study.record(S, { date: '2026-12-05', kind: 'memory', path: p, recall: 2 });
  assert.strictEqual(r.study.due, '2026-12-08');
  r = Study.record(S, { date: '2026-12-08', kind: 'memory', path: p, recall: 1 });
  assert.strictEqual(r.study.stage, 0);
  assert.strictEqual(r.study.due, '2026-12-09');
  // もう一度模写したら、最初の段から
  r = Study.record(S, { date: '2026-12-09', kind: 'copy', path: p });
  assert.strictEqual(r.study.due, '2026-12-10');
  assert.strictEqual(r.study.copies, 2);
});

test('原画のパスが無い（貼り付けた画像）ときは、ずれだけ記録する', () => {
  const S = {};
  const r = Study.record(S, { date: '2026-12-12', kind: 'memory', path: null, tags: ['tilt', 'tilt'], note: '  傾いた  ', recall: 9 });
  assert.strictEqual(r.study, null);
  assert.deepStrictEqual(S.studies, {});
  assert.deepStrictEqual(S.mistakes[0], { date: '2026-12-12', kind: 'memory', study: '', tags: ['tilt'], note: '傾いた', recall: 3 });
  // 模写のときは思い出せた度合いは 0
  Study.record(S, { date: '2026-12-12', kind: 'copy', recall: 3 });
  assert.strictEqual(S.mistakes[1].recall, 0);
});

test('今日描き直す原画：期日を過ぎたものも、古い順。外した・覚えたものは出さない', () => {
  const studies = {
    a: { name: 'a', due: '2026-12-12' },
    b: { name: 'b', due: '2026-12-10' },
    c: { name: 'c', due: '2026-12-13' },
    d: { name: 'd', due: '2026-12-01', paused: true },
    e: { name: 'e', due: '', learned: true },
  };
  assert.deepStrictEqual(Study.due(studies, '2026-12-12').map((x) => x.path), ['b', 'a']);
  assert.deepStrictEqual(Study.scheduled(studies).map((x) => x.path), ['b', 'a', 'c', 'e', 'd']);
});

test('ずれやすいところ：直近30日だけを、多い順に数える。ねらいは2回以上のものから', () => {
  const m = [
    { date: '2026-11-01', tags: ['hands', 'hands'] }, // 30日より前
    { date: '2026-11-13', tags: ['eye-high'] },
    { date: '2026-12-01', tags: ['eye-high', 'tilt'] },
    { date: '2026-12-12', tags: ['tilt', 'eye-high'] },
    { date: '2026-12-13', tags: ['hands'] }, // 未来（今日より後）は数えない
  ];
  const t = Study.tendencies(m, '2026-12-12');
  assert.strictEqual(t.total, 3);
  assert.deepStrictEqual(t.items.map((x) => [x.id, x.count]), [['eye-high', 3], ['tilt', 2]]);
  assert.strictEqual(Study.focus(m, '2026-12-12'), 'eye-high');
  assert.strictEqual(Study.focus([{ date: '2026-12-12', tags: ['tilt'] }], '2026-12-12'), null);
  assert.strictEqual(Study.focus([], '2026-12-12'), null);
});

test('次に描く日の言い方', () => {
  assert.strictEqual(Study.whenLabel('2026-12-12', '2026-12-12'), '今日');
  assert.strictEqual(Study.whenLabel('2026-12-13', '2026-12-12'), '明日');
  assert.strictEqual(Study.whenLabel('2026-12-15', '2026-12-12'), '3日後');
  assert.strictEqual(Study.whenLabel('2027-01-06', '2026-12-12'), '1月6日');
  assert.strictEqual(Study.whenLabel('2026-12-10', '2026-12-12'), '2日前から');
  assert.strictEqual(Study.whenLabel('', '2026-12-12'), '');
});

test('期日より前に描いても予定は進まない（描けなかったときだけやり直し）', () => {
  const S = {};
  const p = 'C:/b.png';
  Study.record(S, { date: '2026-12-12', kind: 'copy', path: p }); // 期日 12-13
  for (let i = 0; i < 5; i++) Study.record(S, { date: '2026-12-12', kind: 'memory', path: p, recall: 3 });
  let st = S.studies[p];
  assert.strictEqual(st.stage, 0);
  assert.strictEqual(st.due, '2026-12-13');
  assert.strictEqual(st.learned, false);
  assert.strictEqual(st.memories, 5);
  // 期日の日に描けたら進む
  Study.record(S, { date: '2026-12-13', kind: 'memory', path: p, recall: 3 });
  assert.strictEqual(S.studies[p].due, '2026-12-16');
  // 期日前でも、描けなかったら翌日から
  Study.record(S, { date: '2026-12-14', kind: 'memory', path: p, recall: 1 });
  st = S.studies[p];
  assert.strictEqual(st.stage, 0);
  assert.strictEqual(st.due, '2026-12-15');
});

// 決まった順に 0〜1 を返す（テスト用の乱数）
const seq = (...xs) => { let i = 0; return () => xs[i++ % xs.length]; };

test('模写の候補：フォルダ名（絵師）と枚数', () => {
  assert.strictEqual(Study.groupOf('矢野茜/a.png'), '矢野茜');
  assert.strictEqual(Study.groupOf('矢野茜/設定画/a.png'), '矢野茜');
  assert.strictEqual(Study.groupOf('a.png'), '');
  assert.deepStrictEqual(Study.groups([
    { rel: '武内崇/1.png' }, { rel: '矢野茜/1.png' }, { rel: '矢野茜/2.png' }, { rel: 'x.png' },
  ]).map((g) => `${g.name}:${g.count}`), ['武内崇:1', '矢野茜:2']);
});

test('模写の候補：まだ模写していない・最近出していない絵を先に、なるべく違うフォルダから', () => {
  const items = [
    { path: 'A1', rel: 'A/1.png' }, { path: 'A2', rel: 'A/2.png' }, { path: 'A3', rel: 'A/3.png' },
    { path: 'B1', rel: 'B/1.png' }, { path: 'C1', rel: 'C/1.png' }, { path: 'C2', rel: 'C/2.png' },
  ];
  const state = {
    studies: { B1: { copies: 1 } }, // 模写したことがある
    days: {
      '2026-12-10': { copy_offer: ['C1'] }, // 2日前に出した
      '2026-11-01': { copy_offer: ['A1'] }, // 14日より前は数えない
      '2026-12-12': { copy_offer: ['A2'] }, // 今日の分は数えない
    },
  };
  const rnd = () => 0.5;
  const out = Study.makeOffer(items, state, '2026-12-12', { rnd });
  assert.strictEqual(out.length, 3);
  // まだのもの（A1 A2 A3 C2）から、A と C の両方を含む。B1（模写済み）と C1（最近出した）は入らない
  assert.ok(!out.includes('B1') && !out.includes('C1'), out.join());
  assert.ok(out.some((p) => p.startsWith('A')) && out.includes('C2'), out.join());
  // 絵師で絞る
  const onlyC = Study.makeOffer(items, state, '2026-12-12', { group: 'C', rnd });
  assert.deepStrictEqual(onlyC, ['C2', 'C1']);
  // 足りないときは、模写した絵も出す
  const few = Study.makeOffer(items.slice(3, 4), state, '2026-12-12', { rnd });
  assert.deepStrictEqual(few, ['B1']);
  assert.deepStrictEqual(Study.makeOffer([], state, '2026-12-12'), []);
});

test('模写の候補：引き直しでは今の候補を後回しにする', () => {
  const items = ['1', '2', '3', '4', '5', '6'].map((x) => ({ path: x, rel: x + '.png' }));
  const first = Study.makeOffer(items, {}, '2026-12-12', { rnd: seq(0.1, 0.2, 0.3, 0.4, 0.5, 0.6) });
  assert.deepStrictEqual(first, ['1', '2', '3']);
  const again = Study.makeOffer(items, {}, '2026-12-12', { exclude: first, rnd: seq(0.1, 0.2, 0.3, 0.4, 0.5, 0.6) });
  assert.deepStrictEqual(again, ['4', '5', '6']);
  // 4枚しかないときは、新しい1枚＋今の候補から
  const four = Study.makeOffer(items.slice(0, 4), {}, '2026-12-12', { exclude: first, rnd: seq(0.1, 0.2, 0.3, 0.4) });
  assert.strictEqual(four[0], '4');
  assert.strictEqual(four.length, 3);
  // 同じパスが2つあっても1回だけ
  assert.deepStrictEqual(Study.makeOffer([{ path: 'x', rel: 'x' }, { path: 'x', rel: 'x' }], {}, '2026-12-12'), ['x']);
});

test('模写用フォルダ：前の1つだけの設定を移し、選んだフォルダの絵だけで引く', () => {
  // 前の版（copy_dir と絵師）からの移し替え
  assert.deepStrictEqual(Study.copyFolders({ copy_dir: 'G:\\模写', copy_group: '矢野茜' }), { dirs: ['G:\\模写'], sel: ['G:\\模写\\矢野茜'] });
  assert.deepStrictEqual(Study.copyFolders({ copy_dir: 'G:\\模写', copy_group: '' }), { dirs: ['G:\\模写'], sel: ['G:\\模写'] });
  // 同じフォルダは1つに。外したフォルダの中の選択は消える
  assert.deepStrictEqual(Study.copyFolders({ copy_dirs: ['G:\\a', 'g:/a/', 'D:\\b'], copy_sel: ['G:\\a\\x', 'C:\\gone', 'g:\\A\\x'] }), { dirs: ['G:\\a', 'D:\\b'], sel: ['G:\\a\\x'] });
  assert.deepStrictEqual(Study.copyFolders({}), { dirs: [], sel: [] });

  const roots = [
    { dir: 'G:\\a', items: [
      { path: 'G:\\a\\矢野茜\\1.png', rel: '矢野茜/1.png' },
      { path: 'G:\\a\\矢野茜\\2.png', rel: '矢野茜/2.png' },
      { path: 'G:\\a\\武内崇\\3.png', rel: '武内崇/3.png' },
      { path: 'G:\\a\\4.png', rel: '4.png' },
    ] },
    { dir: 'D:\\b', items: [{ path: 'D:\\b\\5.jpg', rel: '5.jpg' }] },
    { dir: 'E:\\c', items: null }, // まだ読めていない
  ];
  const opts = Study.folderOptions(roots);
  assert.deepStrictEqual(opts.map((o) => [o.label, o.count, o.sub]), [
    ['a', 4, false], ['a / 武内崇', 1, true], ['a / 矢野茜', 2, true], ['b', 1, false], ['c', null, false],
  ]);
  const paths = (sel) => Study.selectedItems(roots, sel).map((i) => i.path).sort();
  assert.deepStrictEqual(paths(['G:\\a\\矢野茜', 'D:\\b']), ['D:\\b\\5.jpg', 'G:\\a\\矢野茜\\1.png', 'G:\\a\\矢野茜\\2.png']);
  assert.strictEqual(paths(['G:\\a']).length, 4);
  // フォルダ全体と、その中の絵師を両方選んでも、同じ絵は1つ
  assert.strictEqual(paths(['G:\\a', 'G:\\a\\矢野茜']).length, 4);
  assert.deepStrictEqual(paths([]), []);
  // 似た名前のフォルダ（G:\a2）は中に入らない
  assert.strictEqual(Study.inDir('G:\\a2\\x.png', 'G:\\a'), false);
  // くじ：選んだフォルダの絵から3枚、違うフォルダからなるべく出す
  const items = Study.selectedItems(roots, ['G:\\a', 'D:\\b']);
  const offer = Study.makeOffer(items, { studies: {}, days: {} }, '2026-12-16', { rnd: () => 0.5 });
  assert.strictEqual(offer.length, 3);
  assert.strictEqual(new Set(offer.map((p) => p.split('\\').slice(0, -1).join('\\'))).size, 3);
});

test('項目ごとのキャンバスの名前から、作品の種類', () => {
  assert.strictEqual(Study.kindFromName('oekaki_2026-12-16_課題.psd'), 'drill');
  assert.strictEqual(Study.kindFromName('sub/oekaki_2026-12-16_ウォームアップ.sai2'), 'warmup');
  assert.strictEqual(Study.kindFromName('oekaki_2026-12-16_自由描き.png'), 'free');
  assert.strictEqual(Study.kindFromName('oekaki_2026-12-16_自由描き'), 'free');
  // 1日1枚のキャンバス・ほかの絵は分からない
  assert.strictEqual(Study.kindFromName('oekaki_作品_夏の一枚 (2).psd'), 'piece');
  assert.strictEqual(Study.kindFromName('sub/oekaki_作品_oekaki_2026-12-16_課題.png'), 'piece');
  assert.strictEqual(Study.kindFromName('oekaki_2026-12-16.psd'), '');
  assert.strictEqual(Study.kindFromName('2026-12-16_課題メモ.png'), '');
  assert.strictEqual(Study.kindFromName(''), '');
});

test('スマホで撮った紙の名前：種類と、何枚目か・その日の合計の分', () => {
  for (const k of Paper.KINDS) {
    const name = Paper.fileName({ day: '2026-12-24', kind: k.id, n: 2 }, 30);
    assert.strictEqual(Study.kindFromName(`sub/${name}`), k.id, name);
    assert.deepStrictEqual(Study.paperOf(name), { n: 2, min: 30 });
  }
  // タイマーを使っていない日・Drive に2回保存した・スキャンの2ページ目
  assert.deepStrictEqual(Study.paperOf('oekaki_2026-12-24_模写_紙10.jpg'), { n: 10, min: 0 });
  assert.deepStrictEqual(Study.paperOf('oekaki_2026-12-24_課題_紙1_計30分 (1).jpg'), { n: 1, min: 30 });
  assert.strictEqual(Study.kindFromName('oekaki_2026-12-24_課題_紙1_計30分(1).jpg'), 'drill');
  // 紙ではないもの
  for (const n of ['oekaki_2026-12-24_課題.psd', 'oekaki_作品_oekaki_2026-12-24_課題_紙1.jpg', '紙1.jpg', 'oekaki_2026-12-24_課題_紙.jpg', '', null]) {
    assert.strictEqual(Study.paperOf(n), null, String(n));
  }
  assert.strictEqual(Study.kindFromName('oekaki_2026-12-24_課題_紙1_メモ.jpg'), '');
});

test('今日の絵と、同じ種類の1週間前・1か月前の絵', () => {
  const it = (date, name) => ({ date, rel: name, path: `C:\\a\\${name}` });
  const items = [
    it('2026-12-16', 'oekaki_2026-12-16_課題.psd'),
    it('2026-12-16', 'oekaki_2026-12-16_自由描き.psd'),
    it('2026-12-10', 'oekaki_2026-12-10_課題.psd'), // 6日前
    it('2026-12-08', 'oekaki_2026-12-08_課題.psd'), // 8日前（7日に同じくらい近い→先に見つけた6日前）
    it('2026-12-02', 'oekaki_2026-12-02_課題.psd'), // 14日前（1週間の範囲の外）
    it('2026-11-15', 'oekaki_2026-11-15_課題.psd'), // 31日前
    it('2026-11-18', 'oekaki_2026-11-18_ウォームアップ.psd'),
    it('2026-10-01', 'oekaki_2026-10-01_自由描き.psd'), // 76日前（1か月の範囲の外）
  ];
  const r = Study.comparePicks(items, '2026-12-16', (i) => Study.kindFromName(i.rel));
  assert.deepStrictEqual(r.map((x) => x.kind), ['drill', 'free']); // 今日描いた種類だけ。課題が先
  assert.strictEqual(r[0].week.date, '2026-12-10');
  assert.strictEqual(r[0].month.date, '2026-11-15');
  assert.strictEqual(r[1].week, null);
  assert.strictEqual(r[1].month, null);
  assert.deepStrictEqual(Study.comparePicks([], '2026-12-16', () => 'drill'), []);
});
