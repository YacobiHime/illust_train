'use strict';
// 頭の角度ドリル：ランダムな向きを出して短い時間で頭を描き、頭のガイド（guide.js）を重ねて答え合わせする。
// お手本窓・メイン窓・テスト（node）で同じものを使う。
//
// 角度は guide.js と同じ：yaw＋＝画面の右を向く、pitch＋＝上を向く、roll＋＝画面の左にかしげる（度）。
// 記録（state.json の head_drills）… [{ date, yaw, pitch, roll, level, show, sec, score: 0〜2, tags: [id] }]
//
// お題の選び方：苦手な向き（点が低い向き）と、まだ描いていない向きが出やすい。同じ向きは続けて出にくい。

const HeadDrill = (() => {
  /** 難しさ。角度の範囲（±度） */
  const LEVELS = {
    easy: { label: 'やさしい', yaw: 50, pitch: 15, roll: 0 },
    normal: { label: 'ふつう', yaw: 75, pitch: 30, roll: 10 },
    hard: { label: 'むずかしい', yaw: 90, pitch: 45, roll: 20 },
  };
  /** お題の見せ方 */
  const SHOWS = {
    figure: '図を見ながら',
    flash: '図は5秒だけ',
    words: '言葉だけ',
  };
  const FLASH_MS = 5000;

  const SCORES = [
    { v: 2, label: '合っていた' },
    { v: 1, label: '少しずれた' },
    { v: 0, label: '大きくずれた' },
  ];

  /** 答え合わせで選ぶ、ずれの種類。pair … 反対向き（両方は選べない） */
  const TAGS = [
    { id: 'turn-less', label: '横の向きが足りない', pair: 'turn-more',
      tip: '顔の中心線を、思ったより奥へ回す（向こう側の頬と目が細くなる）' },
    { id: 'turn-more', label: '横の向きが行き過ぎ', pair: 'turn-less',
      tip: '中心線を回し過ぎない。向こう側の目が、どれだけ見えているかで確かめる' },
    { id: 'tilt-less', label: '上下の向きが足りない', pair: 'tilt-more',
      tip: '上を向くと目の高さの線は上にふくらみ（∩）、下を向くと下にふくらむ（∪）。そのふくらみを強くする' },
    { id: 'tilt-more', label: '上下の向きが行き過ぎ', pair: 'tilt-less',
      tip: '目の高さの線のふくらみを弱くする。あごと頭のてっぺんの見え方で確かめる' },
    { id: 'roll', label: '傾きが違う', tip: '描き始めに、顔の中心線の傾きを1本の線で決めておく' },
    { id: 'features', label: '目鼻が線に乗っていない', tip: '目は目の高さの線に、鼻と口は中心線に乗せる' },
    { id: 'jaw', label: 'あごの位置・大きさ', tip: 'あごは中心線をのばした先。球の下にどれだけ出るかを先に決める' },
  ];
  const TAG = Object.fromEntries(TAGS.map((t) => [t.id, t]));

  /** 選んだずれの種類をととのえる（知らないもの・重複・反対向きの両方を除く。後から選んだ方が残る） */
  function cleanTags(tags) {
    const out = [];
    for (const id of Array.isArray(tags) ? tags : []) {
      const t = TAG[id];
      if (!t || out.includes(id)) continue;
      const pi = t.pair ? out.indexOf(t.pair) : -1;
      if (pi >= 0) out.splice(pi, 1);
      out.push(id);
    }
    return out;
  }

  // ---------- 向きの分け方 ----------
  const YAW_KEYS = ['L3', 'L2', 'L1', 'F', 'R1', 'R2', 'R3'];
  const YAW_LABEL = { L3: '左・横', L2: '左・深い斜め', L1: '左・斜め', F: '正面', R1: '右・斜め', R2: '右・深い斜め', R3: '右・横' };
  const PITCH_KEYS = ['up', 'lv', 'dn'];
  const PITCH_LABEL = { up: '上向き', lv: '水平', dn: '下向き' };

  function yawKey(yaw) {
    const a = Math.abs(yaw);
    if (a < 20) return 'F';
    const side = yaw < 0 ? 'L' : 'R';
    return side + (a < 50 ? 1 : a < 75 ? 2 : 3);
  }
  const pitchKey = (pitch) => (pitch >= 12 ? 'up' : pitch <= -12 ? 'dn' : 'lv');
  const bucket = (a) => `${yawKey(a.yaw)}:${pitchKey(a.pitch)}`;
  const bucketLabel = (key) => {
    const [y, p] = key.split(':');
    return `${YAW_LABEL[y]}・${PITCH_LABEL[p]}`;
  };

  /** 向きを言葉にする（「右へ40°・下へ15°・左に10°かしげる」） */
  function describe({ yaw, pitch, roll }) {
    const parts = [];
    if (Math.abs(yaw) < 3) parts.push('正面');
    else parts.push(`${yaw > 0 ? '右' : '左'}へ${Math.abs(yaw)}°`);
    if (Math.abs(pitch) >= 3) parts.push(`${pitch > 0 ? '上' : '下'}へ${Math.abs(pitch)}°`);
    if (Math.abs(roll) >= 3) parts.push(`${roll > 0 ? '左' : '右'}に${Math.abs(roll)}°かしげる`);
    return parts.join('・');
  }

  // ---------- お題 ----------
  /** 0〜1 の乱数（種を決めると毎回同じ。テスト用） */
  function rng(seed = Date.now()) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const step5 = (v) => Math.round(v / 5) * 5 || 0; // -0 を 0 に

  /** 範囲の中の、ほぼ正面ではない向きを1つ */
  function randomAngle(level, rnd) {
    const L = LEVELS[level] || LEVELS.normal;
    for (let i = 0; i < 50; i++) {
      const a = {
        yaw: step5((rnd() * 2 - 1) * L.yaw),
        pitch: step5((rnd() * 2 - 1) * L.pitch),
        roll: step5((rnd() * 2 - 1) * L.roll),
      };
      if (Math.abs(a.yaw) >= 15 || Math.abs(a.pitch) >= 10) return a;
    }
    return { yaw: 30, pitch: 0, roll: 0 };
  }

  /** 向きごとの点（直近 limit 件）。key → { n, avg } */
  function stats(history, limit = 150) {
    const out = {};
    for (const h of (history || []).slice(-limit)) {
      if (!h || !Number.isFinite(h.yaw) || !Number.isFinite(h.pitch) || !Number.isFinite(h.score)) continue;
      const k = bucket(h);
      const s = out[k] || (out[k] = { n: 0, sum: 0 });
      s.n++;
      s.sum += h.score;
    }
    for (const s of Object.values(out)) s.avg = s.sum / s.n;
    return out;
  }

  /** その向きの出やすさ。まだ描いていない向き・点の低い向きほど大きい */
  function weight(st, key, lastKey) {
    const s = st[key];
    let w = s ? 0.5 + (2 - s.avg) : 2;
    if (key === lastKey) w *= 0.25;
    return w;
  }

  /** 次のお題。history … これまでの記録（古い順）、last … 直前のお題 */
  function pick(level, history, rnd = Math.random, last = null) {
    const st = stats(history);
    const lastKey = last ? bucket(last) : null;
    const cands = Array.from({ length: 16 }, () => randomAngle(level, rnd));
    const ws = cands.map((c) => weight(st, bucket(c), lastKey));
    let r = rnd() * ws.reduce((a, b) => a + b, 0);
    for (let i = 0; i < cands.length; i++) {
      r -= ws[i];
      if (r <= 0) return cands[i];
    }
    return cands[cands.length - 1];
  }

  // ---------- まとめ ----------
  /**
   * 記録のまとめ。{ n, avg, grid: { key: {n, avg} }, weak: [{ key, label, n, avg }], tags: [{ id, label, tip, n }] }
   * weak … 2回以上描いた向きのうち、点の低いもの（avg 1.5 未満、低い順に3つまで）
   */
  function summary(records) {
    const list = (records || []).filter((r) => r && Number.isFinite(r.score));
    const grid = stats(list, Infinity);
    const n = list.length;
    const avg = n ? list.reduce((a, r) => a + r.score, 0) / n : NaN;
    const weak = Object.entries(grid)
      .filter(([, s]) => s.n >= 2 && s.avg < 1.5)
      .sort((a, b) => a[1].avg - b[1].avg || b[1].n - a[1].n)
      .slice(0, 3)
      .map(([key, s]) => ({ key, label: bucketLabel(key), n: s.n, avg: s.avg }));
    const counts = {};
    for (const r of list) for (const t of cleanTags(r.tags)) counts[t] = (counts[t] || 0) + 1;
    const tags = Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .map(([id, c]) => ({ id, label: TAG[id].label, tip: TAG[id].tip, n: c }));
    return { n, avg, grid, weak, tags };
  }

  /** お手本窓から届いた1回分をととのえる。おかしければ null */
  function cleanRecord(p, date) {
    const num = (v, lim) => (Number.isFinite(Number(v)) ? Math.max(-lim, Math.min(lim, Math.round(Number(v)))) : NaN);
    const r = {
      date,
      yaw: num(p.yaw, 180),
      pitch: num(p.pitch, 90),
      roll: num(p.roll, 90),
      level: LEVELS[p.level] ? p.level : 'normal',
      show: SHOWS[p.show] ? p.show : 'figure',
      sec: Math.max(0, Math.min(3600, Math.round(Number(p.sec) || 0))),
      score: [0, 1, 2].includes(Number(p.score)) ? Number(p.score) : NaN,
      tags: cleanTags(p.tags),
    };
    return [r.yaw, r.pitch, r.roll, r.score].every(Number.isFinite) ? r : null;
  }

  return {
    LEVELS, SHOWS, FLASH_MS, SCORES, TAGS, TAG, YAW_KEYS, YAW_LABEL, PITCH_KEYS, PITCH_LABEL,
    cleanTags, yawKey, pitchKey, bucket, bucketLabel, describe,
    rng, randomAngle, stats, weight, pick, summary, cleanRecord,
  };
})();

if (typeof module !== 'undefined') module.exports = HeadDrill;
