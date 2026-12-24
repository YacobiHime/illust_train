'use strict';
// 記録の画面の「カレンダー」（1か月ぶん）。
// 日ごとに、描いた時間（タイマーと紙）・課題（演習ごとの時間と数えた形）・学んだ／完了した演習・測った線のうまさ・
// 保存した絵・ドリル・気分・メモをまとめる。
// まとめる計算（monthGrid・dayInfo・monthSummary・level）は node のテストでも使う。
// 画面の HTML（cellHtml・detailHtml）は main.js の esc・jpDate を使う。

const Calendar = (() => {
  const Hb = typeof Habit !== 'undefined' ? Habit : require('./habit.js');
  const pad = (n) => String(n).padStart(2, '0');
  const keyOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

  /** その月（m は 1〜12）のマス。月曜はじまりの週の配列で、月の外の日は null */
  function monthGrid(y, m) {
    const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7;
    const days = new Date(y, m, 0).getDate();
    const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => keyOf(y, m, i + 1))];
    while (cells.length % 7) cells.push(null);
    const weeks = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
    return weeks;
  }

  /** 前・次の月 */
  function shift(y, m, n) {
    const d = new Date(y, m - 1 + n, 1);
    return { y: d.getFullYear(), m: d.getMonth() + 1 };
  }

  /**
   * その日のまとめ。ctx = { items（作品の一覧）, kindOf（作品 → 'drill' など）, rested（日の記録 → 休み券の日か） }
   * → { key, sec, paper: { n, min }（紙で描いていなければ null）, ex: { id: { sec, count } }, learned: [id], done: [id], ink: [{ path, name, ex, items }], art: { kind: 枚数 },
   *     artTotal, gestures, heads, figures, rest, moodBefore, moodAfter, memo, any }
   */
  function dayInfo(S, key, ctx = {}) {
    const d = (S.days || {})[key] || null;
    const ex = {};
    const exOf = (id) => (ex[id] = ex[id] || { sec: 0, count: null });
    if (d) {
      for (const [id, sec] of Object.entries(d.drill_sec || {})) exOf(id).sec += sec || 0;
      for (const [id, c] of Object.entries(d.drill_counts || {})) exOf(id).count = Math.max(0, (c.last || 0) - (c.base || 0));
      for (const [id, n] of Object.entries(d.warm_counts || {})) if (n > 0) exOf(id).count = (exOf(id).count || 0) + n;
    }
    const learned = [], done = [];
    for (const [id, r] of Object.entries(S.ex_progress || {})) {
      if (r && r.learned_on === key) learned.push(id);
      if (r && r.done_on === key) done.push(id);
    }
    const ink = Object.entries(S.ink_checks || {})
      .filter(([, c]) => c && c.date === key && c.items && c.items.length)
      .map(([path, c]) => ({ path, ...c }));
    const art = {};
    let artTotal = 0;
    for (const it of ctx.items || []) {
      if (it.date !== key) continue;
      const k = (ctx.kindOf && ctx.kindOf(it)) || 'other';
      art[k] = (art[k] || 0) + 1;
      artTotal++;
    }
    const info = {
      key, sec: Hb.secOf(d), paper: (d && d.paper && d.paper.n) ? d.paper : null, ex, learned, done, ink, art, artTotal,
      gestures: (d && d.gestures) || 0, heads: (d && d.heads) || 0, figures: (d && d.figures) || 0,
      rest: !!(d && (ctx.rested ? ctx.rested(d) : d.rest)),
      moodBefore: (d && d.mood_before) || 0, moodAfter: (d && d.mood_after) || 0, memo: (d && d.memo) || '',
      checks: d ? Object.values(d.checks || {}).filter(Boolean).length : 0,
    };
    // 描いた日（学んだだけ・休み券だけの日は入れない）
    info.drew = !!(info.sec || Object.values(ex).some((e) => e.sec || e.count) || artTotal || info.gestures || info.heads
      || info.figures || info.checks || info.paper || (d && d.ok));
    info.any = !!(info.sec || Object.keys(ex).length || learned.length || done.length || ink.length || artTotal
      || info.gestures || info.heads || info.figures || info.checks || info.rest || info.memo || info.paper || (d && d.ok));
    return info;
  }

  /** マスの色の濃さ（0〜4）。描いた分で決める。タイマーなしで何かした日は 1 */
  function level(info) {
    const min = info.sec / 60;
    if (min >= 40) return 4;
    if (min >= 20) return 3;
    if (min >= 10) return 2;
    if (min >= 1 || info.drew) return 1;
    return 0;
  }

  /** その月のまとめ（今日より後の日は入れない） */
  function monthSummary(S, y, m, todayKey, ctx = {}) {
    let days = 0, sec = 0, done = 0, learned = 0, inks = 0;
    for (const k of monthGrid(y, m).flat()) {
      if (!k || k > todayKey) continue;
      const i = dayInfo(S, k, ctx);
      if (i.drew) days++;
      sec += i.sec;
      done += i.done.length;
      learned += i.learned.length;
      inks += i.ink.length;
    }
    return { days, sec, done, learned, inks };
  }

  const minText = (sec) => {
    const m = Math.round(sec / 60);
    return m >= 60 ? `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}` : `${m}分`;
  };

  // ---------- 画面（main.js の esc を使う） ----------

  /** 1日のマス。sel … 選んでいる日、today … 今日 */
  function cellHtml(S, key, { todayKey, sel, ctx }) {
    if (!key) return '<span class="cal-cell out"></span>';
    const n = Number(key.slice(8));
    if (key > todayKey) return `<span class="cal-cell future"><span class="cal-n">${n}</span></span>`;
    const i = dayInfo(S, key, ctx);
    const lv = level(i);
    const marks = [];
    if (i.done.length) marks.push('<i class="cal-mk done" title="演習を完了">完</i>');
    if (i.learned.length) marks.push('<i class="cal-mk learn" title="要点を学んだ">学</i>');
    if (i.ink.length) marks.push('<i class="cal-mk ink" title="線のうまさを測った">測</i>');
    if (i.rest) marks.push('<i class="cal-mk rest" title="休み券">休</i>');
    const min = Math.round(i.sec / 60);
    return `<button class="cal-cell l${lv}${key === todayKey ? ' today' : ''}${key === sel ? ' sel' : ''}" data-action="cal-day" data-key="${key}">
      <span class="cal-n">${n}</span>${min ? `<span class="cal-min">${min}分</span>` : ''}
      <span class="cal-mks">${marks.join('')}</span></button>`;
  }

  /**
   * 選んだ日の中身。names … 演習の id → { name, unit }、inkText … 測った絵 → 短い文、
   * kindNames … 作品の種類 → 名前
   */
  function detailHtml(S, key, { ctx, names, inkText, kindNames, todayKey }) {
    const i = dayInfo(S, key, ctx);
    const title = `<h3 class="cal-dtitle">${esc(jpDate(key))}${key === todayKey ? '（今日）' : ''}</h3>`;
    if (!i.any) return `${title}<p class="muted">この日の記録はありません。</p>`;
    const nm = (id) => (names[id] ? names[id].name : id);
    const rows = [];
    const exSec = Object.values(i.ex).reduce((a, e) => a + e.sec, 0);
    const timer = i.sec - (i.paper ? i.paper.min * 60 : 0);
    const times = [
      timer > 0 ? `タイマー ${minText(timer)}${exSec >= 60 ? `（うち課題 ${minText(exSec)}）` : ''}` : '',
      i.paper ? `紙 ${i.paper.min ? `${minText(i.paper.min * 60)}（${i.paper.n}枚）` : `${i.paper.n}枚`}` : '',
    ].filter(Boolean);
    if (times.length) rows.push(['描いた時間', times.join('・')]);
    const exRows = Object.entries(i.ex).map(([id, e]) => {
      const parts = [];
      if (e.sec >= 60) parts.push(`${minText(e.sec)}`);
      if (e.count != null) parts.push(`数えた形 ${e.count}${(names[id] && names[id].unit) || ''}`);
      return parts.length ? `<li><b>${esc(nm(id))}</b>　${esc(parts.join('・'))}</li>` : '';
    }).filter(Boolean);
    if (exRows.length) rows.push(['演習', `<ul class="cal-list">${exRows.join('')}</ul>`, true]);
    if (i.done.length) rows.push(['完了した演習', i.done.map((id) => `<span class="pill ok">${esc(nm(id))}</span>`).join(' '), true]);
    if (i.learned.length) rows.push(['学んだ要点', i.learned.map((id) => `<span class="pill">${esc(nm(id))}</span>`).join(' '), true]);
    if (i.ink.length) rows.push(['線のうまさ', `<ul class="cal-list">${i.ink.map((c) => `<li>${esc(inkText(c))}</li>`).join('')}</ul>`, true]);
    if (i.artTotal) rows.push(['保存した絵', Object.entries(i.art).map(([k, n]) => `${kindNames[k] || kindNames.other}${n}枚`).join('・')]);
    const drills = [
      i.gestures ? `ジェスチャー ${i.gestures}枚` : '', i.heads ? `頭の角度ドリル ${i.heads}こ` : '', i.figures ? `人体ドリル ${i.figures}ポーズ` : '',
    ].filter(Boolean);
    if (drills.length) rows.push(['ドリル', drills.join('・')]);
    if (i.moodBefore && i.moodAfter) rows.push(['気分', `始める前 ${i.moodBefore} → 描いた後 ${i.moodAfter}（5段階）`]);
    if (i.rest) rows.push(['休み', '休み券を使った日']);
    if (i.memo) rows.push(['メモ', i.memo]);
    if (!rows.length) rows.push(['', 'チェックを付けた日（タイマーの記録はありません）']);
    return `${title}<dl class="cal-detail">${rows.map(([k, v, html]) => `<dt>${esc(k)}</dt><dd>${html ? v : esc(v)}</dd>`).join('')}</dl>`;
  }

  return { monthGrid, shift, dayInfo, level, monthSummary, minText, cellHtml, detailHtml };
})();

if (typeof module !== 'undefined') module.exports = Calendar;
