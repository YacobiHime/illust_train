'use strict';
// Drawabox のレッスン構成（日本語の要約）。
// 教材の図や本文は転載せず、詳しい手順は公式ページ（無料・英語）で見る。
//   warmup: true … レッスンで完了にするとウォームアップくじの候補に入る
//   wdesc       … ウォームアップでやる量の目安
//   optional    … 任意（終わらなくても次へ進める）
//   goal        … 完了の目安（このアプリでの目安）。{ count: 描いた形の数, unit: 数え方, min: 描いた分数,
//                   by: 絵からの数え方（strokes.js。lines 引いた線・sets 重ね線の組・planes 平面・boxes 箱。無ければ離れた形のかたまり） }
//                 課題の時間に保存した絵から形の数を数え、count か min のどちらかに届いたら完了（学ぶのクイズも必要）。
//                 count が無い演習は時間だけ、どちらも無い演習（レッスン0）は学ぶだけで完了

const CURRICULUM = [
  {
    id: 'l0', title: 'レッスン0', name: '進め方の説明',
    url: 'https://drawabox.com/lesson/0',
    effect: '練習の続け方そのもの',
    exercises: [
      { id: 'l0-read', name: 'レッスン0の要点を学ぶ', desc: '練習の目的、50%ルール、ウォームアップ、描き直さないこと。「学ぶ」で読んでクイズに答える。' },
    ],
  },
  {
    id: 'l1', title: 'レッスン1', name: '線・楕円・箱',
    url: 'https://drawabox.com/lesson/1',
    effect: '線の安定、目・顔の輪郭、パース',
    exercises: [
      { id: 'l1-superimposed', goal: { count: 16, unit: '組', min: 40, by: 'sets' }, name: '重ね線', desc: '始点と終点を決め、同じ線を何度もなぞるように一気に引く。', warmup: true, wdesc: '線を数本、それぞれ8回ほど重ねる' },
      { id: 'l1-ghosted-lines', goal: { count: 50, unit: '本', min: 40, by: 'lines' }, name: 'ゴースティング線', desc: '点を2つ打ち、素振りしてから一発で結ぶ。', warmup: true, wdesc: '点を打って線を数本' },
      { id: 'l1-ghosted-planes', goal: { count: 10, unit: '枚', min: 40, by: 'planes' }, name: 'ゴースティング平面', desc: '4点で平面を作り、辺と対角線をゴースティングで引く。', warmup: true, wdesc: '平面を2〜3枚' },
      { id: 'l1-ellipse-tables', goal: { min: 40 }, name: '楕円の表', desc: '枠の中に楕円を隙間なく並べる。2〜3周なぞるように描く。', warmup: true, wdesc: '楕円を1列だけ' },
      { id: 'l1-ellipses-in-planes', goal: { count: 12, unit: '組', min: 40, by: 'frames' }, name: '平面内の楕円', desc: 'ゴースティング平面の中に、4辺に接する楕円を描く。', warmup: true, wdesc: '平面と楕円を2〜3組' },
      { id: 'l1-funnels', goal: { count: 8, unit: 'こ', min: 40 }, name: '漏斗', desc: '中心線に沿って、幅が少しずつ変わる楕円を並べる。', warmup: true, wdesc: '漏斗を1つ' },
      { id: 'l1-plotted', goal: { min: 30 }, name: '透視図の箱', desc: '消失点から線を引いて、隠れた辺まで描き込んだ箱を作る。' },
      { id: 'l1-rough', goal: { min: 60 }, name: 'ラフパースの箱', desc: '地平線上の消失点に向けて箱を描き、線を延長してずれを確かめる。', warmup: true, wdesc: '箱を2〜3個' },
      { id: 'l1-rotated', goal: { min: 60 }, name: '回転する箱', desc: '少しずつ回転させた箱を並べ、立体を頭の中で回す。' },
      { id: 'l1-organic', goal: { count: 30, unit: 'こ', min: 60, by: 'boxes' }, name: '自由配置の箱', desc: '大きさと向きを変えた箱を、手前から奥へ流れるように置く。', warmup: true, wdesc: '箱を数個' },
    ],
  },
  {
    id: 'c250', title: '250ボックス', name: '箱を250個', challenge: true,
    url: 'https://drawabox.com/lesson/250boxes/2/about',
    effect: '体の向き・あおり・俯瞰の感覚',
    exercises: [
      { id: 'c250-boxes', goal: { count: 250, unit: 'こ', by: 'boxes' }, name: '箱を250個描く', desc: '消失点を意識し、大きさと角度を変えた箱を描き続ける。1日数個ずつのマラソンで。', warmup: true, wdesc: '箱を2〜3個' },
    ],
  },
  {
    id: 'l2', title: 'レッスン2', name: '輪郭線・質感・形の交差',
    url: 'https://drawabox.com/lesson/2',
    effect: '手足・胴体の円柱的な捉え方、服・髪の流れ',
    exercises: [
      { id: 'l2-arrows', goal: { count: 6, unit: '本', min: 30 }, name: '有機的な矢印', desc: '空間を泳ぐリボンのような矢印を、奥行きを意識して描く。', warmup: true, wdesc: '矢印を2〜3本' },
      { id: 'l2-sausage', goal: { count: 16, unit: 'こ', min: 40 }, name: 'ソーセージ型と輪郭線', desc: 'ソーセージ型の立体を描き、表面を回り込む輪郭線を入れる。', warmup: true, wdesc: 'ソーセージ型を数個（輪郭線つき）' },
      { id: 'l2-texture', goal: { min: 40 }, name: '質感の観察', desc: '素材の質感を、線ではなく影の形で描き分ける。' },
      { id: 'l2-dissections', goal: { min: 40 }, name: '断面の質感', desc: 'ソーセージ型を区切り、それぞれに違う素材の質感を描く。' },
      { id: 'l2-intersections', goal: { min: 40 }, name: '形の交差', desc: '箱・球・円柱などを組み合わせ、交わる線を考えて描く。' },
      { id: 'l2-organic-intersections', goal: { min: 60 }, name: '有機的な形の交差', desc: '柔らかい形を積み重ね、重さで変形する様子と影を描く。' },
    ],
  },
  {
    id: 'c25t', title: '25テクスチャ', name: '質感を25種', challenge: true, optional: true,
    url: 'https://drawabox.com/lesson/25textures',
    effect: '髪や布の質感（後回しでよい）',
    exercises: [
      { id: 'c25t-done', goal: { min: 300 }, name: '質感を25種描く', desc: '素材の質感を影の形で描き分ける。任意。', optional: true },
    ],
  },
  {
    id: 'l3', title: 'レッスン3', name: '植物',
    url: 'https://drawabox.com/lesson/3',
    effect: '背景小物、構築の考え方',
    exercises: [
      { id: 'l3-leaves', goal: { min: 30 }, name: '葉', desc: '流れの線から葉の形を作り、縁の細部を足していく。', warmup: true, wdesc: '葉を2〜3枚' },
      { id: 'l3-branches', goal: { min: 30 }, name: '枝', desc: '楕円をガイドに、重なる線で枝を滑らかにつなぐ。', warmup: true, wdesc: '枝を1〜2本' },
      { id: 'l3-construction', goal: { min: 360 }, name: '植物の構築', desc: '花や葉を単純な形から組み立てる。' },
    ],
  },
  {
    id: 'l4', title: 'レッスン4', name: '昆虫',
    url: 'https://drawabox.com/lesson/4',
    effect: '関節・装甲・メカ的な衣装',
    exercises: [
      { id: 'l4-construction', goal: { min: 360 }, name: '昆虫の構築', desc: '体節を立体の組み合わせで描く。' },
    ],
  },
  {
    id: 'l5', title: 'レッスン5', name: '動物',
    url: 'https://drawabox.com/lesson/5',
    effect: '人体の量感、マスコット',
    exercises: [
      { id: 'l5-construction', goal: { min: 360 }, name: '動物の構築', desc: '胴体と脚を量感で組み立てる。' },
    ],
  },
  {
    id: 'c250c', title: '250シリンダー', name: '円柱を250個', challenge: true,
    url: 'https://drawabox.com/lesson/250cylinders',
    effect: '腕・脚・武器など、筒の形',
    exercises: [
      { id: 'c250-cyl', goal: { count: 250, unit: 'こ' }, name: '円柱を250個描く', desc: '両端の楕円を中心の線にそろえ、向きと長さを変えた円柱を描き続ける。後半は箱の中に円柱を作る。', warmup: true, wdesc: '円柱を2〜3個' },
    ],
  },
  {
    id: 'l6', title: 'レッスン6', name: '日用品',
    url: 'https://drawabox.com/lesson/6',
    effect: '小物・家具',
    exercises: [
      { id: 'l6-construction', goal: { min: 360 }, name: '日用品の構築', desc: '正確な寸法で物を組み立てる。' },
    ],
  },
  {
    id: 'c25w', title: '25ホイール', name: '車輪を25個', challenge: true,
    url: 'https://drawabox.com/lesson/25wheels',
    effect: '武器・アクセサリー',
    exercises: [
      { id: 'c25w-done', goal: { count: 25, unit: 'こ', min: 500 }, name: '車輪を25個描く', desc: '楕円と円柱を正確に組み立てる。' },
    ],
  },
  {
    id: 'l7', title: 'レッスン7', name: '乗り物',
    url: 'https://drawabox.com/lesson/7',
    effect: 'メカ・背景',
    exercises: [
      { id: 'l7-construction', goal: { min: 360 }, name: '乗り物の構築', desc: '複雑な機械を組み立てる。' },
    ],
  },
];

// 何も終えていないうちのウォームアップ（ガイド：最初は重ね線とゴースティング線だけでよい）
const WARMUP_FALLBACK = ['l1-superimposed', 'l1-ghosted-lines'];

const COPY_DESC = '2分で全体の傾きとシルエット → 目の大きさと位置・頭身・線の強弱を観察して描く → 原画と重ねて、お手本窓の「ずれを記録」でずれたところを選ぶ（翌日から、その絵を記憶で描く予定に入ります）。描き直しの日の絵があれば、先にそれを記憶で描く。';

// 自由描き15分のおすすめ（曜日ごと。分析模写は週3、人体は週2）
// needs … このレッスンを終えるまでは出さず、FREE_BASIC にする（頭は箱と楕円、人体はソーセージ型を学んでから）
const FREE_PLAN = {
  0: { needs: 'l1', title: '頭部の立体', desc: '頭を球と箱で捉え、顔の中心線と目の高さの十字線を入れてから、いろいろな角度で描く。', tools: ['head'] },
  1: { title: '分析模写', desc: COPY_DESC, tools: ['image', 'memory'] },
  2: { needs: 'l2', title: '箱と円柱で人体を組む', desc: '胸郭と骨盤を箱、腕と脚をソーセージ型で置き、その上にキャラを着せる。', tools: ['gesture', 'box'] },
  3: { title: '分析模写', desc: COPY_DESC, tools: ['image', 'memory'] },
  4: { needs: 'l2', title: '箱と円柱で人体を組む', desc: '胸郭と骨盤を箱、腕と脚をソーセージ型で置き、その上にキャラを着せる。', tools: ['gesture', 'box'] },
  5: { title: '分析模写', desc: COPY_DESC, tools: ['image', 'memory'] },
  6: { title: '自由に描く日', desc: '余裕があれば、すべて自由描きにしてもよい（始める前に「今日は全部自由描き」にチェック）。', tools: ['gesture'] },
};

// 頭・人体の組み立ての土台（レッスン1・2）を終えるまでの、自由描きのおすすめ
const FREE_BASIC = { title: '好きな絵を描く', desc: '模写でもオリジナルでも、好きな絵を楽しんで描く。頭部や人体の組み立ては、箱と楕円（レッスン1）・ソーセージ型（レッスン2）を終えると、ここに出てきます。', tools: ['image'] };

// 分析模写で見るところ（ガイドより）
// names … 模写用フォルダの名前にこれが入っていたら、その絵の「見るところ」として出す（空白は無視）
const COPY_POINTS = [
  { artist: '武内崇', names: ['武内崇'], points: '太めで均一な輪郭線、硬い布の折れ方、鎧や武器の立体感' },
  { artist: '矢吹健太朗', names: ['矢吹健太朗', '矢吹健太郎'], points: '体のボリュームとくびれ、体の丸みに沿う布のシワ、あおり・俯瞰の構図' },
  { artist: '矢野茜', names: ['矢野茜'], points: 'アニメのキャラクター設定画（正面・横・後ろ）を題材に、角度が変わっても目鼻口の位置と頭身がそろっているか。アニメで動かすために線の数を絞った描き方と、影の形の決め方' },
];

const ART_KINDS = [
  { id: '', label: '未分類' },
  { id: 'warmup', label: 'ウォームアップ' },
  { id: 'drill', label: 'Drawabox課題' },
  { id: 'free', label: '自由描き' },
  { id: 'copy', label: '模写' },
  { id: 'piece', label: '作品づくり' },
];
