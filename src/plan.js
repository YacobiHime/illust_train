'use strict';
// 今日のメニュー：描く時間（分）を選ぶと、ウォームアップ・Drawabox の課題・自由描きを、その時間に合わせて並べる。
// タイマーはこの並びを1つずつ進める（main.js の buildPhases）。メイン窓とテストで使う。
//
// 50%ルール（Drawabox）：課題（ウォームアップ＋課題）と同じくらいの時間を、好きな絵を描く時間にとる。
//
// 1つの項目 … { key, kind, label, short, min, desc, exId? }（short … タイマーの帯に出す短い名前）
//   key  … チェックリストの項目（warmup / drill / free）。時間どおり終えるとそこにチェックが付く
//   kind … warmup（ウォームアップの演習）/ drawabox（今の課題）/ review（全部終えた後の復習）/
//          free（自由描き）/ memory（記憶で描く）/ headdrill（頭の角度ドリル）

const Plan = (() => {
  /** 選べる時間（分） */
  const MINUTES = [2, 10, 20, 30, 45, 60];
  const DEFAULT_MIN = 30;

  /** 時間ごとの配分 [ウォームアップ, 課題, 自由描き]（分） */
  const SPLIT = {
    10: [2, 4, 4],
    20: [4, 6, 10],
    30: [5, 10, 15],
    45: [5, 15, 25],
    60: [10, 20, 30],
  };

  /** 表にない分数の配分（自由描きを半分、ウォームアップを 15%（2〜10分）、残りを課題） */
  function split(total) {
    if (SPLIT[total]) return SPLIT[total].slice();
    const free = Math.ceil(total / 2);
    const warm = Math.min(10, Math.max(2, Math.round(total * 0.15)));
    return [warm, total - free - warm, free];
  }

  const clampMin = (n) => {
    const v = Math.round(Number(n));
    return Number.isFinite(v) && v >= 1 ? Math.min(240, v) : DEFAULT_MIN;
  };

  /** 演習の種類。課題と同じ種類のウォームアップは、内容が被る */
  const GROUP = {
    'l1-superimposed': 'line', 'l1-ghosted-lines': 'line', 'l1-ghosted-planes': 'line',
    'l1-ellipse-tables': 'ellipse', 'l1-ellipses-in-planes': 'ellipse', 'l1-funnels': 'ellipse',
    'l1-plotted': 'box', 'l1-rough': 'box', 'l1-rotated': 'box', 'l1-organic': 'box', 'c250-boxes': 'box',
    'l2-arrows': 'form', 'l2-sausage': 'form',
    'l3-leaves': 'plant', 'l3-branches': 'plant',
  };
  const groupOf = (id) => GROUP[id] || String(id).split('-')[0];

  /**
   * ウォームアップを選ぶ（n 個）。課題と同じ演習は選ばない。
   * 課題と同じ種類（線・楕円・箱…）も、ほかに候補があれば選ばない。選ぶものどうしも、できれば違う種類にする。
   * candidates … 候補の演習の id、taskId … 今日の課題の演習の id（無ければ null）、rand … 0〜1 の乱数
   */
  function pickWarmups(candidates, taskId, rand = Math.random, n = 2) {
    const pool = [...new Set(candidates)].filter((id) => id !== taskId);
    const tg = taskId ? groupOf(taskId) : null;
    const picks = [];
    while (picks.length < n && pool.length) {
      const used = new Set(picks.map(groupOf));
      const tiers = [
        pool.filter((id) => groupOf(id) !== tg && !used.has(groupOf(id))),
        pool.filter((id) => groupOf(id) !== tg),
        pool,
      ];
      const tier = tiers.find((t) => t.length);
      const id = tier[Math.min(tier.length - 1, Math.floor(rand() * tier.length))];
      picks.push(id);
      pool.splice(pool.indexOf(id), 1);
    }
    return picks;
  }

  /** 2つに分ける（多い方を先に） */
  const halves = (n) => [Math.ceil(n / 2), Math.floor(n / 2)];

  /**
   * メニューを作る。
   * input = {
   *   total     … 描く時間（分）
   *   freeOnly  … 全部自由描きにする
   *   more      … 「もう少し描く」（ウォームアップは済んでいるので入れない）
   *   warmups   … ウォームアップの演習 [{ id, name, wdesc }]（くじで引いた2つ）
   *   task      … 今の課題 { id, name, desc, lessonTitle } / 全部終えていれば null
   *   free      … 自由描きのおすすめ { title, desc }
   *   memoryDue … 今日記憶で描く絵の数
   *   headDay   … 頭部の立体の日（頭の角度ドリルを入れる）
   * }
   */
  function build(input) {
    const total = clampMin(input.total);
    const free = input.free || { title: '自由描き', desc: '好きな絵を描く。' };
    const freeItems = (min) => freePart(min, free, input);

    if (input.freeOnly) return freeItems(total);

    // 2分（〜5分）：1つだけ。迷わず始められるように
    if (total <= 5) {
      if (!input.more && input.warmups && input.warmups.length) return [warmItem(input.warmups[0], total)];
      return input.more ? [drillItem(input.task, total)] : freeItems(total);
    }

    let [warm, drill, rest] = split(total);
    const items = [];
    if (input.more) {
      // ウォームアップの分を、課題と自由描きに半分ずつ足す
      const [a, b] = halves(warm);
      drill += b;
      rest += a;
    } else {
      const ws = (input.warmups || []).slice(0, 2);
      if (ws.length >= 2 && warm >= 4) {
        const [a, b] = halves(warm);
        items.push(warmItem(ws[0], a), warmItem(ws[1], b));
      } else if (ws.length) {
        items.push(warmItem(ws[0], warm));
      } else {
        rest += warm;
      }
    }
    items.push(drillItem(input.task, drill));
    items.push(...freeItems(rest));
    return items;
  }

  function warmItem(ex, min) {
    return {
      key: 'warmup', kind: 'warmup', exId: ex.id, min, short: 'ウォームアップ',
      label: `ウォームアップ：${ex.name}`,
      desc: `${ex.wdesc || ex.desc || ''}。上手さより、迷わず引くことを意識する。`.replace(/^。/, ''),
    };
  }

  function drillItem(task, min) {
    if (!task) {
      return { key: 'drill', kind: 'review', min, short: '課題', label: '課題の復習', desc: '全レッスン完了。苦手だった課題を選んで、もう一度描く。' };
    }
    return {
      key: 'drill', kind: 'drawabox', exId: task.id, min, short: '課題',
      label: `課題：${task.name}${task.learned === false ? '（まず学ぶ）' : ''}`,
      desc: `${task.learned === false ? '最初に「まず要点を学ぶ」で読んでクイズに答えてから描く。' : ''}${task.desc}（${task.lessonTitle}）${task.drawing === false ? '' : '手ぶれ補正オフ・取り消しなし・拡大回転なし。描いた量は自動で数える。'}`,
    };
  }

  /** 自由描きの時間の中身。記憶で描く絵があれば先に、頭部の日は頭の角度ドリルを先に */
  function freePart(min, free, input) {
    const items = [];
    let rest = min;
    if (input.memoryDue > 0 && rest >= 13) {
      items.push({ key: 'free', kind: 'memory', min: 5, short: '記憶', label: '記憶で描く', desc: '前に模写した絵を、見ないで描く。描いたら原画と重ねて、ずれを記録する。' });
      rest -= 5;
    }
    if (input.headDay && rest >= 15) {
      items.push({ key: 'free', kind: 'headdrill', min: 5, short: '頭ドリル', label: '頭の角度ドリル', desc: 'ランダムな向きの頭を短い時間で描き、ガイドを重ねて答え合わせする。' });
      rest -= 5;
    }
    items.push({ key: 'free', kind: 'free', min: rest, short: '自由描き', label: `自由描き：${free.title}`, desc: free.desc, freeTitle: free.title });
    return items;
  }

  const totalOf = (items) => items.reduce((a, it) => a + it.min, 0);

  return { MINUTES, DEFAULT_MIN, SPLIT, split, clampMin, build, totalOf, pickWarmups, groupOf };
})();

if (typeof module !== 'undefined') module.exports = Plan;
