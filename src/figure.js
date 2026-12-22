'use strict';
// 人体（3D）：ポーズの一覧・ランダムな見る角度・記録の整え方（画面を持たない部分。tests/figure.test.js で確かめる）
//
// ポーズは VRM の「正規化したボーン」（Tポーズで回転が0、軸は世界と同じ）の回転で書く。
// モデルは +Z を向き、モデルの左手が +X。角度は度で [x, y, z]（three.js の Euler 'XYZ'）。
//   腕：z で下ろす（左は −、右は ＋）、x で前後に振る（− が前）
//   ひじ：y で曲げる（左は −、右は ＋ で前に曲がる）
//   脚：x で前後に上げる（− が前）、ひざは x ＋ で後ろに曲がる
//   背骨・首・頭：x ＋ で前にかがむ、y ＋ でモデルの左を向く、z で横にかしげる
// 左右で同じ形のところは L だけ書けば、R は左右反転（y と z の符号を変える）して使う。

const Figure = (() => {
  /** 左右を反転した回転（X を軸にした鏡映。x はそのまま、y と z の符号を変える） */
  const mirror = (r) => [r[0], -r[1], -r[2]];

  // 腕の下ろし方の基本（気をつけより少し開く）
  const ARM_DOWN = -72;

  const POSES = [
    {
      id: 'stand', label: '立つ', tip: '左右の肩・腰の高さと、足の裏が床に着く角度を見る',
      C: {},
      L: { upperArm: [0, 0, ARM_DOWN], lowerArm: [0, -8, 0] },
    },
    {
      id: 'contrapposto', label: '片足に重心', tip: '体重の乗った脚の側で腰が上がり、肩は下がる（腰と肩の線が逆に傾く）',
      C: { hips: [0, 0, -7], spine: [0, 0, 4], chest: [0, 0, 5], neck: [0, 0, -3], head: [0, 0, -4] },
      L: { upperArm: [14, 0, -50], lowerArm: [0, -25, -88], hand: [0, 0, 20], upperLeg: [-6, 0, 6], lowerLeg: [14, 0, 0] },
      R: { upperArm: [0, 0, 75], lowerArm: [0, 10, 0], upperLeg: [0, 0, -8], foot: [0, 0, -6] },
    },
    {
      id: 'walk', label: '歩く', tip: '前に出した脚と反対の腕が前。肩と腰が少し逆にねじれる',
      C: { spine: [3, 5, 0], chest: [0, 5, 0], head: [0, -8, 0] },
      L: { upperArm: [22, 0, ARM_DOWN - 3], lowerArm: [0, -10, 0], upperLeg: [-28, 0, 0], lowerLeg: [10, 0, 0], foot: [-12, 0, 0] },
      R: { upperArm: [-28, 0, 75], lowerArm: [0, 30, 0], upperLeg: [16, 0, 0], lowerLeg: [28, 0, 0], foot: [10, 0, 0] },
    },
    {
      id: 'run', label: '走る', tip: '体が前に倒れ、ひじは90度くらいに曲がる。後ろ足のかかとが高く上がる',
      C: { spine: [14, 8, 0], chest: [6, 6, 0], neck: [-12, -6, 0], head: [-6, -6, 0] },
      L: { upperArm: [45, 0, -72], lowerArm: [0, -85, 0], upperLeg: [-62, 0, 0], lowerLeg: [70, 0, 0], foot: [-10, 0, 0] },
      R: { upperArm: [-50, 0, 72], lowerArm: [0, 95, 0], upperLeg: [22, 0, 0], lowerLeg: [85, 0, 0], foot: [25, 0, 0] },
    },
    {
      id: 'chair', label: '椅子に座る', tip: '太ももの長さが見えにくい向きでは、ひざの位置で長さを確かめる', seat: true,
      C: { spine: [6, 0, 0], neck: [-4, 0, 0] },
      L: { upperArm: [-18, 0, -70], lowerArm: [0, -45, 0], upperLeg: [-88, 0, 4], lowerLeg: [86, 0, 0], foot: [0, 0, 0] },
    },
    {
      id: 'hugknees', label: '体育座り', tip: '背中が丸くなり、すねと太ももで三角ができる', ground: true,
      C: { hips: [-20, 0, 0], spine: [24, 0, 0], chest: [18, 0, 0], neck: [6, 0, 0], head: [-6, 0, 0] },
      L: { upperArm: [-30, 0, -70], lowerArm: [0, -70, -10], upperLeg: [-120, 0, 6], lowerLeg: [104, 0, 0], foot: [10, 0, 0] },
    },
    {
      id: 'squat', label: 'しゃがむ', tip: '頭・腰・かかとが縦にそろうとバランスがとれて見える',
      C: { spine: [26, 0, 0], chest: [10, 0, 0], neck: [-18, 0, 0], head: [-10, 0, 0] },
      L: { upperArm: [-55, 0, -65], lowerArm: [0, -30, 0], upperLeg: [-112, 0, 12], lowerLeg: [140, 0, 0], foot: [-30, 0, 0] },
    },
    {
      id: 'wave', label: '手を挙げる', tip: '腕を上げると、その側の肩も一緒に上がる',
      C: { spine: [0, 0, 3], chest: [0, 0, 3], head: [0, 0, 6] },
      L: { upperArm: [0, 0, ARM_DOWN], lowerArm: [0, -8, 0] },
      R: { shoulder: [0, 0, -12], upperArm: [-10, 0, -62], lowerArm: [0, -10, -35], hand: [0, 0, -10] },
    },
    {
      id: 'lookback', label: '振り返る', tip: '腰→胸→首→頭の順に少しずつねじれる。首筋の線を追う',
      C: { spine: [0, 14, 0], chest: [0, 16, 0], upperChest: [0, 10, 0], neck: [0, 18, 0], head: [-4, 26, 0] },
      L: { upperArm: [20, 0, -70], lowerArm: [0, -10, 0], upperLeg: [0, 0, 2] },
      R: { upperArm: [-15, 0, 70], lowerArm: [0, 20, 0], upperLeg: [-6, 0, -2], lowerLeg: [10, 0, 0] },
    },
    {
      id: 'stretch', label: '伸び', tip: '腕を上げると胸が上がり、わき腹が長くなる',
      C: { spine: [-8, 0, 0], chest: [-6, 0, 0], neck: [-6, 0, 0], head: [-12, 0, 0] },
      L: { shoulder: [0, 0, 10], upperArm: [0, 0, 70], lowerArm: [0, 0, 15] },
    },
    {
      id: 'reach', label: '前に手を伸ばす', tip: '前にかがむと、背中から腰までが1本の弓になる',
      C: { spine: [28, -10, 0], chest: [14, -8, 0], neck: [-20, 0, 0], head: [-14, 6, 0] },
      L: { upperArm: [10, 0, -72], lowerArm: [0, -25, 0], upperLeg: [-8, 0, 2], lowerLeg: [24, 0, 0] },
      R: { shoulder: [0, 6, 0], upperArm: [0, 75, 30], lowerArm: [0, 8, 0], upperLeg: [32, 0, 0], lowerLeg: [4, 0, 0], foot: [14, 0, 0] },
    },
    {
      id: 'jump', label: 'ジャンプ', tip: '空中では体が弓なりになる。足先まで伸ばすと高く見える', air: true,
      C: { spine: [-10, 0, 0], chest: [-8, 0, 0], head: [-10, 0, 0] },
      L: { upperArm: [0, 0, 45], lowerArm: [0, 0, 20], upperLeg: [-30, 0, 8], lowerLeg: [80, 0, 0], foot: [40, 0, 0] },
      R: { upperArm: [-10, 0, -40], lowerArm: [0, 0, -10], upperLeg: [12, 0, -6], lowerLeg: [50, 0, 0], foot: [40, 0, 0] },
    },
    {
      id: 'kick', label: '蹴る', tip: '蹴る脚と反対に、上半身は少し後ろへ倒れてバランスをとる',
      C: { spine: [-12, -10, 0], chest: [-4, -6, 0], neck: [8, 6, 0], head: [8, 6, 0] },
      L: { upperArm: [-35, 0, -60], lowerArm: [0, -100, 0], upperLeg: [-85, 0, 4], lowerLeg: [8, 0, 0], foot: [-30, 0, 0] },
      R: { upperArm: [25, 0, 60], lowerArm: [0, 80, 0], upperLeg: [6, 0, -4], lowerLeg: [10, 0, 0], foot: [0, 0, -4] },
    },
  ];
  const POSE = Object.fromEntries(POSES.map((p) => [p.id, p]));

  const SIDE_BONES = ['shoulder', 'upperArm', 'lowerArm', 'hand', 'upperLeg', 'lowerLeg', 'foot', 'toes'];
  const CENTER_BONES = ['hips', 'spine', 'chest', 'upperChest', 'neck', 'head'];

  /**
   * ポーズを、VRM のボーン名 → [x, y, z]（度）にする。
   * jitter（0〜1）を渡すと、rng で各関節を少しずつ動かす（同じポーズでも毎回少し違う形になる）。
   */
  function boneRotations(pose, jitter = 0, rng = Math.random) {
    const out = {};
    const j = (r) => (jitter > 0 ? r.map((v) => Math.round(v + (rng() * 2 - 1) * 8 * jitter)) : r.slice());
    for (const b of CENTER_BONES) if (pose.C && pose.C[b]) out[b] = j(pose.C[b]);
    const L = pose.L || {};
    const R = pose.R || null;
    for (const b of SIDE_BONES) {
      const name = b[0].toUpperCase() + b.slice(1);
      if (L[b]) out['left' + name] = j(L[b]);
      const r = R ? R[b] : L[b] ? mirror(L[b]) : null;
      if (r) out['right' + name] = j(r);
    }
    return out;
  }

  // ---- 自分で作るポーズ ----
  // ボーンのつながり（VRM の名前。親 → 子）。ポーズを作るとき、ドラッグの回転を親の向きから直すのに使う
  const BONE_PARENT = { hips: null, spine: 'hips', chest: 'spine', upperChest: 'chest', neck: 'upperChest', head: 'neck' };
  for (const s of ['left', 'right']) {
    Object.assign(BONE_PARENT, {
      [`${s}Shoulder`]: 'upperChest', [`${s}UpperArm`]: `${s}Shoulder`, [`${s}LowerArm`]: `${s}UpperArm`, [`${s}Hand`]: `${s}LowerArm`,
      [`${s}UpperLeg`]: 'hips', [`${s}LowerLeg`]: `${s}UpperLeg`, [`${s}Foot`]: `${s}LowerLeg`, [`${s}Toes`]: `${s}Foot`,
    });
  }
  // 指（VRM 1.0 の名前）。親指は 中手（Metacarpal）・基節（Proximal）・末節（Distal）、ほかの指は 基節・中節（Intermediate）・末節
  const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'];
  const FINGER_PARTS = { Thumb: ['Metacarpal', 'Proximal', 'Distal'], Index: ['Proximal', 'Intermediate', 'Distal'] };
  const partsOf = (f) => FINGER_PARTS[f] || FINGER_PARTS.Index;
  const FINGER_BONES = [];
  for (const s of ['left', 'right']) {
    for (const f of FINGERS) {
      let parent = `${s}Hand`;
      for (const part of partsOf(f)) {
        const n = `${s}${f}${part}`;
        BONE_PARENT[n] = parent;
        FINGER_BONES.push(n);
        parent = n;
      }
    }
  }
  const BONE_NAMES = Object.keys(BONE_PARENT);
  /** 印やつまみで動かす骨（指は「手の形」で選ぶので入れない） */
  const BODY_BONES = BONE_NAMES.filter((n) => !FINGER_BONES.includes(n));
  const MY = 'my:'; // 自分のポーズの印（'my:' + key）

  // ---- 手の形 ----
  // 左手で書く（右手は左右反転して使う）。T ポーズで指は +X を向き、手のひらは下（−Y）。
  // 指を曲げる（握る）のは z −、指を開く（人さし指側へ）は y −。
  // 親指は前（+Z）向き：y ＋ で指の方へ寄り、z − で手のひらの方へ曲がる（画面で見て合わせた値）
  const curl = (p, i, d, spread = 0) => ({ Proximal: [0, spread, -p], Intermediate: [0, 0, -i], Distal: [0, 0, -d] });
  const thumb = (m, p, d) => ({ Metacarpal: m, Proximal: p, Distal: d });
  const FIST = curl(80, 95, 55);
  const FIST_THUMB = thumb([15, 40, -15], [0, 20, -20], [0, 30, 0]); // 握った指の前に回す
  const HANDS = [
    { id: 'relax', label: '力を抜いた手', tip: '指が少しずつ曲がった、ふだんの手',
      f: { Thumb: thumb([8, 18, -5], [0, 8, -8], [0, 10, 0]), Index: curl(12, 18, 10, -3), Middle: curl(18, 24, 12), Ring: curl(24, 30, 14, 3), Little: curl(30, 34, 16, 7) } },
    { id: 'open', label: 'パー', tip: '指をのばして開いた手',
      f: { Thumb: thumb([0, -10, 0], [0, 0, 0], [0, 0, 0]), Index: curl(0, 0, 0, -10), Middle: curl(0, 0, 0, -2), Ring: curl(0, 0, 0, 6), Little: curl(0, 0, 0, 15) } },
    { id: 'fist', label: 'グー', tip: '握った手。親指は人さし指と中指の上',
      f: { Thumb: FIST_THUMB, Index: FIST, Middle: FIST, Ring: FIST, Little: FIST } },
    { id: 'point', label: '指さし', tip: '人さし指だけのばす',
      f: { Thumb: thumb([15, 35, -15], [0, 15, -18], [0, 25, 0]), Index: curl(0, 0, 0, -2), Middle: FIST, Ring: FIST, Little: FIST } },
    { id: 'peace', label: 'ピース', tip: '人さし指と中指をのばして開く',
      f: { Thumb: FIST_THUMB, Index: curl(0, 0, 0, -10), Middle: curl(0, 0, 0, 8), Ring: FIST, Little: FIST } },
    { id: 'hold', label: '物を持つ', tip: '棒やコップを持つくらいに丸めた手',
      f: { Thumb: thumb([15, 28, -10], [0, 12, -12], [0, 18, 0]), Index: curl(45, 50, 30, -2), Middle: curl(50, 55, 30), Ring: curl(55, 60, 32, 2), Little: curl(60, 62, 34, 4) } },
    { id: 'flat', label: 'まっすぐ', tip: '指をそろえてのばした手（T ポーズと同じ）', f: {} },
  ];
  const HAND = Object.fromEntries(HANDS.map((h) => [h.id, h]));
  /** 手の形 id の、片手（'left' / 'right'）の指の骨 → [x,y,z]（その手の指の骨は全部入れる。動かさない骨は [0,0,0]） */
  function handBones(id, side) {
    const h = HAND[id];
    if (!h) return null;
    const out = {};
    for (const f of FINGERS) {
      for (const part of partsOf(f)) {
        const r = (h.f[f] && h.f[f][part]) || [0, 0, 0];
        out[`${side}${f}${part}`] = side === 'left' ? r.slice() : mirror(r);
      }
    }
    return out;
  }
  /** ポーズの片手の指が、どの手の形か（どれでもなければ ''） */
  function handShapeOf(bones, side) {
    const b = bones || {};
    const near = (a, c) => a.every((v, i) => Math.abs(v - c[i]) < 0.6);
    for (const h of HANDS) {
      const want = handBones(h.id, side);
      if (Object.entries(want).every(([n, r]) => near(b[n] || [0, 0, 0], r))) return h.id;
    }
    return '';
  }
  /** ポーズの片手の指を、手の形にする */
  function withHand(bones, side, id) {
    const hb = handBones(id, side);
    if (!hb) return cleanBones(bones);
    return cleanBones({ ...bones, ...hb });
  }

  // 関節の名前と、つまみ（x・y・z）が何をするか。twist はひねる軸（T ポーズでの骨の向き）
  const BODY = ['前後に曲げる', '左右を向く', '横にかしげる'];
  const JOINT = {
    hips: { label: '腰', axes: BODY, twist: [0, 1, 0] },
    spine: { label: '背骨', axes: BODY, twist: [0, 1, 0] },
    chest: { label: '胸', axes: BODY, twist: [0, 1, 0] },
    upperChest: { label: '胸の上', axes: BODY, twist: [0, 1, 0] },
    neck: { label: '首', axes: BODY, twist: [0, 1, 0] },
    head: { label: '頭', axes: BODY, twist: [0, 1, 0] },
    shoulder: { label: '肩', axes: ['ひねる', '前後に出す', '上げ下げ'], twist: [1, 0, 0] },
    upperArm: { label: '二の腕', axes: ['前後に振る', '水平に振る', '上げ下げ'], twist: [1, 0, 0] },
    lowerArm: { label: 'ひじ', axes: ['ひねる', '曲げる', '上下に曲げる'], twist: [1, 0, 0] },
    hand: { label: '手首', axes: ['ひねる', '前後に曲げる', '上下に曲げる'], twist: [1, 0, 0] },
    upperLeg: { label: '太もも', axes: ['前後に上げる', 'ひねる', '横に開く'], twist: [0, -1, 0] },
    lowerLeg: { label: 'ひざ', axes: ['曲げる', 'ひねる', '横に曲げる'], twist: [0, -1, 0] },
    foot: { label: '足首', axes: ['つま先を上げ下げ', '内・外に向ける', '横に傾ける'], twist: [0, 0, 1] },
    toes: { label: 'つま先', axes: ['曲げる', '左右', '横に傾ける'], twist: [0, 0, 1] },
  };
  /** 関節の情報（名前・つまみの意味・ひねる軸）。左右があるものは「左ひじ」など（モデルから見た左右） */
  function jointInfo(name) {
    const m = /^(left|right)(\w)(\w*)$/.exec(name);
    if (m) {
      const j = JOINT[m[2].toLowerCase() + m[3]];
      if (!j) return null;
      const k = m[1] === 'left' ? 1 : -1;
      return { label: (m[1] === 'left' ? '左' : '右') + j.label, axes: j.axes, twist: j.twist.map((v, i) => (i === 0 ? v * k : v)) };
    }
    return JOINT[name] ? { ...JOINT[name] } : null;
  }

  /** 角度を −180〜180 に回し、0.1度に丸める */
  const wrapDeg = (v) => {
    const r = ((((Number(v) + 180) % 360) + 360) % 360) - 180;
    return Math.round(r * 10) / 10 || 0;
  };
  /** 保存したポーズのボーンを、知っている名前・正しい数だけにする（全部 0 の関節は省く） */
  function cleanBones(b) {
    const out = {};
    if (!b || typeof b !== 'object') return out;
    for (const name of BONE_NAMES) {
      const r = b[name];
      if (!Array.isArray(r) || r.length !== 3 || !r.every((v) => Number.isFinite(Number(v)))) continue;
      const v = r.map(wrapDeg);
      if (v.some((x) => x !== 0)) out[name] = v;
    }
    return out;
  }
  /** 片側（'left' か 'right'）の形を、反対側に左右反転してうつす */
  function mirrorSide(bones, from) {
    const to = from === 'left' ? 'right' : 'left';
    const out = { ...bones };
    for (const name of BONE_NAMES) {
      if (!name.startsWith(to)) continue;
      const src = from + name.slice(to.length);
      if (bones[src]) out[name] = mirror(bones[src]);
      else delete out[name];
    }
    return cleanBones(out);
  }
  /** 体の真ん中（腰・背骨・首・頭）の傾きとひねりを、左右反転する（全体を鏡に映した形） */
  function mirrorAll(bones) {
    const out = {};
    for (const name of BONE_NAMES) {
      const m = /^(left|right)(.*)$/.exec(name);
      const src = m ? (m[1] === 'left' ? 'right' : 'left') + m[2] : name;
      if (bones[src]) out[name] = mirror(bones[src]);
    }
    return cleanBones(out);
  }
  /** 自分のポーズ（{ key, name, bones }）を整える。おかしいものは null */
  function cleanUserPose(p) {
    if (!p || typeof p !== 'object' || typeof p.key !== 'string' || !/^[a-z0-9]{1,24}$/.test(p.key)) return null;
    const name = String(p.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!name) return null;
    return { key: p.key, name, bones: cleanBones(p.bones) };
  }

  // ---- 見る角度 ----
  // yaw：モデルを見る向き（0＝正面、90＝モデルの左側、180＝背中）
  // pitch：カメラの高さ（＋＝見下ろす、−＝見上げる）
  // lens：35mm 判に直した焦点距離（小さいほどパースが強い）
  const LEVELS = {
    easy: { label: 'やさしい', yaw: [-60, 60], back: 0.15, pitch: [-8, 15], lens: [50, 85] },
    normal: { label: 'ふつう', yaw: [-180, 180], back: 0, pitch: [-25, 35], lens: [35, 50] },
    hard: { label: 'むずかしい', yaw: [-180, 180], back: 0, pitch: [-55, 65], lens: [24, 35] },
  };
  const LENSES = [24, 35, 50, 85];

  /** 縦の画角（度）。35mm 判（24mm の高さ）で計算する */
  const lensFov = (mm) => (2 * Math.atan(12 / mm) * 180) / Math.PI;

  const between = (rng, [a, b]) => a + (b - a) * rng();

  /** ランダムな見る角度と光の向き */
  function randomView(level, rng = Math.random) {
    const L = LEVELS[level] || LEVELS.normal;
    let yaw = Math.round(between(rng, L.yaw));
    if (L.back && rng() < L.back) yaw = 180 - Math.round(between(rng, [-40, 40]));
    yaw = ((((yaw + 180) % 360) + 360) % 360) - 180;
    const pitch = Math.round(between(rng, L.pitch));
    const lens = L.lens[Math.floor(rng() * L.lens.length)];
    const light = Math.round(between(rng, [-150, 150]));
    return { yaw, pitch, lens, light };
  }

  /** 次のポーズ（直前と同じものは避ける） */
  function pickPose(rng = Math.random, prevId = null, ids = POSES.map((p) => p.id)) {
    const pool = ids.filter((id) => id !== prevId && POSE[id]);
    const list = pool.length ? pool : ids.filter((id) => POSE[id]);
    return list[Math.floor(rng() * list.length)] || 'stand';
  }

  /** 角度を言葉にする（「左ななめ前・少し見下ろす・広角」など） */
  function describe(v) {
    const a = Math.abs(v.yaw);
    const side = v.yaw > 0 ? '左' : '右'; // モデルの左右
    let dir;
    if (a <= 15) dir = '正面';
    else if (a <= 60) dir = `${side}ななめ前`;
    else if (a <= 120) dir = `${side}横`;
    else if (a <= 165) dir = `${side}ななめ後ろ`;
    else dir = '後ろ';
    let h = '';
    if (v.pitch >= 40) h = '真上に近い見下ろし';
    else if (v.pitch >= 15) h = '見下ろし';
    else if (v.pitch <= -35) h = '真下に近いあおり';
    else if (v.pitch <= -12) h = 'あおり';
    else h = '目の高さ';
    const lens = v.lens <= 28 ? '広角（パース強め）' : v.lens <= 40 ? 'やや広角' : v.lens >= 70 ? '望遠（パース弱め）' : '標準';
    return `${dir}・${h}・${lens}`;
  }

  // ---- 答え合わせ ----
  const SCORES = [
    { v: 2, label: '合っていた' },
    { v: 1, label: '少しずれた' },
    { v: 0, label: '大きくずれた' },
  ];
  const TAGS = [
    { id: 'proportion', label: '頭身・長さ', tip: '頭の大きさを物差しにして、肩幅・腕・脚の長さを測る' },
    { id: 'angle', label: '体の向き', tip: '胸の箱と腰の箱を別々に描き、それぞれの向きを決める' },
    { id: 'balance', label: '重心・バランス', tip: '首の付け根から下ろした線が、体重の乗った足に落ちるか見る' },
    { id: 'perspective', label: '遠近・パース', tip: '近い手足は太く大きく、重なりで前後をはっきりさせる' },
    { id: 'limbs', label: '腕・脚の形', tip: '腕と脚は円柱で描いてから、筋肉の膨らみを足す' },
    { id: 'gesture', label: '動きが硬い', tip: '最初に背骨の流れを1本の線で描いてから肉付けする' },
  ];
  const TAG = Object.fromEntries(TAGS.map((t) => [t.id, t]));
  const SHOWS = { look: '見ながら描く', memory: '10秒見て、記憶で描く' };
  const MEMORY_MS = 10000;
  const MODELS = { study: '素体', uniform: '制服', custom: '読み込んだモデル' };

  const cleanTags = (tags) => [...new Set((Array.isArray(tags) ? tags : []).filter((t) => TAG[t]))];

  /** お手本窓から届いた記録を、保存する形に整える（おかしいものは null） */
  function cleanRecord(p, date) {
    if (!p || typeof p !== 'object') return null;
    const num = (v, lim) => (Number.isFinite(Number(v)) ? Math.max(-lim, Math.min(lim, Math.round(Number(v)))) : NaN);
    const r = {
      date,
      pose: POSE[p.pose] ? p.pose : '',
      yaw: num(p.yaw, 180),
      pitch: num(p.pitch, 90),
      lens: LENSES.includes(Number(p.lens)) ? Number(p.lens) : 50,
      level: LEVELS[p.level] ? p.level : 'normal',
      show: SHOWS[p.show] ? p.show : 'look',
      model: MODELS[p.model] ? p.model : 'study',
      sec: Math.max(0, Math.min(3600, Math.round(Number(p.sec) || 0))),
      score: [0, 1, 2].includes(Number(p.score)) ? Number(p.score) : NaN,
      tags: cleanTags(p.tags),
    };
    return r.pose && [r.yaw, r.pitch, r.score].every(Number.isFinite) ? r : null;
  }

  /** 記録のまとめ：ポーズごとの数と点、多かったずれ */
  function summary(recs) {
    const list = Array.isArray(recs) ? recs : [];
    const byPose = {};
    const tagN = {};
    for (const r of list) {
      const p = (byPose[r.pose] = byPose[r.pose] || { n: 0, pts: 0 });
      p.n++;
      p.pts += Number(r.score) || 0;
      for (const t of r.tags || []) tagN[t] = (tagN[t] || 0) + 1;
    }
    const poses = Object.entries(byPose)
      .filter(([id]) => POSE[id])
      .map(([id, p]) => ({ id, label: POSE[id].label, n: p.n, avg: p.pts / p.n }))
      .sort((a, b) => b.n - a.n);
    const tags = Object.entries(tagN)
      .filter(([id]) => TAG[id])
      .map(([id, n]) => ({ id, n, label: TAG[id].label, tip: TAG[id].tip }))
      .sort((a, b) => b.n - a.n);
    const good = list.filter((r) => r.score === 2).length;
    return { n: list.length, good, poses, tags };
  }

  // ---------- 3D の見方（操作方法・画質） ----------
  // 操作方法。buttons はマウスのボタン（left / middle / right）に何を割り当てるか：
  //   rotate（回す）・pan（動かす）・dolly（寄る）・null（何もしない）。
  // どの方式でも、ホイールで寄る・Alt＋左ドラッグで光・ダブルクリックでそこを中心に・キーボードは同じ
  const CONTROLS = {
    standard: {
      label: '標準（左で回す）',
      buttons: { left: 'rotate', middle: 'dolly', right: 'pan' },
      help: ['左ドラッグ：回す', '右ドラッグ（Shift＋左）：動かす', 'ホイール：寄る'],
    },
    pen: {
      label: 'ペン・液タブ向け',
      buttons: { left: 'rotate', middle: 'dolly', right: 'pan' },
      ctrlDolly: true,
      help: ['ペンでドラッグ：回す', 'Shift＋ドラッグ：動かす', 'Ctrl＋ドラッグ：寄る'],
    },
    mmd: {
      label: 'MMD 式（右で回す）',
      buttons: { left: null, middle: 'pan', right: 'rotate' },
      help: ['右ドラッグ：回す', 'ホイールドラッグ：動かす', 'ホイール：寄る'],
    },
    blender: {
      label: 'Blender 式（中ボタンで回す）',
      buttons: { left: null, middle: 'rotate', right: null },
      help: ['ホイールドラッグ：回す', 'Shift＋ホイールドラッグ：動かす', 'ホイール：寄る', 'テンキー 1・3・7：正面・横・上'],
    },
  };
  const COMMON_HELP = ['Alt＋左ドラッグ：光', 'ダブルクリック：そこを中心に', 'F：全身に戻す'];
  const controlsOf = (id) => CONTROLS[id] || CONTROLS.standard;
  const controlsHelp = (id) => [...controlsOf(id).help, ...COMMON_HELP];

  // 画質。fast は軽く、anime・soft はアニメ調のゲーム風（anime-shade.js）、real は環境光・物の間の陰つき、rt はレイトレーシング（光の跳ね返りまで計算）
  const QUALITY = {
    anime: { label: 'アニメ（くっきり）', tip: '原神のような、境目のはっきりした影・髪のつや・ふちの光・色のついた輪郭線' },
    soft: { label: 'アニメ（質感あり）', tip: 'NTE や白銀の城のような、やわらかい影に、肌・髪・布・革のつやを足した描き方' },
    real: { label: '写実', tip: 'まわりからの光・物の間の陰をつけた、現実に近い描き方' },
    rt: { label: 'レイトレーシング', tip: '光の跳ね返り・やわらかい影まで計算する写実の描き方。止めて見ると少しずつきれいになる（色つき・粘土のとき）' },
    fast: { label: '軽い', tip: '古いパソコンでも動く表示' },
  };
  // 光の当て方のプリセット（light はカメラから見た向き：0＝カメラの後ろから、＋＝右から、±180＝逆光。height は高さの角度）
  const LIGHTS = [
    { id: 'front', label: '正面寄り', tip: 'やわらかい影。形を見やすい', light: -30, height: 40 },
    { id: 'side', label: '横から', tip: '明るい側と影の側がはっきり分かれる', light: -85, height: 25 },
    { id: 'back', label: '逆光', tip: '体のほとんどが影色になり、ふちが光る', light: 165, height: 30 },
    { id: 'top', label: '真上から', tip: '顔や胸の下に影ができる', light: -20, height: 82 },
  ];
  /** 今の光がどのプリセットか（どれでもなければ ''） */
  const lightPresetOf = (light, height) => {
    const p = LIGHTS.find((x) => Math.abs(((Number(light) - x.light + 540) % 360) - 180) <= 2 && Math.abs(Number(height) - x.height) <= 2);
    return p ? p.id : '';
  };

  // 前の版の「きれい」（fine）は、アニメ（くっきり）にする
  const qualityOf = (id) => (QUALITY[id] ? id : 'anime');

  /** 自由に見るときの設定を正しい範囲にそろえる（保存した値が壊れていても使えるように） */
  function cleanViewSettings(p) {
    const s = p && typeof p === 'object' ? p : {};
    const num = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
    return {
      controls: CONTROLS[s.controls] ? s.controls : 'standard',
      quality: qualityOf(s.quality),
      lightHeight: num(s.lightHeight, 5, 85, 45),
      outline: s.outline !== false,
    };
  }

  return {
    POSES, POSE, LEVELS, LENSES, SCORES, TAGS, TAG, SHOWS, MEMORY_MS, MODELS, CONTROLS, QUALITY,
    mirror, boneRotations, lensFov, randomView, pickPose, describe, cleanTags, cleanRecord, summary,
    controlsOf, controlsHelp, qualityOf, cleanViewSettings, LIGHTS, lightPresetOf,
    BONE_PARENT, BONE_NAMES, BODY_BONES, FINGER_BONES, HANDS, HAND, handBones, handShapeOf, withHand, MY, jointInfo, wrapDeg, cleanBones, mirrorSide, mirrorAll, cleanUserPose,
  };
})();

if (typeof module !== 'undefined') module.exports = Figure;
