'use strict';
// 定点観測：月に1回、同じお題を同じ条件で描いて、月ごとに並べて上達を見る。
// メイン窓とテスト（node）で同じものを使う。
//
// 記録（state.json）
//   fixed_themes … [{ id, name, desc, minutes, added: 'YYYY-MM-DD', archived }]
//   artworks[rel].fixed … その作品が、どのお題の定点観測か（お題の id。空なら定点観測ではない）
// 作品の日付（ファイル名の日付、無ければ更新日時）の月を、その絵の月とする。

const Fixed = (() => {
  /** 最初に用意するお題。目標がキャラクターの絵なので、顔と全身 */
  const DEFAULT_THEMES = [
    { id: 'face', name: 'キャラの顔（正面・斜め・横）', desc: '何も見ずに、同じキャラの顔を正面・斜め・横の3つ描く', minutes: 15 },
    { id: 'figure', name: '全身の立ちポーズ', desc: '何も見ずに、立っている人を全身で1人描く（服や髪型は自由）', minutes: 15 },
  ];
  /** 並べて見せる月の数の上限（それより前は「最初の月」だけ残す） */
  const MAX_MONTHS = 24;

  const monthOf = (date) => String(date || '').slice(0, 7);

  /** 'YYYY-MM' に n か月足す */
  function addMonths(ym, n) {
    const [y, m] = ym.split('-').map(Number);
    const t = y * 12 + (m - 1) + n;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
  }

  /** a から b までの月（両端を含む、古い順）。a が b より後なら空 */
  function monthsBetween(a, b) {
    const out = [];
    for (let m = a; m <= b && out.length < 1200; m = addMonths(m, 1)) out.push(m);
    return out;
  }

  /** 最初のお題（その日の日付を付けた写し） */
  const seed = (today) => DEFAULT_THEMES.map((t) => ({ ...t, added: today, archived: false }));

  /** 名前から、ほかと重ならない id を作る */
  function newId(themes, now = Date.now()) {
    const used = new Set(themes.map((t) => t.id));
    let id = `t${now.toString(36)}`;
    for (let i = 2; used.has(id); i++) id = `t${now.toString(36)}-${i}`;
    return id;
  }

  /** お題の絵を月ごとに分ける。Map 月 → その月の絵（古い順）。items … 作品の一覧（新しい順でも古い順でもよい） */
  function byMonth(themeId, artworks, items) {
    const map = new Map();
    const list = items
      .filter((i) => artworks[i.rel] && artworks[i.rel].fixed === themeId)
      .sort((p, q) => (p.date < q.date ? -1 : p.date > q.date ? 1 : (p.mtime || 0) - (q.mtime || 0)));
    for (const i of list) {
      const m = monthOf(i.date);
      if (!map.has(m)) map.set(m, []);
      map.get(m).push(i);
    }
    return map;
  }

  /**
   * 並べて見せる月。最初に描いた月（無ければお題を足した月）から今月まで。
   * 長くなったら、最初の月と、最近の MAX_MONTHS-1 か月だけにする（gap … 間を省いたか）
   */
  function timeline(theme, artworks, items, nowMonth) {
    const map = byMonth(theme.id, artworks, items);
    const drawn = [...map.keys()].sort();
    let start = drawn[0] || monthOf(theme.added) || nowMonth;
    if (theme.added && monthOf(theme.added) < start) start = monthOf(theme.added);
    const end = drawn.length && drawn[drawn.length - 1] > nowMonth ? drawn[drawn.length - 1] : nowMonth;
    let months = monthsBetween(start, end);
    let gap = false;
    if (months.length > MAX_MONTHS) {
      months = [months[0], ...months.slice(months.length - (MAX_MONTHS - 1))];
      gap = true;
    }
    return { months: months.map((m) => ({ month: m, items: map.get(m) || [] })), gap, count: drawn.length };
  }

  const active = (themes) => themes.filter((t) => !t.archived);

  /** その月に描いたか */
  const doneIn = (theme, artworks, items, month) => byMonth(theme.id, artworks, items).has(month);

  /** その月にまだ描いていないお題 */
  const pending = (themes, artworks, items, month) => active(themes).filter((t) => !doneIn(t, artworks, items, month));

  /**
   * 見比べる2枚 [前, 後]。which = 'prev' … 描いた最後の月と、その前に描いた月（それぞれ月の最後の絵）。
   * 'first' … いちばん最初の絵と、いちばん新しい絵。足りなければ null
   */
  function pair(themeId, artworks, items, which) {
    const map = byMonth(themeId, artworks, items);
    const months = [...map.keys()].sort();
    if (which === 'first') {
      const all = months.flatMap((m) => map.get(m));
      return all.length >= 2 ? [all[0], all[all.length - 1]] : null;
    }
    if (months.length < 2) return null;
    const last = (m) => { const l = map.get(m); return l[l.length - 1]; };
    return [last(months[months.length - 2]), last(months[months.length - 1])];
  }

  /** 入力されたお題をととのえる。名前が空なら null */
  function cleanTheme(t) {
    const name = String(t.name || '').trim().slice(0, 40);
    if (!name) return null;
    const minutes = Math.round(Number(t.minutes));
    return {
      ...t,
      name,
      desc: String(t.desc || '').trim().slice(0, 120),
      minutes: Number.isFinite(minutes) ? Math.min(120, Math.max(1, minutes)) : 15,
    };
  }

  return {
    DEFAULT_THEMES, MAX_MONTHS,
    monthOf, addMonths, monthsBetween, seed, newId,
    byMonth, timeline, active, doneIn, pending, pair, cleanTheme,
  };
})();

if (typeof module !== 'undefined') module.exports = Fixed;
