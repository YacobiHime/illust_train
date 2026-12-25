'use strict';
// 作品フォルダの引っ越しの画面：場所を選ぶ → 調べた結果を確かめる → 写す → 記録の中の場所を書き換える。
// 写すのは relocate.rs、書き換えの計算は relocate.js。
// main.js より前に読み込むので、main.js のもの（$, S, G, T, esc, save, writeNow, toast, loadFailed, loadGallery, renderSettings）は
// 関数の中でだけ使う。操作のつなぎは bind() で、main.js の起動時に呼ぶ。

const RelocateView = (() => {
  // step … 'pick'（場所を選ぶ）/ 'look'（調べている）/ 'plan'（確かめる）/ 'copy'（写している）/ 'done'
  // plan … 調べた結果、now … [写した数, 全部の数, 写した大きさ, 全部の大きさ]、result … 写し終えた結果、error … うまくいかなかったわけ
  const V = { step: 'pick', plan: null, now: null, result: null, error: '' };
  const working = () => V.step === 'look' || V.step === 'copy';

  const paths = (list) => list.map((p) => `<div><span class="path">${esc(p)}</span></div>`).join('');
  /** 長い一覧は、はじめの8つだけ */
  const names = (list) => `<ul class="mv-list">${list.slice(0, 8).map((n) => `<li>${esc(n)}</li>`).join('')}${list.length > 8 ? `<li class="muted">ほか ${list.length - 8}個</li>` : ''}</ul>`;
  const error = () => (V.error ? `<p class="danger-text">${esc(V.error)}</p>` : '');

  function pickHtml() {
    return `
      <p>描いた絵とキャンバスを、Google ドライブの中などの新しいフォルダへ写して、これからはそちらを使います。種類・メモ・作品づくり・測った記録もそのまま引き継ぎます。</p>
      <ul class="mv-list">
        <li>元のフォルダは消しません。新しい場所で見られるのを確かめてから、自分で消してください</li>
        <li>スマホのスキャンが先に入っているフォルダを選んでもかまいません。もうあるファイルは上書きしません</li>
        <li>Google ドライブのアカウントがいくつかあるときは、<b>絵を残したいアカウントのドライブ</b>を選んでください（例：<code>G:\\マイドライブ\\お絵描き練習</code>。アカウントごとに G: や H: などに分かれています）</li>
      </ul>
      ${error()}
      <div class="mv-buttons"><button class="primary" data-action="mv-pick">新しい場所を選ぶ</button><button data-action="mv-close">やめる</button></div>`;
  }

  function planHtml() {
    const p = V.plan;
    const bad = p.conflicts.length;
    const what = p.files
      ? `<b>${p.files}個</b>（${esc(Relocate.sizeText(p.bytes))}）を写します。`
      : p.already ? '写すファイルはありません（もう全部あります）。使う場所だけを変えます。' : 'まだファイルがないので、使う場所だけを変えます。';
    return `
      <div class="mv-route">
        ${p.from.length ? `<span class="muted">今の場所</span><div>${paths(p.from.map((f) => f.dir))}${p.from.some((f) => f.template) ? '<p class="note">ひな形のあるフォルダからは、ひな形と <code>oekaki_</code> で始まるキャンバスだけを写します。</p>' : ''}</div>` : ''}
        <span class="muted">新しい場所</span><div>${paths([p.to])}</div>
      </div>
      ${bad ? `<p class="danger-text">同じ名前で中身の違うファイルが ${bad}個 あるので、引っ越せません。どちらかの名前を変えるか、別の場所を選んでください。</p>${names(p.conflicts)}<p class="note">前の引っ越しが途中で止まったあとに描き足した絵なら、<b>新しい場所のほう</b>の名前を変えると（例：うしろに <code>_前</code> を付ける）、元のほうを写せます。</p>`
    : `<p>${what}${p.files && p.already ? `ほかの ${p.already}個 は、もう同じものがあります。` : ''}</p>`}
      ${p.links.length ? `<p class="note">ほかの場所を指しているフォルダ（リンク）は写しません：</p>${names(p.links)}` : ''}
      ${bad ? '' : '<p class="note">SAI2 を開いているときは、絵を保存して閉じてから押してください。写している間は、パソコンの電源を切らないでください（止まっても、もう一度やれば続きから写せます）。</p>'}
      ${error()}
      <div class="mv-buttons">${bad ? '' : '<button class="primary" data-action="mv-run">引っ越す</button>'}<button data-action="mv-pick">場所を選び直す</button><button data-action="mv-close">やめる</button></div>`;
  }

  function copyHtml() {
    const [n, all, bytes, allBytes] = V.now || [0, V.plan.files, 0, V.plan.bytes];
    const pct = allBytes ? Math.round((bytes / allBytes) * 100) : 100;
    return `<p>写しています… ${n} / ${all}個（${esc(Relocate.sizeText(bytes))} / ${esc(Relocate.sizeText(allBytes))}）</p>
      <div class="progress"><div style="width:${pct}%"></div></div>
      <p class="note">1つずつ、中身が同じことを確かめながら写しています。終わるまで、この画面のままお待ちください。</p>`;
  }

  function doneHtml() {
    const r = V.result;
    const drive = /マイドライブ|my drive/i.test(r.to);
    const old = r.from.filter((f) => !f.template);
    return `<p><b>引っ越しました。</b>これからは、ここに保存します：</p>${paths([r.to])}
      <ul class="mv-list">
        <li>${r.copied}個 を写しました${r.already ? `（${r.already}個 はもうありました）` : ''}</li>
        ${drive ? '<li>エクスプローラーでこのフォルダを右クリックして、「オフライン アクセス」→「オフラインで使用可能」にしておくと、SAI2 で開くのが速くなり、ネットが無いときも描けます</li>' : ''}
        ${old.length ? '<li>元のフォルダはそのまま残してあります。作品の画面で絵が見られることと、Google ドライブなどに上がり終わったことを確かめてから、フォルダの名前のうしろに <code>_旧</code> を付けてください（まちがえて古いほうに描き足すのを防げます）。しばらく使って困らなければ、自分で消してください</li><li>SAI2 の「最近使ったファイル」には、古い場所の絵が残っています。続きは、このアプリの「続きを描く」か、新しいフォルダから開いてください。絵を書き出すときも、場所が新しいフォルダになっているか見てください</li>' : ''}
      </ul>
      ${r.redated.length ? `<p class="danger-text">更新日時を移せなかったので、次の絵は並ぶ日が変わります。名前に日付（例：<code>2026-12-11_箱.png</code>）を入れると直せます。</p>${names(r.redated)}` : ''}
      <div class="mv-buttons"><button class="primary" data-action="mv-gallery">作品の画面を見る</button>${old.length ? '<button data-action="mv-reveal">元のフォルダを開く</button>' : ''}<button data-action="mv-close">閉じる</button></div>`;
  }

  function render() {
    $('#move-body').innerHTML = V.step === 'pick' ? pickHtml()
      : V.step === 'look' ? '<p>中身を調べています…</p>'
        : V.step === 'plan' ? planHtml() : V.step === 'copy' ? copyHtml() : doneHtml();
  }

  function open() {
    if (!Backend.isTauri) { toast('アプリ版（Tauri）で使えます'); return; }
    if (loadFailed) { toast('記録を読めていないので、引っ越しできません。アプリを起動し直してください'); return; }
    if (T.running) { toast('タイマーを止めてから引っ越してください'); return; }
    Object.assign(V, { step: 'pick', plan: null, now: null, result: null, error: '' });
    render();
    $('#move-modal').hidden = false;
  }
  function close() {
    if (working()) return;
    $('#move-modal').hidden = true;
  }

  async function pick() {
    const back = V.step;
    const dir = await Backend.pickDir('新しい場所のフォルダ');
    if (!dir || V.step !== back || $('#move-modal').hidden) return;
    Object.assign(V, { step: 'look', error: '' });
    render();
    try {
      await writeNow(); // Rust 側は、最後に保存された設定から今のフォルダを読む
      V.plan = await Backend.planRelocate(dir);
      V.step = 'plan';
    } catch (e) {
      Object.assign(V, { step: 'pick', error: String(e) });
    }
    render();
  }

  async function run() {
    if (V.step !== 'plan') return; // 続けて押されても1回だけ
    Object.assign(V, { step: 'copy', now: null, error: '' });
    render();
    try {
      await writeNow();
      const r = await Backend.runRelocate(V.plan.to);
      await switchTo(r);
      Object.assign(V, { step: 'done', result: r });
    } catch (e) {
      Object.assign(V, { step: 'plan', error: String(e) });
    }
    render();
  }

  /** 記録の中の場所を書き換えて保存する。保存できなければ、元の記録に戻す */
  async function switchTo(move) {
    const before = S;
    S = Relocate.apply(S, move);
    try {
      await Backend.save(S);
    } catch (e) {
      S = before;
      save(true);
      throw `写し終えましたが、記録を保存できなかったので、場所は元のままです。もう一度押してください（${e}）`;
    }
    Check.moved(move);
    writePhoneNote().catch(() => {}); // スマホ用の進み具合は写さないので、新しい場所に書く
    Object.assign(G, { items: [], compare: [null, null], modalItem: null, armedDir: null });
    renderSettings();
    renderToday();
    await Promise.all([loadGallery(), PiecesView.refresh()]).catch(() => {});
  }

  function bind() {
    document.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-action^="mv-"]');
      if (!btn) return;
      switch (btn.dataset.action) {
        case 'mv-open': open(); break;
        case 'mv-pick': pick().catch((e) => toast(String(e))); break;
        case 'mv-run': run(); break;
        case 'mv-gallery': close(); showTab('gallery'); break;
        case 'mv-reveal': Backend.revealDir(V.result.from.find((f) => !f.template).dir).catch((e) => toast('開けませんでした：' + e)); break;
        case 'mv-close': close(); break;
        default: break;
      }
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && !$('#move-modal').hidden) close();
    });
    Backend.onRelocateProgress((now) => {
      if (V.step !== 'copy') return;
      V.now = now;
      render();
    }).catch(() => {});
  }

  return { bind, busy: working };
})();
