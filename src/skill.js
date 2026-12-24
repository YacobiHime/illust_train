'use strict';
// 線の上達：どの絵を測るか・測った値のまとめ方・言葉での説明。
// メイン窓とテスト（node）で同じものを使う。画面は check.js、測り方は strokes.js と inkcheck.js。
//
// 測るのは、線を引く練習の絵だけ（ウォームアップと、線・楕円の課題）。
// 自由描き・模写・作品は、線をまっすぐ引くための絵ではないので測らない。

const Skill = (() => {
  /** 線・楕円の演習 → 測るもの（sets … 重ね線の束、lines … 1回ずつ引いた線、ellipses … 楕円） */
  const WANT = {
    'l1-superimposed': 'sets',
    'l1-ghosted-lines': 'lines',
    'l1-ghosted-planes': 'lines',
    'l1-ellipse-tables': 'ellipses',
    'l1-ellipses-in-planes': 'ellipses',
    'l1-funnels': 'ellipses',
  };
  const LINE_EXERCISES = Object.keys(WANT);
  const ALL = ['sets', 'lines', 'ellipses'];

  /**
   * 線の練習の絵か。kind … 作品の種類、day … その日の記録、ex … 記録に付いた演習、
   * manual … 種類を自分で付けた絵（その日の演習の記録が無ければ、どの演習か分からないので全部測る）
   * → { exs（その絵で練習した線・楕円の演習）, want（測るもの） }。練習の絵でなければ null
   */
  function practice(kind, day, { ex = '', manual = false } = {}) {
    if (kind !== 'warmup' && kind !== 'drill') return null;
    const d = day || {};
    const ids = kind === 'warmup' ? d.warmup_picks || [] : [...Object.keys(d.drill_sec || {}), ...Object.keys(d.drill_counts || {})];
    const exs = [...new Set([...ids, ex])].filter((id) => WANT[id]);
    if (exs.length) return { exs, want: [...new Set(exs.map((id) => WANT[id]))] };
    return manual && !ids.length ? { exs, want: [...ALL] } : null;
  }

  // ---------- まとめ ----------
  const med = (a) => {
    const s = a.filter(Number.isFinite).sort((x, y) => x - y);
    if (!s.length) return NaN;
    const h = Math.floor(s.length / 2);
    return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
  };

  /**
   * 見る値。どれも小さいほどよい。
   * of … 楕円・直線・重ね線の束のどれから取るか、f … 値、good・ok … よい・まずまずの目安（%。このアプリでの目安）
   */
  const METRICS = [
    { key: 'bow', of: 'line', f: 'bow', label: 'まっすぐさ', sub: '曲がり', unit: '本', good: 1, ok: 2.5 },
    { key: 'wob', of: 'line', f: 'wob', label: 'なめらかさ', sub: 'ぶれ', unit: '本', good: 0.25, ok: 0.5 },
    { key: 'set', of: 'set', f: 'spread', label: '重ね線のまとまり', sub: '束の幅', unit: '組', good: 3, ok: 6 },
    { key: 'err', of: 'ellipse', f: 'err', label: '楕円の形', sub: 'ずれ', unit: '個', good: 3, ok: 6 },
    { key: 'es', of: 'ellipse', f: 'spread', label: '楕円の重なり', sub: '重ねた線の幅', unit: '個', good: 6, ok: 12 },
  ];
  const typeOf = (it) => (it.kind === 'line' && it.m && it.m.set ? 'set' : it.kind);
  const values = (items, mt) => (items || []).filter((i) => typeOf(i) === mt.of).map((i) => i.m[mt.f]).filter(Number.isFinite);

  /** 1枚（か何枚か）の絵のまとめ → { bow: { n, v }, … }（v … 中央値。測ったものが無い値は入れない） */
  function summary(items) {
    const out = {};
    for (const mt of METRICS) {
      const v = values(items, mt);
      if (v.length) out[mt.key] = { n: v.length, v: med(v) };
    }
    return out;
  }

  /** 前の絵の値：list（新しい順の記録）から、その値のある絵を 5枚まで取った中央値。無ければ null */
  function usual(list, key, max = 5) {
    const mt = METRICS.find((m) => m.key === key);
    const v = list.map((c) => med(values(c.items, mt))).filter(Number.isFinite).slice(0, max);
    return v.length ? { v: med(v), n: v.length } : null;
  }

  /** 前と比べて → 'better' / 'same' / 'worse'（1割までの違いは、同じくらい） */
  function compare(now, before) {
    if (!(before > 0)) return 'same';
    const d = (now - before) / before;
    return d <= -0.1 ? 'better' : d >= 0.1 ? 'worse' : 'same';
  }

  const levelOf = (mt, v) => (v <= mt.good ? 'good' : v <= mt.ok ? 'ok' : 'off');
  const metric = (key) => METRICS.find((m) => m.key === key);
  /** 1つの線・楕円のでき：いちばん悪い値で決める → 'good' / 'ok' / 'off' */
  function level(it) {
    const keys = { line: ['bow', 'wob'], set: ['set'], ellipse: ['err'] }[typeOf(it)] || [];
    const ls = keys.map((k) => levelOf(metric(k), it.m[metric(k).f]));
    return ls.includes('off') ? 'off' : ls.includes('ok') ? 'ok' : 'good';
  }
  /** でき具合の並べ替えに使う数（小さいほどよい） */
  function score(it) {
    const keys = { line: ['bow', 'wob'], set: ['set'], ellipse: ['err'] }[typeOf(it)] || [];
    return Math.max(...keys.map((k) => it.m[metric(k).f] / metric(k).ok));
  }

  /** % を、身近な大きさに言いかえる：10cm の線・直径 10cm の楕円なら何 mm か */
  function plain(key, v) {
    const mm = (x) => `約${x < 0.95 ? x.toFixed(1) : Math.round(x * 2) / 2}mm`;
    if (key === 'bow') return `10cmの線なら、真ん中が${mm(v)}ふくらむ`;
    if (key === 'wob') return `10cmの線なら、${mm(v)}ずつ揺れる`;
    if (key === 'set') return `10cmの線なら、束の幅が${mm(v)}`;
    if (key === 'err') return `直径10cmの楕円なら、${mm(v / 2)}ずれる`;
    return `直径10cmの楕円なら、重ねた線の幅が${mm(v / 2)}`;
  }

  /** 次に意識すること：目安からいちばん離れている値を1つだけ選ぶ。どれも目安に入っていれば、そう伝える */
  const TIPS = {
    bow: '線が弓なりになりやすいようです。手首ではなく肩から腕ごと動かし、ペン先ではなく終わりの点を見て引いてみましょう。',
    wob: '線がふるえ気味です。ゆっくりなぞると揺れやすいので、空中で何度か素振りしてから、止まらずに一気に引いてみましょう。外れても引き直さなくて大丈夫です。',
    set: '重ね線が広がり気味です。始めの点に毎回きちんとペン先を置いてから、急がずに引き始めましょう。終わりの側が開くのは自然なので、始まりがそろえば十分です。',
    err: '楕円の形がゆがみ気味です。素振りで同じ軌道を回ってから、2周で止めてみましょう。',
    es: '楕円の重なりが広がり気味です。大きさを決めてから素振りし、2周の間は同じ軌道をなぞりましょう。',
  };
  function advice(sum) {
    const all = METRICS.filter((m) => sum[m.key]).map((m) => ({ key: m.key, r: sum[m.key].v / m.good }));
    if (!all.length) return null;
    const w = all.sort((a, b) => b.r - a.r)[0];
    return w.r > 1 ? { key: w.key, text: TIPS[w.key] } : { key: '', text: 'どの値も目安に入っています。同じ調子で、線を少し長くしてみましょう。' };
  }

  return { WANT, LINE_EXERCISES, METRICS, practice, med, typeOf, values, summary, usual, compare, metric, level, levelOf, score, plain, advice };
})();

if (typeof module !== 'undefined') module.exports = Skill;
