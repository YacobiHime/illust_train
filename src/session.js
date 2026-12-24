'use strict';
// スマホ版のタイマー。画面を消したり、ほかのアプリを見たり、アプリが止められたりしても続きから使えるよう、
// 「何ミリ秒進めるか」だけで動かす（時計は呼ぶ側が渡す。画面を使わない）。phone.js とテストで使う。
//
// s = { day, items, idx, left, running, at, drawn, got, done, finished }
//   day   … 始めた日（"YYYY-MM-DD"）。日付をまたいでも、記録はこの日に付ける
//   items … メニュー（plan.js の build の結果）、idx … いまの項目、left … その残り（ミリ秒）
//   at    … 最後に進めた時刻（ミリ秒）。動いている間だけ意味がある
//   drawn … 描いた時間の合計、got[i] … 項目ごとの描いた時間、done[i] … 時間どおり終えたか（「次へ」で飛ばすと false）

const Session = (() => {
  /** これより長く間があいたら、離れていたとみなして「その間も描いていた？」と聞く */
  const AWAY_MS = 60 * 1000;

  function create(items, day) {
    return {
      day, items, idx: 0, left: items[0].min * 60000, running: false, at: 0, drawn: 0,
      got: items.map(() => 0), done: items.map(() => false), finished: false,
    };
  }

  /** いまの項目から後ろの、残り時間の合計 */
  const remaining = (s) => (s.finished ? 0 : s.left + s.items.slice(s.idx + 1).reduce((a, it) => a + it.min * 60000, 0));

  /** ms だけ描いたことにして進める。→ 終わった項目の番号の一覧 */
  function advance(s, ms) {
    const ended = [];
    let rest = Math.max(0, Math.round(ms));
    while (!s.finished && rest >= s.left) {
      rest -= s.left;
      s.drawn += s.left;
      s.got[s.idx] += s.left;
      s.done[s.idx] = true;
      ended.push(s.idx);
      next(s);
    }
    if (!s.finished) {
      s.left -= rest;
      s.drawn += rest;
      s.got[s.idx] += rest;
    }
    return ended;
  }

  /** 次の項目へ（時間を待たずに進めるときも使う。描いた時間には足さない） */
  function next(s) {
    if (s.idx < s.items.length - 1) {
      s.idx++;
      s.left = s.items[s.idx].min * 60000;
    } else {
      end(s);
    }
  }

  /** ここで終える */
  function end(s) {
    s.finished = true;
    s.running = false;
    s.left = 0;
  }

  function start(s, now) {
    if (s.finished) return;
    s.running = true;
    s.at = now;
  }

  /** 前に進めた時刻から今まで。時計が戻っていたら 0 */
  const gap = (s, now) => (s.running ? Math.max(0, now - s.at) : 0);
  /** 離れていたか（離れていたら tick では進めない。credit で決める） */
  const isAway = (s, now) => gap(s, now) > AWAY_MS;

  /** 時計を進める。→ 終わった項目の番号の一覧 */
  function tick(s, now) {
    if (!s.running || isAway(s, now)) return [];
    const ms = gap(s, now);
    s.at = now;
    return advance(s, ms);
  }

  function pause(s, now) {
    const ended = tick(s, now);
    s.running = false;
    return ended;
  }

  /** 離れていた時間のうち、描いていたと数えられる長さ（メニューの残りまで） */
  const awayMs = (s, now) => Math.min(gap(s, now), remaining(s));

  /**
   * 離れていた時間のうち ms を描いたことにして、一時停止の状態で返す（続けるときは start を呼ぶ）。
   * → 終わった項目の番号の一覧
   */
  function credit(s, now, ms) {
    const n = Math.min(Math.max(0, ms), awayMs(s, now));
    s.running = false;
    return advance(s, n);
  }

  /** これから鳴らす区切り [{ i, at, last }]（i … 終わる項目、at … 時刻）。止まっていれば空 */
  function bells(s) {
    if (!s.running || s.finished) return [];
    let at = s.at + s.left;
    const out = [];
    for (let i = s.idx; i < s.items.length; i++) {
      if (i > s.idx) at += s.items[i].min * 60000;
      out.push({ i, at, last: i === s.items.length - 1 });
    }
    return out;
  }

  return { AWAY_MS, create, remaining, advance, next, end, start, pause, tick, isAway, awayMs, credit, bells };
})();

if (typeof module !== 'undefined') module.exports = Session;
