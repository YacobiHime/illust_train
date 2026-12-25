'use strict';
// 続けるための計算（週の目標・休み券・気分の記録）。画面からも node のテストからも使う。
// 日付は "YYYY-MM-DD"（ローカル時刻）。週は月曜はじまり。
// days は state.days（"YYYY-MM-DD" → その日の記録）。

const Habit = (() => {
  /** 休み券は1週間に1枚 */
  const TICKETS_PER_WEEK = 1;

  function dateKey(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function parseKey(k) {
    const [y, m, d] = k.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function addDaysKey(k, n) {
    const d = parseKey(k);
    d.setDate(d.getDate() + n);
    return dateKey(d);
  }
  /** その日を含む週の月曜 */
  function weekStart(k) {
    const d = parseKey(k);
    return addDaysKey(k, -((d.getDay() + 6) % 7));
  }
  function weekKeys(monday) {
    return Array.from({ length: 7 }, (_, i) => addDaysKey(monday, i));
  }

  /** 紙で描いた分（スマホで撮った紙の名前から。sync.js） */
  const paperMin = (rec) => Number(((rec || {}).paper || {}).min) || 0;
  /** その日に描いた秒数（タイマーと紙の合計） */
  const secOf = (rec) => (Number((rec || {}).draw_sec) || 0) + paperMin(rec) * 60;

  /** 描いたと数える日：チェック・ジェスチャー・頭の角度ドリル・決めた分数（2分）・紙の絵のどれか。state.rs の practiced と同じ */
  function practiced(rec) {
    return !!rec && (((rec.paper || {}).n || 0) > 0 || Object.values(rec.checks || {}).some(Boolean) || (rec.gestures || 0) > 0 || (rec.heads || 0) > 0 || (rec.figures || 0) > 0 || !!rec.ok);
  }
  /** 休み券を使った日。その日に結局描いたら、券は使わなかったことにする */
  function rested(rec) {
    return !!rec && !!rec.rest && !practiced(rec);
  }

  /** 最初に描いた（か休み券を使った）日。まだ無ければ null */
  function firstDay(days) {
    const keys = Object.keys(days).filter((k) => practiced(days[k]) || rested(days[k])).sort();
    return keys[0] || null;
  }

  function clampGoal(goal) {
    const g = Math.floor(Number(goal) || 0);
    return Math.min(7, Math.max(1, g || 5));
  }

  /**
   * 週の状態。
   * target … その週の目標日数。最初の週だけは、始めた日から日曜までの日数を上限にする
   *          （金曜に始めた週に5日は無理なので）
   */
  function week(days, monday, goal, first = firstDay(days)) {
    const keys = weekKeys(monday);
    const done = keys.filter((k) => practiced(days[k])).length;
    const rest = Math.min(TICKETS_PER_WEEK, keys.filter((k) => rested(days[k])).length);
    let target = clampGoal(goal);
    if (first && first >= keys[0] && first <= keys[6]) target = Math.min(target, 7 - keys.indexOf(first));
    return { monday, keys, done, rest, target, achieved: done + rest >= target };
  }

  /**
   * 週の目標を何週続けて達成しているか。
   * 今週はまだ途中なので、達成していれば数え、未達でも途切れたことにはしない。
   */
  function weekStreak(days, today, goal) {
    const first = firstDay(days);
    if (!first) return 0;
    const firstMonday = weekStart(first);
    let m = weekStart(today);
    let n = week(days, m, goal, first).achieved ? 1 : 0;
    m = addDaysKey(m, -7);
    while (m >= firstMonday && week(days, m, goal, first).achieved) {
      n++;
      m = addDaysKey(m, -7);
    }
    return n;
  }

  /** いちばん長く続いた週の数 */
  function longestWeekStreak(days, today, goal) {
    const first = firstDay(days);
    if (!first) return 0;
    const last = weekStart(today);
    let best = 0;
    let cur = 0;
    for (let m = weekStart(first); m <= last; m = addDaysKey(m, 7)) {
      if (week(days, m, goal, first).achieved) {
        cur++;
        best = Math.max(best, cur);
      } else if (m !== last) {
        cur = 0; // 今週は途中なので、未達でも数え直さない
      }
    }
    return best;
  }

  /** 今週の休み券の残り（今日使っている分も引く） */
  function ticketsLeft(days, today) {
    const used = weekKeys(weekStart(today)).filter((k) => rested(days[k])).length;
    return Math.max(0, TICKETS_PER_WEEK - used);
  }
  /** 今日、休み券を使えるか（まだ描いていない・まだ使っていない・残りがある） */
  function canUseTicket(days, today) {
    const rec = days[today];
    return !practiced(rec) && !(rec && rec.rest) && ticketsLeft(days, today) > 0;
  }

  /**
   * 始める前と描いた後の気分。両方そろった日だけを使う。
   * recent … 新しい方から limit 日ぶん（古い順に並べて返す）
   */
  function moodStats(days, limit = 30) {
    const pairs = Object.keys(days).sort()
      .filter((k) => days[k].mood_before > 0 && days[k].mood_after > 0)
      .map((k) => ({ key: k, before: days[k].mood_before, after: days[k].mood_after }));
    const avg = (f) => (pairs.length ? pairs.reduce((a, p) => a + f(p), 0) / pairs.length : 0);
    return {
      n: pairs.length,
      before: avg((p) => p.before),
      after: avg((p) => p.after),
      better: pairs.filter((p) => p.after > p.before).length,
      recent: pairs.slice(-limit),
    };
  }

  /** 今日より前で、いちばん新しい「次に描く最初の1枚」 */
  function latestNext(days, today) {
    const k = Object.keys(days).filter((x) => x < today && days[x].next && days[x].next.trim()).sort().pop();
    return k ? { key: k, text: days[k].next.trim() } : null;
  }

  /** 描いた合計秒数（タイマーと紙） */
  function drawSeconds(days) {
    return Object.values(days).reduce((a, d) => a + secOf(d), 0);
  }

  /**
   * 1週間のまとめ（記録の画面の「今週」）。monday … その週の月曜。
   * extra … { items（作品の一覧）, kindOf（作品の種類）, mistakes（模写・記憶で描いた記録）, inkChecks（線のうまさを測った絵） }
   */
  function weekSummary(days, monday, extra = {}) {
    const keys = weekKeys(monday);
    const inWeek = (k) => typeof k === 'string' && k >= keys[0] && k <= keys[6];
    const mins = (k) => Math.round(secOf(days[k]) / 60);
    const perDay = keys.map((k) => {
      const d = days[k] || {};
      return { key: k, min: mins(k), paper: paperMin(d), checks: Object.values(d.checks || {}).filter(Boolean).length, practiced: practiced(d), rest: rested(d) };
    });
    const prevKeys = weekKeys(addDaysKey(monday, -7));
    const sum = (ks, f) => ks.reduce((a, k) => a + f(k), 0);
    const art = { warmup: 0, drill: 0, free: 0, copy: 0, piece: 0, other: 0 };
    let artTotal = 0;
    for (const it of extra.items || []) {
      if (!it || !inWeek(it.date)) continue;
      artTotal++;
      const k = extra.kindOf ? extra.kindOf(it) : '';
      art[k in art ? k : 'other']++;
    }
    const ms = (extra.mistakes || []).filter((m) => m && inWeek(m.date));
    return {
      keys, perDay,
      minutes: sum(keys, mins),
      paperMinutes: sum(keys, (k) => paperMin(days[k])),
      prevMinutes: sum(prevKeys, mins),
      practicedDays: perDay.filter((p) => p.practiced).length,
      art, artTotal,
      copies: ms.filter((m) => m.kind === 'copy').length,
      memories: ms.filter((m) => m.kind === 'memory').length,
      inkChecks: Object.values(extra.inkChecks || {}).filter((c) => c && c.items && c.items.length && inWeek(c.date)).length,
      gestures: sum(keys, (k) => Number((days[k] || {}).gestures) || 0),
      heads: sum(keys, (k) => Number((days[k] || {}).heads) || 0),
      figures: sum(keys, (k) => Number((days[k] || {}).figures) || 0),
      sessions: sum(keys, (k) => Number((days[k] || {}).sessions) || 0),
    };
  }

  return {
    weekSummary,
    TICKETS_PER_WEEK, dateKey, parseKey, addDaysKey, weekStart, weekKeys,
    paperMin, secOf, practiced, rested, firstDay, clampGoal, week, weekStreak, longestWeekStreak,
    ticketsLeft, canUseTicket, moodStats, latestNext, drawSeconds,
  };
})();

if (typeof module !== 'undefined') module.exports = Habit;
