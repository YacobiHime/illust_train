'use strict';
// 紙で練習するときの計算：紙用の文、今の課題、スキャンの名前、残す紙の一覧（画面を使わない）。
// スマホ版（phone.js）とテストで使う。演習の一覧（curriculum.js の全部の演習）は呼ぶ側が渡す。
//
// 記録（S）の形は PC 版（state.rs）に合わせる：days・ex_progress・settings。スマホだけのものは次の3つ。
//   S.task       … 今の課題の演習の id（自分で選ぶか、PC 版の進み具合から。sync.js の takeNote）
//   S.scans      … スキャンした紙 [{ file, day, n, kind, saved }]（saved … Drive に保存した日。まだなら ''）
//   days[日].papers … その日に使った紙の番号のうち、いちばん大きいもの

const Paper = (() => {
  const P = typeof Progress !== 'undefined' ? Progress : require('./progress.js');

  // ---------- 文 ----------
  const RULES = '消さない・やり直さない。紙は回してよい。長い線は肩から、引く前に素振り';
  const NEEDS = 'A4のコピー用紙と、0.5mmくらいの黒いペン';

  /** PC 版の文のうち、紙には合わないところを置き換える */
  const SWAP = [
    ['手ぶれ補正オフ・取り消しなし・拡大回転なし。描いた量は自動で数える。', ''],
    ['SAI2 では手ぶれ補正をオフにし、取り消し（Ctrl+Z）をしない。', '紙では、消せないペンを使うと迷わない。'],
    ['原画と重ねて、お手本窓の「ずれを記録」でずれたところを選ぶ（翌日から、その絵を記憶で描く予定に入ります）。描き直しの日の絵があれば、先にそれを記憶で描く。',
      '原画と並べて、いちばんずれたところを1つ見つける。模写する絵は、Drive アプリや本など、見やすいもので開く。'],
    ['（始める前に「今日は全部自由描き」にチェック）', '（始める前に「全部自由描き」を選ぶ）'],
    ['（頭の角度ドリルで答え合わせできる）', ''],
    ['取り消して描き直す', '消して描き直す'],
    ['取り消しや消しゴムを使わず', '消しゴムを使わず'],
    ['取り消しや消しゴムを使わない', '消しゴムを使わない'],
    ['紙（キャンバス）', '紙'],
    ['（液タブでは手袋をすると滑りやすい）', ''],
  ];
  const text = (s) => SWAP.reduce((a, [from, to]) => a.split(from).join(to), String(s || ''));

  // ---------- 今の課題 ----------
  /** 今の課題より前の演習は、終えたものとして扱う（任意の演習は飛ばしたかもしれないので入れない）。PC 版で終えたものも入れる */
  function doneIds(S, exercises) {
    const at = exercises.findIndex((e) => e.id === S.task);
    const pc = (S.pc && S.pc.done) || [];
    return exercises.filter((e, i) => e.id !== S.task && ((i < at && !e.optional) || pc.includes(e.id))).map((e) => e.id);
  }
  const current = (S, exercises) => exercises.find((e) => e.id === S.task) || exercises[0];
  /** 今の課題の次（任意の演習と、PC 版で終えたものは飛ばす）。無ければ null */
  function nextTask(S, exercises) {
    const at = exercises.indexOf(current(S, exercises));
    const done = doneIds(S, exercises);
    return exercises.slice(at + 1).find((e) => !e.optional && !done.includes(e.id)) || null;
  }

  /** ウォームアップの候補（main.js の warmupCandidates と同じ考え方） */
  function warmups(S, exercises, fallback) {
    const done = doneIds(S, exercises);
    const c = exercises.filter((e) => e.warmup && done.includes(e.id)).map((e) => e.id);
    const at = exercises.indexOf(current(S, exercises));
    for (const f of fallback) if (c.length < 2 && !c.includes(f) && exercises.findIndex((e) => e.id === f) <= at) c.push(f);
    return c;
  }

  // ---------- 1日の記録 ----------
  function day(S, key) {
    if (!S.days[key]) S.days[key] = { checks: { warmup: false, drill: false, free: false, memo: false }, warmup_picks: [], sessions: 0, ok: false, draw_sec: 0, drill_sec: {}, papers: 0 };
    return S.days[key];
  }
  /** 描いたと数える秒数（PC 版の既定の「今日はOK」と同じ2分） */
  const OK_SEC = 120;
  /**
   * タイマー（session.js）で描いた分を、始めた日の記録に入れる。何度呼んでも二重に足さない
   * （もう入れた分を s.put に覚えておく）
   */
  function record(S, s) {
    const d = day(S, s.day);
    if (!s.put) s.put = { sec: 0, ex: {}, session: false };
    const sec = Math.floor(s.drawn / 1000);
    d.draw_sec += sec - s.put.sec;
    s.put.sec = sec;
    const ex = {};
    s.items.forEach((it, i) => {
      if (s.done[i]) d.checks[it.key] = true;
      if (it.kind === 'drawabox' && it.exId) ex[it.exId] = (ex[it.exId] || 0) + s.got[i];
    });
    for (const [id, ms] of Object.entries(ex)) {
      const add = Math.floor(ms / 1000) - (s.put.ex[id] || 0);
      if (add <= 0) continue;
      d.drill_sec[id] = (d.drill_sec[id] || 0) + add;
      P.addTime(S, id, add);
      s.put.ex[id] = (s.put.ex[id] || 0) + add;
    }
    if (d.draw_sec >= OK_SEC) d.ok = true;
    if (s.done[s.items.length - 1] && !s.put.session) {
      d.sessions += 1;
      s.put.session = true;
    }
  }
  const minutes = (S, key) => Math.floor(((S.days[key] || {}).draw_sec || 0) / 60);

  // ---------- 名前 ----------
  /** 種類と、名前に入れる言葉（PC 版のキャンバスの名前と同じ） */
  const KINDS = [
    { id: 'warmup', label: 'ウォームアップ' },
    { id: 'drill', label: '課題' },
    { id: 'free', label: '自由描き' },
    { id: 'copy', label: '模写' },
  ];
  const labelOf = (kind) => (KINDS.find((k) => k.id === kind) || KINDS[2]).label;

  /**
   * スキャンの名前（例：oekaki_2026-12-24_課題_紙1_計30分.jpg）。この名前が、スマホから PC への記録になる。
   * 計○分 … その日に紙で描いた合計。タイマーを使っていない日（0分）は付けない
   */
  function fileName(scan, min) {
    return `oekaki_${scan.day}_${labelOf(scan.kind)}_紙${scan.n}${min > 0 ? `_計${min}分` : ''}.jpg`;
  }
  const nameOf = (S, scan) => fileName(scan, minutes(S, scan.day));

  // ---------- スキャンした紙 ----------
  /** メニューの項目 → 紙の種類（分析模写の日の自由描きは「模写」） */
  const kindOfItem = (it) => (it.key === 'free' && it.freeTitle === '分析模写' ? 'copy' : it.key);

  /** その日に描いた種類（描いた順。1分も描いていない項目は入れない）。最後のメニューから分かる分だけ */
  function drawnKinds(session, key) {
    if (!session || session.day !== key) return [];
    return [...new Set(session.items.filter((_, i) => session.got[i] >= 60000).map(kindOfItem))];
  }

  /**
   * 撮った紙を足す（files … 画像の名前の一覧、session … 最後のメニュー）。
   * 種類は、描いたのにまだ紙が無いものから順に入れておく（あとから選び直せる）
   */
  function addScans(S, files, key, session) {
    const kinds = drawnKinds(session, key);
    const added = [];
    for (const file of files) {
      if (S.scans.some((x) => x.file === file)) continue;
      const have = S.scans.filter((x) => x.day === key).map((x) => x.kind);
      const kind = kinds.find((k) => !have.includes(k)) || have[have.length - 1] || kinds[0] || 'drill';
      const scan = { file, day: key, n: takeNumber(S, key), kind, saved: '' };
      S.scans.push(scan);
      added.push(scan);
    }
    return added;
  }
  /** その日の次の紙の番号（消した紙の番号は使い直さない。Drive にもうあるかもしれないので） */
  function takeNumber(S, key) {
    const d = day(S, key);
    d.papers = (d.papers || 0) + 1;
    return d.papers;
  }
  /** 描いた日を変える（番号は、その日のものを付け直す） */
  function moveScan(S, scan, key) {
    if (scan.day === key) return;
    scan.day = key;
    scan.n = takeNumber(S, key);
  }
  const unsaved = (S) => S.scans.filter((x) => !x.saved);
  /** Drive に保存してから何日たったら、スマホの写しを消すか（保存できていなかったときの控え） */
  const KEEP_DAYS = 7;
  /** スマホの写しを消してよい紙（today … "YYYY-MM-DD"） */
  function expired(S, today) {
    const n = (k) => Date.parse(`${k}T00:00:00Z`) / 86400000;
    return S.scans.filter((x) => x.saved && n(today) - n(x.saved) >= KEEP_DAYS);
  }

  return {
    RULES, NEEDS, KINDS, KEEP_DAYS, text, doneIds, current, nextTask, warmups, day, record, minutes,
    labelOf, fileName, nameOf, kindOfItem, drawnKinds, addScans, moveScan, unsaved, expired,
  };
})();

if (typeof module !== 'undefined') module.exports = Paper;
