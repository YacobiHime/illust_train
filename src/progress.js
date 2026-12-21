'use strict';
// 演習の進み具合を、自動で測る。
//   学ぶ … knowledge.js のクイズに全部正しく答えた（S.ex_progress[id].learned）
//   時間 … タイマーでその演習（課題）を描いていた秒数（S.ex_progress[id].sec）
//   数   … 課題の時間に保存した絵（その日の「課題」のキャンバス）から数えた、形の数。
//          日ごとに S.days[日].drill_counts[id] = { base, last } を持つ。
//          base … その演習を始めたとき、キャンバスにもうあった形の数（同じ日に前の演習も描いた場合）
//          last … 最後に数えた、キャンバス全体の形の数。その日の分 = last − base
//          数え間違いは S.ex_progress[id].adj（±）で直す
// 完了 … 学んだ ＆（数が goal.count に届いた か 時間が goal.min に届いた）。goal が無い演習は学べば完了。
//        前の版で手で完了にした演習（legacy）は、そのまま完了。
// main.js と テストで使う（Ink は inkcheck.js。数えるときだけ使う）。

const Progress = (() => {
  const blank = () => ({ learned: false, learned_on: '', sec: 0, adj: 0, legacy: false, done_on: '' });

  /** 演習の記録（無ければ作る） */
  function rec(S, id) {
    if (!S.ex_progress) S.ex_progress = {};
    if (!S.ex_progress[id]) S.ex_progress[id] = blank();
    return S.ex_progress[id];
  }
  const peek = (S, id) => (S.ex_progress && S.ex_progress[id]) || blank();

  /** 絵から数えた形の数（全部の日の合計。手で直した分は入れない） */
  function countedOf(S, id) {
    let n = 0;
    for (const d of Object.values(S.days || {})) {
      const c = d.drill_counts && d.drill_counts[id];
      if (c) n += Math.max(0, (c.last || 0) - (c.base || 0));
    }
    return n;
  }
  /** 数えた形の数（手で直した分を含む） */
  const countOf = (S, id) => Math.max(0, countedOf(S, id) + (peek(S, id).adj || 0));
  const minutesOf = (S, id) => Math.floor((peek(S, id).sec || 0) / 60);

  /** 目安に届いたか（学んだかは見ない） */
  function goalMet(S, ex) {
    const g = ex.goal;
    if (!g) return true;
    if (g.count && countOf(S, ex.id) >= g.count) return true;
    if (g.min && minutesOf(S, ex.id) >= g.min) return true;
    return false;
  }
  function isDone(S, ex) {
    const r = peek(S, ex.id);
    if (r.legacy) return true;
    return !!r.learned && goalMet(S, ex);
  }
  /** 進み具合（0〜1。数と時間の進んでいる方） */
  function ratio(S, ex) {
    if (isDone(S, ex)) return 1;
    const g = ex.goal;
    if (!g) return 0;
    const a = g.count ? countOf(S, ex.id) / g.count : 0;
    const b = g.min ? minutesOf(S, ex.id) / g.min : 0;
    return Math.min(0.99, Math.max(a, b));
  }
  function completedIds(S, exercises) {
    return exercises.filter((e) => isDone(S, e)).map((e) => e.id);
  }

  /** 課題を描いた時間を足す */
  function addTime(S, id, sec) {
    if (!(sec > 0)) return;
    const r = rec(S, id);
    r.sec = (r.sec || 0) + Math.round(sec);
  }
  function learn(S, id, day) {
    const r = rec(S, id);
    r.learned = true;
    if (!r.learned_on) r.learned_on = day || '';
  }
  /** 完了になった日を記録する（前に記録した日は変えない） */
  function markDone(S, ids, day) {
    for (const id of ids) {
      const r = rec(S, id);
      if (!r.done_on && !r.legacy) r.done_on = day || '';
    }
  }
  /** 数を手で直す（合計が 0 未満にはしない） */
  function adjust(S, id, n) {
    const r = rec(S, id);
    r.adj = Math.max(-countedOf(S, id), (r.adj || 0) + n);
  }

  /**
   * その日の「課題」のキャンバスを数えた結果を記録する。total … キャンバス全体の形の数。
   * 同じ日に前の演習も描いていたら、その分（他の演習の last のいちばん大きい値）を base にする。
   */
  function recordCount(day, id, total) {
    if (!day.drill_counts) day.drill_counts = {};
    const dc = day.drill_counts;
    if (!dc[id]) {
      const others = Object.entries(dc).filter(([k]) => k !== id).map(([, v]) => v.last || 0);
      dc[id] = { base: others.length ? Math.max(...others) : 0, last: 0 };
    }
    dc[id].last = Math.max(0, Math.round(total));
    return Math.max(0, dc[id].last - dc[id].base);
  }

  /**
   * 前の版の記録を移す：手で完了にした演習 → legacy、手で数えた箱の数 → adj。
   * （1回だけ。移したら S.settings.progress_migrated を立てる）
   */
  function migrate(S) {
    if (S.settings && S.settings.progress_migrated) return;
    for (const id of S.completed || []) rec(S, id).legacy = true;
    if (S.box_count > 0) rec(S, 'c250-boxes').adj += S.box_count;
    if (S.settings) S.settings.progress_migrated = true;
  }

  /**
   * 絵の中の、離れて描かれた形（つながった線のかたまり）の数を数える。
   * img … { width, height, data }（RGBA）。小さなごみや紙全体の枠は数えない。
   */
  function countShapes(img, ink) {
    const thr = ink.threshold(img);
    if (thr == null) return 0;
    const cc = ink.components(img, thr);
    const W = img.width, H = img.height;
    const minSide = Math.max(12, 0.025 * Math.min(W, H));
    return cc.comps.filter((c) => Math.max(c.box.w, c.box.h) >= minSide && c.count * cc.f * cc.f >= 40)
      .filter((c) => !(c.box.w > 0.85 * W && c.box.h > 0.85 * H)).length;
  }

  /** 進み具合の短い文（「箱 12/250こ・描いた時間 35/60分」など） */
  function label(S, ex) {
    const g = ex.goal;
    if (!g) return '';
    const parts = [];
    if (g.count) parts.push(`数えた形 ${countOf(S, ex.id)}/${g.count}${g.unit || ''}`);
    if (g.min) parts.push(`描いた時間 ${minutesOf(S, ex.id)}/${g.min}分`);
    return parts.join('・');
  }

  return { rec, countOf, minutesOf, goalMet, isDone, ratio, completedIds, addTime, learn, markDone, adjust, recordCount, migrate, countShapes, label };
})();

if (typeof module !== 'undefined') module.exports = Progress;
