// アニメ調のゲームのような描き方（figure3d.js から使う）。
// MToon（VRM で標準のアニメ調）の「形・テクスチャ・落ち影」はそのまま使い、色を決めるところだけをここの計算に差しかえる。
//
//  1. 影の色   … 黒くせず、元の色から決める（肌は赤みのある影、白い布は青紫の影）。境目に少しだけ鮮やかな色が出る
//  2. 顔       … 光を頭の横向きだけで見て、大きなきれいな影にする。前髪の影が顔に落ちる
//  3. 髪       … 毛の流れにそったつや（光と見る向きで動く）
//  4. ふちの光 … 後ろが遠いところだけ光らせる（1枚目に奥行きを描いておき、ずらして比べる）
//  5. 質感     … 革・金属・布のつやを分ける（「質感あり」で強く出る）
//  6. 仕上げ   … 明るいところのにじみ（ブルーム）と、色のめりはり
//
// 見た目は uStyle で2つ：0＝くっきり（境目のはっきりした2段の影）・1＝質感あり（やわらかい影とつや）。
// どちらも特定のゲームのデータやシェーダーを使ったものではなく、よくある考え方をこのアプリ用に書いたもの。
import * as THREE from './vendor/three/three.module.min.js';
import { Pass, FullScreenQuad } from './vendor/three/Pass.js';

/** 材質の種類。シェーダーの aKind と同じ番号 */
export const KIND = { cloth: 0, skin: 1, face: 2, hair: 3, eye: 4, leather: 5, metal: 6 };

const PARS = /* glsl */`
uniform sampler2D aDepth;      // r … カメラからの距離（0＝何も無い）、g … 材質の種類
uniform vec2 aRes;             // 画面の大きさ（画素）
uniform float aPre;            // 1 … 奥行きだけを描く1枚目
uniform float aStyle;          // 0 くっきり 〜 1 質感あり
uniform float aKind;
uniform float aLineOn;
uniform vec3 aHeadU, aHeadF, aHeadC; // 頭の上・前の向きと、頭の真ん中（カメラから見た座標）
uniform float aHeadR;          // 頭の大きさ
uniform vec3 aToon;            // モデルのトゥーンの影色（r < 0 なら無し）

float aLum( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
vec3 aSat( vec3 c, float s ) { return max( vec3( 0.0 ), mix( vec3( aLum( c ) ), c, s ) ); }
bool aIs( float k ) { return abs( aKind - k ) < 0.5; }

/** 肌色らしさ（赤 > 緑 > 青 で、明るく、ほどほどの鮮やかさ） */
float aWarm( vec3 c ) {
  float mx = max( c.r, max( c.g, c.b ) ), mn = min( c.r, min( c.g, c.b ) );
  float s = ( mx - mn ) / max( mx, 1e-3 );
  return step( c.g, c.r ) * step( c.b, c.g * 1.04 ) * smoothstep( 0.05, 0.16, s ) * smoothstep( 0.18, 0.45, mx );
}
/** 元の色から影の色を決める */
vec3 aShadeOf( vec3 b, float skin ) {
  vec3 cool = vec3( 0.585, 0.605, 0.745 );                   // 白・黒・寒い色：青紫に寄せる
  vec3 warm = vec3( 0.70, 0.50, 0.52 );                   // 茶・赤など
  vec3 sk = vec3( 0.79, 0.615, 0.61 );                   // 肌：赤みを残す
  vec3 t = mix( mix( cool, warm, aWarm( b ) ), sk, skin );
  if ( aToon.r >= 0.0 && skin < 0.5 ) t = mix( t, aToon, 0.45 );
  if ( aIs( 3.0 ) ) t = mix( vec3( 0.55, 0.54, 0.66 ), t, 0.35 ); // 髪：元の色を残す
  t = mix( t, t * 0.6 + 0.4, 0.22 * aStyle );
  return aSat( b * t, mix( 1.12, 1.0, skin ) );
}
/** まわりの明るさ（つやの映りこみ用。上が明るい部屋と、横長の窓） */
vec3 aRoom( vec3 r ) {
  float up = r.y * 0.5 + 0.5;
  vec3 c = mix( vec3( 0.16, 0.15, 0.17 ), vec3( 0.78, 0.84, 0.95 ), smoothstep( 0.25, 0.95, up ) );
  c += vec3( 1.0, 0.96, 0.9 ) * smoothstep( 0.10, 0.02, abs( r.y - 0.42 ) ) * smoothstep( 0.9, 0.2, abs( r.x + 0.25 ) );
  return c;
}
float aZ( vec2 uvp ) { float z = texture2D( aDepth, uvp ).r; return z <= 0.0 ? 1000.0 : z; }
`;

// 奥行きの1枚目：色は計算しない
const PRE = /* glsl */`
  if ( aPre > 0.5 ) {
    if ( diffuseColor.a < 0.5 ) discard;
    gl_FragColor = vec4( vViewPosition.z, aKind + 1.0, 0.0, 1.0 );
    return;
  }
`;

// 色を決めるところ。normal・directLight・shadow・diffuseColor・vViewPosition は MToon が用意したもの
const LOOK = /* glsl */`
  vec3 col;
  vec3 viewDir = normalize( vViewPosition );
  {
    vec3 B = diffuseColor.rgb;
    float skin = aIs( 2.0 ) ? 1.0 : aIs( 1.0 ) ? smoothstep( 0.1, 0.5, aWarm( B ) ) : 0.0; // 体の材質には、下着や靴下の色も入っている
    bool isFace = aIs( 2.0 ), isHair = aIs( 3.0 ), isEye = aIs( 4.0 );
    vec3 L = directLight.direction;
    vec3 P = - vViewPosition;
    vec3 N = normal;
    float drop = shadow;
    float z = vViewPosition.z;
    vec2 suv = gl_FragCoord.xy / aRes;
    vec2 aspect = vec2( aRes.y / aRes.x, 1.0 );
    float unit = projectionScale() / z;          // 1m が画面の縦のどれだけか

    // 髪：毛束ごとのばらばらな向きを、頭の丸みに寄せて大きな影にする
    if ( isHair ) {
      vec3 rel = P - aHeadC;
      float near = 1.0 - smoothstep( aHeadR * 1.2, aHeadR * 2.2, length( rel ) );
      N = normalize( mix( N, normalize( rel ), 0.55 * near ) );
    }
    // 顔：上下の光は弱めて、横からの光だけで大きな影の形を作る
    vec3 Ls = L;
    if ( isFace || isEye ) {
      Ls = normalize( L - aHeadU * dot( L, aHeadU ) * 0.82 );
      drop = 1.0;
    }
    float ndl = dot( N, Ls );
    float soft = mix( 0.025, 0.20, aStyle );
    if ( skin > 0.5 ) soft = mix( 0.035, 0.26, aStyle );
    float at = isFace ? -0.06 : isHair ? 0.05 : 0.08;
    float form = smoothstep( at - soft, at + soft, ndl );
    float cs = smoothstep( 0.5 - mix( 0.18, 0.45, aStyle ), 0.5 + mix( 0.18, 0.45, aStyle ), drop );
    float lit = min( form, cs );

    // 前髪の影：光の来る方へ少しずらしたところに、手前の髪があるか
    if ( isFace || isEye ) {
      vec2 dir = L.xy / max( 0.35, length( L.xy ) );
      dir.y = max( dir.y, 0.35 );
      float hit = 0.0;
      for ( int i = 0; i < 4; i ++ ) {
        float w = 0.0085 + 0.0035 * float( i ) * ( 0.25 + aStyle );
        vec4 s = texture2D( aDepth, suv + dir * w * unit * aspect );
        hit += ( abs( s.g - 4.0 ) < 0.5 && s.r > 0.0 && s.r < z - 0.002 && s.r > z - 0.16 ) ? 0.25 : 0.0;
      }
      lit = min( lit, 1.0 - hit * ( isEye ? 0.35 : 1.0 ) );
    }

    // --- 影の色 ---
    vec3 S = aShadeOf( B, skin );
    vec3 S2 = S * mix( vec3( 0.80, 0.78, 0.88 ), vec3( 0.84, 0.74, 0.78 ), skin ); // 光の反対側のいちばん濃い影
    float deep = smoothstep( -0.15, -0.75, ndl ) * mix( 0.55, 0.8, aStyle );
    if ( isFace ) deep *= 0.3;
    vec3 shadeC = mix( S, S2, deep );
    if ( isEye ) shadeC = B * vec3( 0.80, 0.76, 0.84 );
    vec3 litC = B * ( skin > 0.5 ? vec3( 0.955, 0.915, 0.89 ) : vec3( 0.93, 0.915, 0.90 ) );
    // 質感あり：明るい側の中にも、ゆるやかな明るさの変化をつける
    litC *= mix( vec3( 1.0 ), mix( skin > 0.5 ? vec3( 0.93, 0.83, 0.80 ) : vec3( 0.79, 0.79, 0.81 ), vec3( 1.04 ), smoothstep( 0.0, 0.95, ndl ) ), aStyle * ( isEye ? 0.0 : 1.0 ) );
    // 空の光（上）と地面の照り返し（下）
    float up = dot( N, normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ) ) * 0.5 + 0.5;
    shadeC *= mix( vec3( 1.03, 0.97, 0.94 ), vec3( 0.97, 1.0, 1.06 ), up ) * mix( 0.94, 1.06, up );
    col = mix( shadeC, litC, lit );
    // 影の境目：肌は赤く透ける、ほかは少し鮮やかに
    float band = 4.0 * lit * ( 1.0 - lit );
    vec3 edgeC = skin > 0.5 ? B * vec3( 0.95, 0.70, 0.64 ) : aSat( mix( S, B, 0.45 ), 1.35 );
    col = mix( col, edgeC, band * ( skin > 0.5 ? mix( 0.75, 0.5, aStyle ) : mix( 0.35, 0.18, aStyle ) ) * ( isEye ? 0.0 : 1.0 ) );

    // --- つや ---
    vec3 H = normalize( L + viewDir );
    float ndv = clamp( dot( N, viewDir ), 0.0, 1.0 );
    float ndh = clamp( dot( N, H ), 0.0, 1.0 );
    float litK = mix( 0.18, 1.0, lit );
    float fres = pow( 1.0 - ndv, 4.0 );
    if ( isHair ) {
      // 毛の流れ（頭の上から下へ）にそったつや。テクスチャの毛束の濃淡で、ぎざぎざにする
      float strand = aLum( B ) / max( 1e-3, aLum( litFactor ) );
      float jag = ( strand - 0.55 ) * 0.34;
      vec3 T = normalize( - aHeadU + N * dot( aHeadU, N ) );
      vec3 Hh = normalize( mix( L, aHeadU, 0.35 ) + viewDir * 1.15 );
      float d1 = dot( normalize( T + N * ( jag + 0.02 ) ), Hh );
      float k1 = pow( max( 0.0, 1.0 - d1 * d1 ), mix( 260.0, 90.0, aStyle ) );
      float d2 = dot( normalize( T + N * ( jag - 0.16 ) ), Hh );
      float k2 = pow( max( 0.0, 1.0 - d2 * d2 ), 34.0 );
      float face = smoothstep( 0.15, 0.75, ndv );
      float ring = mix( smoothstep( 0.35, 0.6, k1 ), k1, aStyle );
      vec3 glow = mix( B, vec3( 1.0 ), 0.45 );
      col += glow * ring * face * litK * mix( 0.30, 0.34, aStyle );
      col += aSat( B, 1.3 ) * k2 * face * litK * mix( 0.06, 0.16, aStyle );
    } else if ( aIs( 5.0 ) || aIs( 6.0 ) ) {
      bool metal = aIs( 6.0 );
      vec3 R = reflect( - viewDir, N );
      vec3 Rw = normalize( ( vec4( R, 0.0 ) * viewMatrix ).xyz );
      vec3 f0 = metal ? B : vec3( 0.05 );
      vec3 F = f0 + ( 1.0 - f0 ) * fres;
      float sp = pow( ndh, metal ? 60.0 : 45.0 );
      sp = mix( smoothstep( 0.25, 0.4, sp ), sp, aStyle );
      if ( metal ) col *= 0.55;
      col += aRoom( Rw ) * F * ( metal ? 1.0 : mix( 0.9, 1.6, aStyle ) );
      col += ( metal ? B * 1.4 : vec3( 0.28 ) ) * sp * litK;
    } else if ( ! isEye ) {
      float sp = pow( ndh, skin > 0.5 ? 26.0 : 14.0 );
      col += mix( B, vec3( 1.0 ), 0.5 ) * sp * lit * aStyle * ( skin > 0.5 ? 0.07 : 0.05 );
      col += aSat( B, 1.2 ) * fres * aStyle * ( skin > 0.5 ? 0.10 : 0.22 ); // 布の毛羽・肌のうぶ毛の明るさ
    }
    #ifdef USE_MATCAPTEXTURE
    {
      // モデルについているつやの画像（金属・エナメルなど）
      vec3 mx = normalize( vec3( viewDir.z, 0.0, - viewDir.x ) );
      vec3 my = cross( viewDir, mx );
      vec2 muv = 0.5 + 0.5 * vec2( dot( mx, normal ), - dot( my, normal ) );
      vec3 mc = texture2D( matcapTexture, ( matcapTextureUvTransform * vec3( muv, 1 ) ).xy ).rgb;
      col += matcapFactor * mc * mix( 0.45, 0.9, lit ) * ( skin > 0.5 || isHair ? 0.25 : 0.8 );
    }
    #endif

    // --- ふちの光：外へ少しずらしたところが、ずっと奥なら光らせる ---
    if ( ! isEye ) {
      vec2 nd = N.xy / max( 0.001, length( N.xy ) );
      float w = clamp( ( isFace ? 0.0035 : 0.0062 ) * unit, 1.4 / aRes.y, 0.009 );
      float far = 0.0;
      for ( int i = 1; i <= 4; i ++ ) {
        float zz = aZ( suv + nd * w * ( 0.55 + 0.15 * float( i ) ) * aspect );
        far += smoothstep( 0.03, 0.09, zz - z ) * 0.25;
      }
      float side = smoothstep( -0.25, 0.5, dot( N, normalize( vec3( L.xy, max( 0.0, L.z ) * 0.3 ) ) ) ); // 光の来る側
      float back = smoothstep( 0.1, -0.7, L.z );   // 逆光ほど強く
      float amt = far * ( mix( 0.10, 0.55, side ) + back * 0.75 * side ) * mix( 1.0, 0.75, aStyle );
      amt *= mix( 1.0, cs, 0.4 ) * smoothstep( 0.12, 0.5, length( N.xy ) );
      vec3 rimC = mix( aSat( B, 1.15 ), vec3( 1.0, 0.98, 0.95 ), mix( 0.35, 0.6, back ) );
      col += rimC * amt * ( isFace ? 0.6 : isHair || skin > 0.5 ? 0.7 : 1.0 );
    }
    if ( isEye ) col *= 1.04;
  }
  vec3 rim = vec3( 0.0 );
`;

// 輪郭線の色：黒でなく、その場所の色を濃くしたもの
const LINE = /* glsl */`
  #if defined( OUTLINE )
  {
    vec3 b = diffuseColor.rgb;
    float sk = aIs( 2.0 ) ? 1.0 : aIs( 1.0 ) ? aWarm( b ) : 0.0;
    vec3 c = aSat( b * b, 1.25 ) * mix( vec3( 0.20, 0.19, 0.25 ), vec3( 0.42, 0.20, 0.18 ), max( sk, 0.6 * aWarm( b ) ) );
    if ( aIs( 3.0 ) ) c = aSat( b, 1.3 ) * vec3( 0.24, 0.23, 0.29 );
    col = mix( vec3( 0.012, 0.010, 0.016 ), c, 0.85 );
  }
  #endif
`;

const once = (src, from, to, what) => {
  if (!src.includes(from)) throw new Error('アニメの描き方を組み込めませんでした：' + what);
  return src.replace(from, () => to);
};

/** MToon の材質の、色を決めるところを差しかえる */
export function patchFragment(src) {
  const a = src.indexOf('vec3 col = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;');
  const b = src.indexOf('// -- MToon: Emission');
  if (a < 0 || b < a) throw new Error('アニメの描き方を組み込めませんでした：色の計算');
  let s = src.slice(0, a) + LOOK + src.slice(b);
  const m = s.indexOf('#if defined( OUTLINE )\n    col = outlineColorFactor');
  if (m < 0) throw new Error('アニメの描き方を組み込めませんでした：輪郭線の色');
  const e = s.indexOf('#endif', m) + '#endif'.length;
  s = s.slice(0, m) + LINE + s.slice(e);
  s = once(s, '// == main procedure', PARS + '\nuniform float aProj;\nfloat projectionScale() { return aProj * 0.5; }\n// == main procedure', '宣言');
  s = once(s, '#include <alphatest_fragment>', '#include <alphatest_fragment>\n' + PRE, '奥行き');
  return s;
}
/** 輪郭線の太さ：寄っても太りすぎず、離れても消えない */
export function patchVertex(src) {
  const m = src.indexOf('#ifdef OUTLINE_WIDTH_SCREEN');
  if (m < 0) throw new Error('アニメの描き方を組み込めませんでした：輪郭線の太さ');
  const e = src.indexOf('#endif', m) + '#endif'.length;
  return src.slice(0, m) + `
    {
      float k = vViewPosition.z / projectionMatrix[ 1 ].y;
      float want = max( 1e-6, outlineWidthFactor );
      float got = clamp( 0.0011, 0.0010 * k, 0.0036 * k ) * aLineW;
      outlineOffset *= got / want;
    }` + src.slice(e);
}

/**
 * 1つの表示（figure3d.js の createFigureView）ごとに作る。
 * @param {THREE.WebGLRenderer} renderer
 */
export function createAnimeShade(renderer) {
  const depthRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  blank.needsUpdate = true;
  // すべての材質で同じものを使う（1か所を変えれば全部に効く）
  const U = {
    aDepth: { value: blank }, aRes: { value: new THREE.Vector2(1, 1) }, aPre: { value: 0 }, aStyle: { value: 0 }, aProj: { value: 1 },
    aHeadU: { value: new THREE.Vector3(0, 1, 0) }, aHeadF: { value: new THREE.Vector3(0, 0, 1) }, aHeadC: { value: new THREE.Vector3() }, aHeadR: { value: 0.12 },
  };

  /** 材質に組み込む。kind … KIND の番号、toon … モデルのトゥーンの影色（無ければ null）、line … 輪郭線の太さの倍率 */
  function patch(mat, kind, { toon = null, line = 1 } = {}) {
    const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey;
    const own = {
      aKind: { value: kind }, aLineW: { value: line },
      aToon: { value: toon ? new THREE.Vector3(toon.r, toon.g, toon.b) : new THREE.Vector3(-1, 0, 0) },
    };
    mat.onBeforeCompile = function (sh, r) {
      if (prev) prev.call(this, sh, r);
      Object.assign(sh.uniforms, U, own);
      sh.fragmentShader = patchFragment(sh.fragmentShader);
      sh.vertexShader = patchVertex(sh.vertexShader.replace('void main() {', 'uniform float aLineW;\nvoid main() {'));
    };
    mat.customProgramCacheKey = function () { return (key ? key.call(this) : '') + '|anime2'; };
    return mat;
  }

  /** 奥行きを先に描く（ふちの光と前髪の影で使う）。hide … 奥行きに入れないもの（床・輪郭線など）の一覧 */
  function renderDepth(scene, camera, hide, w, h) {
    const k = w * h <= 2.4e6 ? 2 : 1; // 小さい画面では2倍の細かさにして、ふちの光のぎざぎざを減らす
    if (depthRT.width !== w * k || depthRT.height !== h * k) depthRT.setSize(w * k, h * k);
    U.aRes.value.set(w, h);
    U.aProj.value = camera.projectionMatrix.elements[5];
    const seen = hide.map((o) => o.visible);
    hide.forEach((o) => { o.visible = false; });
    const bg = scene.background, auto = renderer.shadowMap.autoUpdate, tone = renderer.toneMapping;
    const cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha();
    scene.background = null;
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = THREE.NoToneMapping;
    U.aDepth.value = blank; // 描いている先を同時に読まない
    U.aPre.value = 1;
    renderer.setRenderTarget(depthRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    try { renderer.render(scene, camera); } finally {
      U.aPre.value = 0;
      U.aDepth.value = depthRT.texture;
      renderer.setRenderTarget(null);
      renderer.setClearColor(cc, ca);
      renderer.shadowMap.autoUpdate = auto;
      renderer.toneMapping = tone;
      scene.background = bg;
      hide.forEach((o, i) => { o.visible = seen[i]; });
    }
  }

  /** 頭の向き（世界の座標）を、カメラから見た座標にして渡す */
  function setHead(camera, center, up, fwd, radius) {
    camera.updateMatrixWorld();
    const v = camera.matrixWorldInverse;
    U.aHeadC.value.copy(center).applyMatrix4(v);
    U.aHeadU.value.copy(up).transformDirection(v);
    U.aHeadF.value.copy(fwd).transformDirection(v);
    U.aHeadR.value = radius;
  }

  // ---------- 仕上げ（にじむ光・色のめりはり） ----------
  const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 1.0, 1.0 ); }';
  const quadMat = (fragmentShader, uniforms) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
  class FinishPass extends Pass {
    constructor() {
      super();
      const opt = { type: THREE.HalfFloatType, depthBuffer: false };
      this.a = [0, 1, 2].map(() => new THREE.WebGLRenderTarget(4, 4, opt));
      this.b = [0, 1, 2].map(() => new THREE.WebGLRenderTarget(4, 4, opt));
      // 明るいところだけ取り出す。背景（紙の色）はにじませない
      this.pick = quadMat(`varying vec2 vUv; uniform sampler2D t, d; uniform float th;
        void main() { vec3 c = texture2D( t, vUv ).rgb; float m = step( 0.001, texture2D( d, vUv ).r );
          float l = max( c.r, max( c.g, c.b ) ); gl_FragColor = vec4( c * m * smoothstep( th, th + 0.35, l ), 1.0 ); }`,
      { t: { value: null }, d: { value: null }, th: { value: 0.8 } });
      this.blur = quadMat(`varying vec2 vUv; uniform sampler2D t; uniform vec2 s;
        void main() { vec4 c = texture2D( t, vUv ) * 0.227; 
          c += ( texture2D( t, vUv + s * 1.385 ) + texture2D( t, vUv - s * 1.385 ) ) * 0.316;
          c += ( texture2D( t, vUv + s * 3.231 ) + texture2D( t, vUv - s * 3.231 ) ) * 0.0703; gl_FragColor = c; }`,
      { t: { value: null }, s: { value: new THREE.Vector2() } });
      this.mix = quadMat(`varying vec2 vUv; uniform sampler2D t, d, b0, b1, b2; uniform float st;
        vec3 sat( vec3 c, float s ) { return max( vec3( 0.0 ), mix( vec3( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) ), c, s ) ); }
        void main() {
          vec4 src = texture2D( t, vUv ); vec3 c = src.rgb;
          float who = smoothstep( 0.0, 0.01, texture2D( d, vUv ).r );
          vec3 g = texture2D( b0, vUv ).rgb * 0.5 + texture2D( b1, vUv ).rgb * 0.3 + texture2D( b2, vUv ).rgb * 0.2;
          c += g * mix( 0.10, 0.16, st ) * mix( 0.5, 1.0, who );
          // 明るいところをなだらかに丸めて（白飛びを防ぐ）、暗いところを少し締める
          vec3 k = sat( c, mix( 1.10, 1.05, st ) );
          vec3 hi = 0.82 + ( 1.0 - exp( - ( k - 0.82 ) / 0.18 ) ) * 0.18;
          k = mix( k, hi, step( 0.82, k ) );
          k = mix( k, k * k * ( 3.0 - 2.0 * k ), mix( 0.10, 0.16, st ) );
          gl_FragColor = vec4( mix( c, k, who ), src.a );
        }`,
      { t: { value: null }, d: { value: null }, b0: { value: this.a[0].texture }, b1: { value: this.a[1].texture }, b2: { value: this.a[2].texture }, st: { value: 0 } });
      this.fsq = new FullScreenQuad(this.pick);
    }
    setSize(w, h) {
      [4, 8, 16].forEach((k, i) => { for (const r of [this.a[i], this.b[i]]) r.setSize(Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k))); });
    }
    quad(r, mat, to) { this.fsq.material = mat; r.setRenderTarget(to); this.fsq.render(r); }
    render(r, writeBuffer, readBuffer) {
      const auto = r.autoClear;
      r.autoClear = false;
      this.pick.uniforms.t.value = readBuffer.texture;
      this.pick.uniforms.d.value = depthRT.texture;
      this.quad(r, this.pick, this.a[0]);
      for (let i = 0; i < 3; i++) {
        const w = this.a[i].width, h = this.a[i].height;
        const from = i ? this.a[i - 1] : this.a[0];
        this.blur.uniforms.t.value = from.texture; this.blur.uniforms.s.value.set(1 / w, 0);
        this.quad(r, this.blur, this.b[i]);
        this.blur.uniforms.t.value = this.b[i].texture; this.blur.uniforms.s.value.set(0, 1 / h);
        this.quad(r, this.blur, this.a[i]);
      }
      const m = this.mix.uniforms;
      m.t.value = readBuffer.texture; m.d.value = depthRT.texture; m.st.value = U.aStyle.value;
      this.quad(r, this.mix, this.renderToScreen ? null : writeBuffer);
      r.autoClear = auto;
    }
  }

  return { patch, renderDepth, setHead, finish: new FinishPass(), setStyle(v) { U.aStyle.value = v; }, uniforms: U };
}
