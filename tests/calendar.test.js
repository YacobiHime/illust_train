// 記録の画面のカレンダー（calendar.js）と、課題の絵を保存したあとに線のうまさを自動で測る仕組み（check.js）のテスト
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Calendar = require('../src/calendar.js');
const Progress = require('../src/progress.js');
const Ink = require('../src/inkcheck.js');
const Strokes = require('../src/strokes.js');
const Skill = require('../src/skill.js');
const Study = require('../src/study.js');

test('月のマスは月曜はじまりで、月の外は null', () => {
  // 2026年12月1日は火曜
  const w = Calendar.monthGrid(2026, 12);
  assert.strictEqual(w[0][0], null);
  assert.strictEqual(w[0][1], '2026-12-01');
  assert.ok(w.every((wk) => wk.length === 7));
  const keys = w.flat().filter(Boolean);
  assert.strictEqual(keys.length, 31);
  assert.strictEqual(keys[30], '2026-12-31');
  // 2月（うるう年でない）
  assert.strictEqual(Calendar.monthGrid(2027, 2).flat().filter(Boolean).length, 28);
  assert.deepStrictEqual(Calendar.shift(2026, 12, 1), { y: 2027, m: 1 });
  assert.deepStrictEqual(Calendar.shift(2027, 1, -1), { y: 2026, m: 12 });
});

test('日のまとめ：課題の時間と数、学んだ・完了した演習、測った絵、作品', () => {
  const S = {
    days: {
      '2026-12-20': {
        checks: { drill: true }, draw_sec: 1500, mood_before: 2, mood_after: 4, memo: 'よし',
        drill_sec: { 'l1-ghosted-lines': 600 }, drill_counts: { 'l1-ghosted-lines': { base: 4, last: 30 } },
      },
      '2026-12-19': { rest: true },
    },
    ex_progress: {
      'l1-ghosted-lines': { learned: true, learned_on: '2026-12-18', done_on: '2026-12-20' },
      'l0-read': { learned: true, learned_on: '2026-12-20', done_on: '2026-12-20' },
    },
    ink_checks: {
      'C:/a/oekaki_2026-12-20_課題.psd': { date: '2026-12-20', name: 'a', ex: 'l1-ghosted-lines', items: [{ kind: 'line', m: { wob: 1 } }] },
      'C:/a/empty.png': { date: '2026-12-20', name: 'b', items: [] },
    },
  };
  const items = [{ date: '2026-12-20', rel: 'x_課題' }, { date: '2026-12-20', rel: 'y' }, { date: '2026-12-18', rel: 'z' }];
  const ctx = { items, kindOf: (i) => (i.rel.includes('課題') ? 'drill' : 'free') };
  const d = Calendar.dayInfo(S, '2026-12-20', ctx);
  assert.strictEqual(d.sec, 1500);
  assert.deepStrictEqual(d.ex['l1-ghosted-lines'], { sec: 600, count: 26 });
  assert.deepStrictEqual(d.done.sort(), ['l0-read', 'l1-ghosted-lines']);
  assert.deepStrictEqual(d.learned, ['l0-read']);
  assert.strictEqual(d.ink.length, 1);
  assert.deepStrictEqual(d.art, { drill: 1, free: 1 });
  assert.strictEqual(d.artTotal, 2);
  assert.ok(d.any);
  assert.strictEqual(Calendar.level(d), 3);
  // 休み券の日は色を付けない
  const rest = Calendar.dayInfo(S, '2026-12-19', ctx);
  assert.ok(rest.rest && rest.any);
  assert.strictEqual(Calendar.level(rest), 0);
  // 記録の無い日
  const none = Calendar.dayInfo(S, '2026-12-01', ctx);
  assert.ok(!none.any);
  assert.strictEqual(Calendar.level(none), 0);
  // 月のまとめ（今日より後は数えない）
  const m = Calendar.monthSummary(S, 2026, 12, '2026-12-20', ctx);
  // 18日は作品を保存して学んだ日、19日は休み券だけの日（描いた日に入れない）
  assert.deepStrictEqual(m, { days: 2, sec: 1500, done: 2, learned: 2, inks: 1 });
  assert.ok(!rest.drew && d.drew);
  assert.strictEqual(Calendar.minText(1500), '25分');
  assert.strictEqual(Calendar.minText(5400), '1時間30分');
  assert.strictEqual(Calendar.minText(3600), '1時間');
});

test('完了した日は最初の1回だけ記録し、前の版で完了にした演習には付けない', () => {
  const S = { ex_progress: { b: { legacy: true } } };
  Progress.markDone(S, ['a', 'b'], '2026-12-20');
  Progress.markDone(S, ['a'], '2026-12-21');
  assert.strictEqual(S.ex_progress.a.done_on, '2026-12-20');
  assert.ok(!S.ex_progress.b.done_on);
});

// check.js はブラウザ用なので、画面の部品をまねて読み込む
function loadCheck(S) {
  const src = fs.readFileSync(path.join(__dirname, '../src/check.js'), 'utf8');
  const el = { classList: { contains: () => false, toggle() {} }, innerHTML: '', textContent: '' };
  const env = {
    S, save: () => {}, toast: () => {}, $: () => el, $$: () => [], G: { items: [] }, Ink, Strokes, Skill, Study,
    Backend: {}, todayKey: '2026-12-20', loadGallery: async () => {},
    esc: (s) => String(s), jpDate: (k) => k, showTab: () => {},
  };
  return new Function(...Object.keys(env), `${src}; return Check;`)(...Object.values(env));
}

/** 白い紙に、少しずつ曲がった横線を n 本描いた画像（bend … 真ん中のふくらみの画素） */
function linesImage(n, bend) {
  const W = 600, H = 60 + n * 50;
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let k = 0; k < n; k++) {
    const y0 = 40 + k * 50;
    for (let x = 60; x < 540; x++) {
      const t = (x - 60) / 480;
      const y = Math.round(y0 + bend * 4 * t * (1 - t));
      for (let dy = -1; dy <= 1; dy++) {
        const i = ((y + dy) * W + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = 20;
      }
    }
  }
  return { width: W, height: H, data };
}

test('課題の絵を自動で測って記録し、前の絵と比べられる。手で囲んだ結果は残す', () => {
  const S = { ink_checks: {} };
  const Check = loadCheck(S);
  const manual = { kind: 'ellipse', m: { auto: 0, bx: 0, by: 0, bw: 5, bh: 5, err: 2, spread: 1, cx: 2, cy: 2, a: 2, b: 1, th: 0 } };
  // 楕円だけの新しい絵があっても、直線は直線を測った前の絵と比べる
  S.ink_checks['C:/a/ell.png'] = { date: '2026-12-19', name: 'ell.png', items: [{ ...manual, m: { ...manual.m, bx: 50 } }] };
  S.ink_checks['C:/a/old.png'] = { date: '2026-12-18', name: 'old.png', items: [{ kind: 'line', m: { auto: 1, wob: 3, bow: 4, spread: 1 } }] };
  S.ink_checks['C:/a/oekaki_2026-12-20_課題.psd'] = { date: '2026-12-20', name: 'x', items: [manual] };
  const r = Check.autoRecord({ path: 'C:/a/oekaki_2026-12-20_課題.psd', name: 'oekaki_2026-12-20_課題.psd', date: '2026-12-20', ex: 'l1-ghosted-lines' }, linesImage(4, 6), 0.5);
  assert.strictEqual(r.found, 4);
  const rec = S.ink_checks['C:/a/oekaki_2026-12-20_課題.psd'];
  assert.strictEqual(rec.ex, 'l1-ghosted-lines');
  assert.strictEqual(rec.items.length, 5, '手で囲んだ楕円は残る');
  // 座標は元の画像の画素（0.5 倍に縮めて測ったので 2 倍に戻す）
  const ln = rec.items.find((i) => i.kind === 'line');
  assert.ok(ln.m.len > 900 && ln.m.len < 1000, `len ${ln.m.len}`);
  assert.ok(r.now.bow.v > 0.5, `bow ${r.now.bow.v}`);
  assert.strictEqual(r.prev.wob.v, 3);
  assert.strictEqual(r.prev.err.v, 2);
  assert.match(Check.autoText(r), /なめらかさ（ぶれ）0\.\d+%［いつもは 3\.0%］/);
  // 測り直すと、自動の結果は入れ替わる（増えない）
  Check.autoRecord({ path: 'C:/a/oekaki_2026-12-20_課題.psd', name: 'x', date: '2026-12-20', ex: 'l1-ghosted-lines' }, linesImage(4, 0), 0.5);
  assert.strictEqual(S.ink_checks['C:/a/oekaki_2026-12-20_課題.psd'].items.length, 5);
  // 何も無い絵：何も見つからなかったことだけを残し（何度も測り直さない）、その旨を知らせる
  const blank = Check.autoRecord({ path: 'C:/a/blank.png', name: 'blank.png', date: '2026-12-20', ex: '' }, { width: 100, height: 100, data: new Uint8ClampedArray(40000).fill(255) }, 1);
  assert.strictEqual(blank.found, 0);
  assert.deepStrictEqual(S.ink_checks['C:/a/blank.png'].items, []);
  assert.match(Check.autoText(blank), /見つからなかった/);
});

test('うまさのグラフ：絵ごとの中央値を古い順に並べ、はじめと最近を比べる', () => {
  const S = { ink_checks: {} };
  const wob = [4, 3.6, 3.2, 2.5, 2.2, 2.0];
  wob.forEach((w, i) => {
    S.ink_checks[`C:/a/${i}.png`] = {
      date: `2026-12-0${i + 1}`, name: `${i}.png`,
      items: [{ kind: 'line', m: { wob: w, bow: 1, spread: 1 } }, { kind: 'line', m: { wob: w + 10, bow: 1, spread: 1 } }, { kind: 'line', m: { wob: w - 0.1, bow: 1, spread: 1 } }],
    };
  });
  const Check = loadCheck(S);
  const s = Check.series('wob');
  assert.deepStrictEqual(s.map((p) => p.v), wob);
  assert.strictEqual(s[0].date, '2026-12-01');
  assert.strictEqual(Check.series('err').length, 0);
  const html = Check.chartHtml('wob');
  assert.match(html, /はじめの3枚 3\.6% → 最近の3枚 2\.2%/);
  assert.match(html, /小さく（よく）なっています/);
  assert.strictEqual((html.match(/class="ckc-dot"/g) || []).length, 6);
  assert.strictEqual(Check.chartHtml('err'), '');
});

test('線の上達：自由描き・模写・作品は測らない。前の版で測った自由描きも、グラフに入れない', () => {
  const S = { ink_checks: {}, artworks: { 'photo.jpg': { kind: 'drill' }, 'oekaki_2026-12-20_課題.psd': { kind: 'free' } },
    days: { '2026-12-20': { warmup_picks: ['l1-ghosted-lines'], drill_sec: { 'l1-ghosted-planes': 60 } } } };
  const Check = loadCheck(S);
  const of = (rel, date = '2026-12-20') => Check.practiceOf({ rel, path: `C:/a/${rel}`, date });
  assert.deepStrictEqual(of('oekaki_2026-12-20_ウォームアップ.psd').want, ['lines']);
  assert.strictEqual(of('oekaki_2026-12-20_自由描き.psd'), null);
  assert.strictEqual(of('oekaki_作品_夏.psd'), null);
  assert.strictEqual(of('memo.png'), null);
  assert.strictEqual(of('photo.jpg', '2026-12-10').want.length, 3, '種類を課題にした写真は測る');
  assert.strictEqual(of('oekaki_2026-12-20_課題.psd'), null, '自分で自由描きにした絵は測らない');
  const items = [{ kind: 'line', m: { wob: 1, bow: 1, spread: 1 } }];
  S.ink_checks['C:/a/oekaki_2026-12-19_自由描き.psd'] = { date: '2026-12-19', name: 'f', items };
  S.ink_checks['C:/a/oekaki_2026-12-19_ウォームアップ.psd'] = { date: '2026-12-19', name: 'w', items };
  S.ink_checks['C:/a/oekaki_2026-12-20_課題.psd'] = { date: '2026-12-20', name: 'd', items };
  assert.deepStrictEqual(Check.series('wob').map((p) => p.name), ['w'], '自由描き・自由描きに変えた絵は入れない');
});
