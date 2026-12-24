'use strict';
// 見る力の練習：原画と比べて見つけた「ずれ」の記録と、記憶で描き直す予定（間をあけた復習）。
// メイン窓・お手本窓・テスト（node）で同じものを使う。
//
// 記録（state.json）
//   studies  … 原画のパス → { name, added, stage, due, last, copies, memories, learned, paused }
//   mistakes … [{ date, kind: 'copy'|'memory', study: パス, tags: [id], note, recall: 0〜3 }]
//
// 描き直しの間隔：模写した翌日に記憶で描く → 描けたら 3日後 → 7日後 → 14日後 → 30日後。
// 30日あけても描けたら「覚えた」として予定から外す。描けなかったら翌日からやり直す。

const Study = (() => {
  /** ずれの種類。pair … 反対向きのずれ（両方は選べない）。tip … 次に描くときに気をつけること */
  const MISTAKE_TAGS = [
    { id: 'head-big', group: '比率', label: '頭が大きい', pair: 'head-small',
      tip: '描き始めに、原画が頭いくつ分の高さか（頭身）を数え、紙に目盛りの点を打ってから描く' },
    { id: 'head-small', group: '比率', label: '頭が小さい', pair: 'head-big',
      tip: '描き始めに、原画が頭いくつ分の高さか（頭身）を数え、紙に目盛りの点を打ってから描く' },
    { id: 'face-long', group: '比率', label: '顔が長い', pair: 'face-short',
      tip: '顔の縦と横の長さの比を、お手本窓の方眼（2×2）で原画と見比べてから描く' },
    { id: 'face-short', group: '比率', label: '顔が短い', pair: 'face-long',
      tip: '顔の縦と横の長さの比を、お手本窓の方眼（2×2）で原画と見比べてから描く' },
    { id: 'eye-high', group: '目', label: '目が高い', pair: 'eye-low',
      tip: '原画で、頭のてっぺんからあごまでのどこに目があるかを測り、先に目の高さの横線を引いてから描く' },
    { id: 'eye-low', group: '目', label: '目が低い', pair: 'eye-high',
      tip: '原画で、頭のてっぺんからあごまでのどこに目があるかを測り、先に目の高さの横線を引いてから描く' },
    { id: 'eye-big', group: '目', label: '目が大きい', pair: 'eye-small',
      tip: '目の横幅が顔の横幅の何分の1かを、原画で測ってから描く' },
    { id: 'eye-small', group: '目', label: '目が小さい', pair: 'eye-big',
      tip: '目の横幅が顔の横幅の何分の1かを、原画で測ってから描く' },
    { id: 'eye-wide', group: '目', label: '目の間が広い', pair: 'eye-narrow',
      tip: '目と目の間に目がいくつ入るかを、原画で数えてから描く' },
    { id: 'eye-narrow', group: '目', label: '目の間が狭い', pair: 'eye-wide',
      tip: '目と目の間に目がいくつ入るかを、原画で数えてから描く' },
    { id: 'angle', group: '向き・傾き', label: '顔の向きがずれる',
      tip: '描く前に、頭の十字線ガイドを原画の向きに合わせ、顔の中心線と目の線を先に引く' },
    { id: 'tilt', group: '向き・傾き', label: '全体が傾く',
      tip: '原画の中心の線（頭からあご、体の軸）の傾きを最初の1本で決める。描いた後は左右反転で見ると気づきやすい' },
    { id: 'line-weight', group: '線', label: '線の強弱が足りない',
      tip: '原画で太い線がどこにあるか（外側の輪郭、重なりの手前など）を先に3か所見つけてから描く' },
    { id: 'line-many', group: '線', label: '線が多い・迷い線',
      tip: '1本で引く前に、線をなぞるように2〜3回素振り（ゴースティング）してから引く' },
    { id: 'line-wobble', group: '線', label: '線がぶれる',
      tip: '長い線は肩から、短い線は手首で。ウォームアップの重ね線で、少し速めに引く練習をする' },
    { id: 'shadow', group: 'そのほか', label: '影の形',
      tip: '原画を白黒にして目を細めて見て、影の大きな形を先に3つ取ってから細部に入る' },
    { id: 'hair', group: 'そのほか', label: '髪の流れ',
      tip: '毛先からではなく、つむじからの流れの線を先に引き、髪を束で置いていく' },
    { id: 'hands', group: 'そのほか', label: '手の形',
      tip: '手のひらを箱、指を円柱として組み立ててから、輪郭を描く' },
    { id: 'fit', group: 'そのほか', label: '紙に収まらない・小さすぎる',
      tip: '描き始めに、絵の上端と下端の位置に点を打ってから描く' },
  ];
  const TAG = Object.fromEntries(MISTAKE_TAGS.map((t) => [t.id, t]));

  /** 記憶で描いたときの「思い出せた度合い」 */
  const RECALL = [
    { v: 3, label: 'ほぼ描けた' },
    { v: 2, label: '半分くらい' },
    { v: 1, label: 'ほとんど描けなかった' },
  ];

  /** 描き直すまでの日数（段ごと） */
  const INTERVALS = [1, 3, 7, 14, 30];
  const LAST_STAGE = INTERVALS.length - 1;

  // ---- 日付（"YYYY-MM-DD"、ローカル時刻） ----
  const pad = (n) => String(n).padStart(2, '0');
  const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDaysKey = (k, n) => { const d = parseKey(k); d.setDate(d.getDate() + n); return dateKey(d); };
  const daysBetween = (a, b) => Math.round((parseKey(b) - parseKey(a)) / 86400000);
  const isKey = (k) => typeof k === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k);

  /** 知らない種類を捨て、重複と反対向きの両方選びを除く（後から選んだ方を残す） */
  function cleanTags(tags) {
    const out = [];
    for (const t of Array.isArray(tags) ? tags : []) {
      const def = TAG[t];
      if (!def || out.includes(t)) continue;
      if (def.pair) {
        const i = out.indexOf(def.pair);
        if (i >= 0) out.splice(i, 1);
      }
      out.push(t);
    }
    return out;
  }

  const fileName = (path) => String(path || '').split(/[\\/]/).pop() || '';

  function newStudy(path, today) {
    return { name: fileName(path), added: today, stage: 0, due: '', last: '', copies: 0, memories: 0, learned: false, paused: false };
  }

  /** 模写した：翌日に記憶で描く予定にする（段は最初から） */
  function applyCopy(st, today) {
    st.copies = (st.copies || 0) + 1;
    st.last = today;
    st.stage = 0;
    st.due = addDaysKey(today, INTERVALS[0]);
    st.learned = false;
    return st;
  }

  /**
   * 記憶で描いた：思い出せた度合いで次の日を決める。
   * 期日より前に描いたときは、描けても予定は進めない（間をあけることに意味があるため）。描けなかったときだけ翌日からやり直す
   */
  function applyMemory(st, today, recall) {
    st.memories = (st.memories || 0) + 1;
    st.last = today;
    const stage = Math.min(LAST_STAGE, Math.max(0, Number(st.stage) || 0));
    const early = isKey(st.due) && today < st.due;
    if (early && recall > 1) {
      st.stage = stage;
      return st;
    }
    if (recall >= 3) {
      if (stage >= LAST_STAGE && st.memories > 1) {
        // 30日あけても描けた
        st.stage = LAST_STAGE;
        st.due = '';
        st.learned = true;
        return st;
      }
      st.stage = Math.min(LAST_STAGE, stage + 1);
    } else if (recall <= 1) {
      st.stage = 0;
    } else {
      st.stage = stage;
    }
    st.due = addDaysKey(today, INTERVALS[st.stage]);
    st.learned = false;
    return st;
  }

  /**
   * 1回ぶんを記録する（state の studies と mistakes を書き換える）。
   * rec = { date, kind: 'copy'|'memory', path, tags, note, recall }
   * 戻り値 { mistake, study }（原画のパスが無ければ study は null）
   */
  function record(state, rec) {
    state.studies ||= {};
    state.mistakes ||= [];
    const date = isKey(rec.date) ? rec.date : dateKey(new Date());
    const kind = rec.kind === 'memory' ? 'memory' : 'copy';
    const path = typeof rec.path === 'string' && rec.path.length > 0 && rec.path.length < 1000 ? rec.path : '';
    const recall = kind === 'memory' ? Math.min(3, Math.max(1, Math.round(Number(rec.recall) || 2))) : 0;
    const mistake = {
      date, kind, study: path,
      tags: cleanTags(rec.tags),
      note: String(rec.note || '').trim().slice(0, 200),
      recall,
    };
    state.mistakes.push(mistake);
    let study = null;
    if (path) {
      study = state.studies[path] ||= newStudy(path, date);
      study.paused = false;
      if (kind === 'copy') applyCopy(study, date);
      else applyMemory(study, date, recall);
    }
    return { mistake, study };
  }

  /** 今日（までに）記憶で描く予定の原画。期日の古い順 */
  function due(studies, today) {
    return Object.entries(studies || {})
      .filter(([, s]) => s && !s.paused && !s.learned && isKey(s.due) && s.due <= today)
      .map(([path, s]) => ({ path, ...s }))
      .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.name < b.name ? -1 : 1));
  }

  /** 予定に入っている原画すべて（次の日の近い順。外した・覚えたものは後ろ） */
  function scheduled(studies) {
    const rank = (s) => (s.paused ? 2 : s.learned || !s.due ? 1 : 0);
    return Object.entries(studies || {})
      .map(([path, s]) => ({ path, ...s }))
      .sort((a, b) => rank(a) - rank(b) || (a.due || '9').localeCompare(b.due || '9') || a.name.localeCompare(b.name));
  }

  /**
   * ずれやすいところ：直近 days 日の記録で、多い順。
   * 戻り値 { total: 記録の回数, items: [{ id, label, count }] }
   */
  function tendencies(mistakes, today, days = 30) {
    const from = addDaysKey(today, -(days - 1));
    const recent = (mistakes || []).filter((m) => m && isKey(m.date) && m.date >= from && m.date <= today);
    const counts = {};
    for (const m of recent) for (const t of cleanTags(m.tags)) counts[t] = (counts[t] || 0) + 1;
    const order = MISTAKE_TAGS.map((t) => t.id);
    const items = Object.entries(counts)
      .map(([id, count]) => ({ id, label: TAG[id].label, count }))
      .sort((a, b) => b.count - a.count || order.indexOf(a.id) - order.indexOf(b.id));
    return { total: recent.length, items };
  }

  /** 今回のねらい：直近30日で2回以上出た、いちばん多いずれ（無ければ null） */
  function focus(mistakes, today) {
    const top = tendencies(mistakes, today).items[0];
    return top && top.count >= 2 ? top.id : null;
  }

  /** 次に描く日の言い方（今日・明日・3日後・12月15日） */
  function whenLabel(dueKey, today) {
    if (!isKey(dueKey)) return '';
    const n = daysBetween(today, dueKey);
    if (n < 0) return `${-n}日前から`;
    if (n === 0) return '今日';
    if (n === 1) return '明日';
    if (n <= 7) return `${n}日後`;
    const d = parseKey(dueKey);
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  }

  // ---- 模写する絵の候補（模写用フォルダから毎日3枚） ----
  // 探す手間を減らし、選ぶだけで始められるようにする。多すぎると選べなくなるので3枚、引き直しは1日1回
  const OFFER_SIZE = 3;
  const REROLLS_PER_DAY = 1;
  const RECENT_OFFER_DAYS = 14;

  /** 模写用フォルダからの相対パスの、最初のフォルダ名（絵師ごとのフォルダ）。直下の画像は '' */
  function groupOf(rel) {
    const parts = String(rel || '').replace(/\\/g, '/').split('/');
    return parts.length > 1 ? parts[0] : '';
  }

  /** フォルダ名と枚数（名前順） */
  function groups(items) {
    const m = new Map();
    for (const it of items || []) {
      const g = groupOf(it && it.rel);
      if (g) m.set(g, (m.get(g) || 0) + 1);
    }
    return [...m].sort((a, b) => a[0].localeCompare(b[0], 'ja')).map(([name, count]) => ({ name, count }));
  }

  /** 直近 n 日（今日は除く）に候補として出した絵 */
  function recentlyOffered(days, today, n = RECENT_OFFER_DAYS) {
    const from = addDaysKey(today, -n);
    const set = new Set();
    for (const [k, d] of Object.entries(days || {})) {
      if (k >= from && k < today && d && Array.isArray(d.copy_offer)) d.copy_offer.forEach((p) => set.add(p));
    }
    return set;
  }

  /** 模写したことがある絵か */
  function copied(studies, path) {
    const st = studies && studies[path];
    return !!(st && (st.copies || 0) > 0);
  }

  /**
   * 候補を選ぶ（パスの配列を返す）。
   * まだ模写していなくて最近出していない絵 → まだ模写していない絵 → 模写した絵 の順に出す。
   * 引き直しのときは今の候補（exclude）を後回しにする。絵師で絞っていないときは、同じ順位の中でなるべく違うフォルダから出す。
   * opts = { n, group, exclude, rnd }
   */
  function makeOffer(items, state, today, opts = {}) {
    const n = opts.n || OFFER_SIZE;
    const rnd = opts.rnd || Math.random;
    const group = opts.group || '';
    const exclude = new Set(opts.exclude || []);
    const studies = (state && state.studies) || {};
    const recent = recentlyOffered(state && state.days, today);
    const seen = new Set();
    const pool = [];
    for (const it of items || []) {
      if (!it || typeof it.path !== 'string' || seen.has(it.path)) continue;
      if (group && groupOf(it.rel) !== group) continue;
      seen.add(it.path);
      const tier = (copied(studies, it.path) ? 2 : recent.has(it.path) ? 1 : 0) + (exclude.has(it.path) ? 3 : 0);
      pool.push({ path: it.path, g: groupOf(it.rel), tier, r: rnd() });
    }
    pool.sort((a, b) => a.tier - b.tier || a.r - b.r);
    const out = [];
    const used = new Set();
    for (let i = 0; i < pool.length && out.length < n;) {
      // 同じ順位のまとまりごとに、まだ出していないフォルダを先に
      let j = i;
      while (j < pool.length && pool[j].tier === pool[i].tier) j++;
      const bucket = pool.slice(i, j);
      if (!group) {
        for (const c of bucket) {
          if (out.length >= n) break;
          if (!used.has(c.g)) { out.push(c.path); used.add(c.g); c.taken = true; }
        }
      }
      for (const c of bucket) {
        if (out.length >= n) break;
        if (!c.taken) { out.push(c.path); used.add(c.g); }
      }
      i = j;
    }
    return out;
  }

  // ---- 模写用フォルダ（いくつでも）と、くじを引くフォルダ（いくつでも選べる） ----
  const normDir = (p) => String(p || '').replace(/\//g, '\\').replace(/\\+$/, '');
  const sameDir = (a, b) => normDir(a).toLowerCase() === normDir(b).toLowerCase();
  const baseName = (p) => normDir(p).split('\\').pop() || normDir(p);

  /** path が dir の中にあるか */
  function inDir(path, dir) {
    const p = normDir(path).toLowerCase();
    const d = normDir(dir).toLowerCase();
    return !!d && p.length > d.length && p.startsWith(d) && p[d.length] === '\\';
  }

  /** 前の設定（copy_dir 1つと copy_group）も読んで、フォルダの一覧と選んでいるフォルダを作る */
  function copyFolders(settings) {
    const s = settings || {};
    let dirs = Array.isArray(s.copy_dirs) ? s.copy_dirs.filter((d) => typeof d === 'string' && d) : [];
    let sel = Array.isArray(s.copy_sel) ? s.copy_sel.filter((d) => typeof d === 'string' && d) : [];
    if (!dirs.length && s.copy_dir) {
      dirs = [s.copy_dir];
      sel = [s.copy_group ? `${normDir(s.copy_dir)}\\${s.copy_group}` : s.copy_dir];
    }
    const uniq = [];
    for (const d of dirs) if (!uniq.some((u) => sameDir(u, d))) uniq.push(d);
    // 外したフォルダの中のものは、選んだものからも外す（同じものは1つに）
    sel = sel.filter((k, i) => uniq.some((d) => sameDir(d, k) || inDir(k, d)) && sel.findIndex((x) => sameDir(x, k)) === i);
    return { dirs: uniq, sel };
  }

  /**
   * 選べるフォルダの一覧。roots … [{ dir, items }]（items は読めたら画像の一覧、まだなら null）
   * 各フォルダの「すべて」と、その中の絵師ごとのフォルダ。{ key, label, count, sub }
   */
  function folderOptions(roots) {
    const out = [];
    for (const r of roots || []) {
      const name = baseName(r.dir);
      const items = r.items;
      out.push({ key: r.dir, label: name, count: items ? items.length : null, sub: false });
      for (const g of items ? groups(items) : []) {
        out.push({ key: `${normDir(r.dir)}\\${g.name}`, label: `${name} / ${g.name}`, count: g.count, sub: true });
      }
    }
    return out;
  }

  /** 選んだフォルダの中の画像だけ（同じ絵は1つ）。くじで違うフォルダから出すよう、rel の最初をフォルダの名前にする */
  function selectedItems(roots, sel) {
    const out = [];
    const seen = new Set();
    for (const r of roots || []) {
      for (const it of r.items || []) {
        if (!it || seen.has(it.path)) continue;
        if (!(sel || []).some((k) => sameDir(k, r.dir) || inDir(it.path, k))) continue;
        seen.add(it.path);
        const g = groupOf(it.rel);
        out.push({ ...it, rel: `${baseName(r.dir)}${g ? ` / ${g}` : ''}/${String(it.rel).split(/[\\/]/).pop()}` });
      }
    }
    return out;
  }

  // 日付の付いた名前：oekaki_日付_種類。スマホで撮った紙は、うしろに _紙1_計30分 が付く（paper.js の nameOf）。
  // Drive に同じ名前で2回保存したときに付く「 (1)」も読む
  const DATED = /oekaki_\d{4}-\d{2}-\d{2}_(ウォームアップ|課題|自由描き|模写)(?:_紙(\d+)(?:_計(\d+)分)?)?(?: ?\(\d+\))?(?:\.[^./\\]+)?$/;
  const PIECE = /(^|[\\/])oekaki_作品_[^\\/]+$/;
  const NAME_KIND = { ウォームアップ: 'warmup', 課題: 'drill', 自由描き: 'free', 模写: 'copy' };

  /** 項目ごとのキャンバス（oekaki_日付_課題.psd など）・スマホで撮った紙・作品（oekaki_作品_名前.psd）の名前から、作品の種類。分からなければ '' */
  function kindFromName(name) {
    if (PIECE.test(String(name || ''))) return 'piece';
    const m = DATED.exec(String(name || ''));
    return m ? NAME_KIND[m[1]] : '';
  }

  /** スマホで撮った紙なら { n … その日の何枚目か, min … その日に紙で描いた合計の分（無ければ 0） }。違えば null */
  function paperOf(name) {
    const m = PIECE.test(String(name || '')) ? null : DATED.exec(String(name || ''));
    return m && m[2] ? { n: Number(m[2]), min: Number(m[3] || 0) } : null;
  }

  /** 今日の絵と比べる種類の順（課題・自由描き・模写・ウォームアップ） */
  const COMPARE_KINDS = ['drill', 'free', 'copy', 'warmup'];

  /**
   * 今日描いた絵と、同じ種類の1週間前・1か月前の絵（「今日はここまで」のあとに並べる）。
   * items … 作品の一覧（新しい順）、kindOf … 作品の種類。
   * 1週間前は4〜13日前、1か月前は20〜45日前から、いちばん近い日の絵。無ければ null
   */
  function comparePicks(items, today, kindOf) {
    const t = Date.parse(today);
    const ago = (k) => Math.round((t - Date.parse(k)) / 86400000);
    const out = [];
    for (const kind of COMPARE_KINDS) {
      const same = (items || []).filter((i) => i && typeof i.date === 'string' && kindOf(i) === kind);
      const now = same.find((i) => i.date === today);
      if (!now) continue;
      const near = (target, lo, hi) => {
        let best = null;
        for (const i of same) {
          const d = ago(i.date);
          if (d < lo || d > hi) continue;
          if (!best || Math.abs(d - target) < Math.abs(ago(best.date) - target)) best = i;
        }
        return best;
      };
      out.push({ kind, today: now, week: near(7, 4, 13), month: near(30, 20, 45) });
    }
    return out;
  }

  return {
    kindFromName, paperOf, comparePicks, COMPARE_KINDS,
    MISTAKE_TAGS, TAG, RECALL, INTERVALS,
    cleanTags, fileName, newStudy, applyCopy, applyMemory, record,
    due, scheduled, tendencies, focus, whenLabel, addDaysKey,
    OFFER_SIZE, REROLLS_PER_DAY, groupOf, groups, recentlyOffered, copied, makeOffer,
    copyFolders, folderOptions, selectedItems, inDir, sameDir, baseName,
  };
})();

if (typeof module !== 'undefined') module.exports = Study;
