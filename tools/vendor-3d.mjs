// 3D 表示に使うライブラリ（three.js r171・@pixiv/three-vrm・three-gpu-pathtracer・three-mesh-bvh）を
// src/vendor/three にコピーする。
// バンドラを使わないので、`from 'three'` を相対パスに書き換える（CSP で import map を使えないため）。
//
// 使い方（作業用のフォルダで）:
//   npm install --ignore-scripts --legacy-peer-deps three@0.171.0 @pixiv/three-vrm@3.6.1 \
//     three-gpu-pathtracer@0.0.23 three-mesh-bvh@0.8.3
//   node <このリポジトリ>/tools/vendor-3d.mjs <その node_modules のパス>
//
// three.js は r171 に固定する（MMDLoader が入っている最後の版。PMX の読み込みに使う）。
// レイトレーシング（three-gpu-pathtracer）は r171 で使える最後の 0.0.23 に合わせる。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const nm = process.argv[2];
if (!nm) { console.error('node_modules のパスを指定してください'); process.exit(1); }
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'vendor', 'three');
fs.mkdirSync(out, { recursive: true });

const three = JSON.parse(fs.readFileSync(path.join(nm, 'three', 'package.json'), 'utf8'));
const vrm = JSON.parse(fs.readFileSync(path.join(nm, '@pixiv', 'three-vrm', 'package.json'), 'utf8'));
const pt = JSON.parse(fs.readFileSync(path.join(nm, 'three-gpu-pathtracer', 'package.json'), 'utf8'));
const bvh = JSON.parse(fs.readFileSync(path.join(nm, 'three-mesh-bvh', 'package.json'), 'utf8'));
if (three.version !== '0.171.0') { console.error(`three は 0.171.0 にしてください（今は ${three.version}）`); process.exit(1); }

// [元の場所, 置く名前]
const FILES = [
  ['three/build/three.core.min.js', 'three.core.min.js'],
  ['three/build/three.module.min.js', 'three.module.min.js'],
  ['three/examples/jsm/loaders/GLTFLoader.js', 'GLTFLoader.js'],
  ['three/examples/jsm/utils/BufferGeometryUtils.js', 'BufferGeometryUtils.js'],
  ['three/examples/jsm/loaders/MMDLoader.js', 'MMDLoader.js'],
  ['three/examples/jsm/shaders/MMDToonShader.js', 'MMDToonShader.js'],
  ['three/examples/jsm/loaders/TGALoader.js', 'TGALoader.js'],
  ['three/examples/jsm/libs/mmdparser.module.js', 'mmdparser.module.js'],
  ['three/examples/jsm/animation/MMDAnimationHelper.js', 'MMDAnimationHelper.js'],
  ['three/examples/jsm/animation/CCDIKSolver.js', 'CCDIKSolver.js'],
  ['three/examples/jsm/animation/MMDPhysics.js', 'MMDPhysics.js'],
  ['@pixiv/three-vrm/lib/three-vrm.module.min.js', 'three-vrm.module.min.js'],
  // カメラの操作
  ['three/examples/jsm/controls/OrbitControls.js', 'OrbitControls.js'],
  // 画づくり（環境光・環境遮蔽・輪郭線・仕上げ）
  ['three/examples/jsm/environments/RoomEnvironment.js', 'RoomEnvironment.js'],
  ['three/examples/jsm/effects/OutlineEffect.js', 'OutlineEffect.js'],
  ['three/examples/jsm/postprocessing/EffectComposer.js', 'EffectComposer.js'],
  ['three/examples/jsm/postprocessing/Pass.js', 'Pass.js'],
  ['three/examples/jsm/postprocessing/ShaderPass.js', 'ShaderPass.js'],
  ['three/examples/jsm/postprocessing/MaskPass.js', 'MaskPass.js'],
  ['three/examples/jsm/postprocessing/RenderPass.js', 'RenderPass.js'],
  ['three/examples/jsm/postprocessing/OutputPass.js', 'OutputPass.js'],
  ['three/examples/jsm/postprocessing/GTAOPass.js', 'GTAOPass.js'],
  ['three/examples/jsm/shaders/CopyShader.js', 'CopyShader.js'],
  ['three/examples/jsm/shaders/OutputShader.js', 'OutputShader.js'],
  ['three/examples/jsm/shaders/GTAOShader.js', 'GTAOShader.js'],
  ['three/examples/jsm/shaders/PoissonDenoiseShader.js', 'PoissonDenoiseShader.js'],
  ['three/examples/jsm/math/SimplexNoise.js', 'SimplexNoise.js'],
  // レイトレーシング（パストレーシング）
  ['three-gpu-pathtracer/build/index.module.js', 'three-gpu-pathtracer.module.js'],
  ['three-mesh-bvh/build/index.module.js', 'three-mesh-bvh.module.js'],
];

const fix = (src) => src
  .replace(/from\s*(['"])three\1/g, "from './three.module.min.js'")
  .replace(/from\s*(['"])three-mesh-bvh\1/g, "from './three-mesh-bvh.module.js'")
  .replace(/from\s*(['"])three\/examples\/jsm\/[\w]+\/([\w.]+)\1/g, "from './$2'")
  .replace(/from\s*(['"])\.\.\/(?:utils|shaders|loaders|libs|animation|math|postprocessing)\/([\w.]+)\1/g, "from './$2'")
  // ソースマップは同梱しないので、その指定を外す
  .replace(/\n\/\/# sourceMappingURL=.*$/m, '\n');

for (const [from, to] of FILES) {
  const src = fs.readFileSync(path.join(nm, from), 'utf8');
  fs.writeFileSync(path.join(out, to), fix(src));
}
fs.copyFileSync(path.join(nm, 'three', 'LICENSE'), path.join(out, 'LICENSE-three.txt'));
fs.copyFileSync(path.join(nm, '@pixiv', 'three-vrm', 'LICENSE'), path.join(out, 'LICENSE-three-vrm.txt'));
fs.copyFileSync(path.join(nm, 'three-gpu-pathtracer', 'LICENSE'), path.join(out, 'LICENSE-three-gpu-pathtracer.txt'));
fs.copyFileSync(path.join(nm, 'three-mesh-bvh', 'LICENSE'), path.join(out, 'LICENSE-three-mesh-bvh.txt'));
fs.writeFileSync(path.join(out, 'VERSIONS.txt'),
  `three ${three.version} (MIT)\n@pixiv/three-vrm ${vrm.version} (MIT)\nthree-gpu-pathtracer ${pt.version} (MIT)\nthree-mesh-bvh ${bvh.version} (MIT)\n作り直すときは tools/vendor-3d.mjs を使う\n`);
console.log('done', out);
