// はじめから入っているテンプレート（絵コンテ・漫画）の絵。make-templates.cjs がブラウザの中で動かす。
// 1つのテンプレートは「枠」（書き出しに残す黒い線）と「ガイド」（目安。書き出す前に非表示）の2枚の透明な絵。
// 寸法は mm で書き、350dpi の画素に直す。
window.TEMPLATES = (() => {
  const PX = 350 / 25.4;
  const BLUE = '#5aa9e6', GREEN = '#4cbf95', RED = '#ee7a86', INK = '#222';
  const FONT = '"Noto Sans JP", sans-serif';

  /** mm で描く道具（線は画素にそろえて、にじませない） */
  function pen(ctx) {
    const r = (v) => Math.round(v * PX);
    const p = {
      line(x1, y1, x2, y2, c = INK, w = 0.3, dash = null) {
        const lw = Math.max(1, r(w));
        ctx.fillStyle = c;
        const horiz = y1 === y2;
        const [a, b] = horiz ? [r(x1), r(x2)] : [r(y1), r(y2)];
        const at = (horiz ? r(y1) : r(x1)) - (lw >> 1);
        const step = dash ? r(dash[0]) + r(dash[1]) : b - a;
        for (let s = a; s < b; s += step) {
          const len = Math.min(dash ? r(dash[0]) : b - a, b - s);
          if (horiz) ctx.fillRect(s, at, len, lw); else ctx.fillRect(at, s, lw, len);
        }
      },
      rect(x, y, w, h, c = INK, lw = 0.3, dash = null) {
        const e = lw / 2;
        p.line(x - e, y, x + w + e, y, c, lw, dash);
        p.line(x - e, y + h, x + w + e, y + h, c, lw, dash);
        p.line(x, y - e, x, y + h + e, c, lw, dash);
        p.line(x + w, y - e, x + w, y + h + e, c, lw, dash);
      },
      text(s, x, y, size = 3, c = INK, align = 'left') {
        ctx.fillStyle = c;
        ctx.textAlign = align;
        ctx.textBaseline = 'middle';
        ctx.font = `${r(size)}px ${FONT}`;
        ctx.fillText(s, r(x), r(y));
      },
      fill(x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(r(x), r(y), r(x + w) - r(x), r(y + h) - r(y)); },
      hole(x, y, w, h) { ctx.clearRect(r(x), r(y), r(x + w) - r(x), r(y + h) - r(y)); },
    };
    return p;
  }

  // B5 の漫画原稿：仕上がり 182×257、塗り足し 3、内枠 150×220（mm）
  const B5 = { w: 182, h: 257, bleed: 3, iw: 150, ih: 220 };
  /** 1ページ分の目安。x, y … 仕上がりの左上 */
  function pageGuide(p, x, y, side) {
    const { w, h, iw, ih } = B5;
    const [ix, iy] = [x + (w - iw) / 2, y + (h - ih) / 2];
    p.rect(x, y, w, h, RED, 0.35);
    p.rect(ix, iy, iw, ih, BLUE, 0.35, [4, 2]);
    p.text('赤：仕上がり線。外側は切り落とされるので、背景は紙の端まで描く', x + 3, y + 4, 2.8, RED);
    p.text('青：内枠。大事な絵とセリフはこの中に', ix + 2, iy + 3.5, 2.8, BLUE);
    if (side) p.text(side, ix + iw, iy + ih + 5, 4, GREEN, 'right');
  }

  const LIST = {
    // 絵コンテ：A4 縦、5カット。画面は 16:9
    ekonte: {
      w: 210, h: 297,
      frame(p) {
        const x0 = 8, y0 = 24, head = 6, row = 52;
        const cols = [['カット', 13], ['画面', 84], ['内容・カメラ', 47], ['セリフ・音', 38], ['秒', 12]];
        const wide = cols.reduce((a, c) => a + c[1], 0);
        p.text('作品名', x0, 15, 3.4); p.line(x0 + 12, 18, 110, 18);
        p.text('シーン', 116, 15, 3.4); p.line(128, 18, 160, 18);
        p.text('ページ', 166, 15, 3.4); p.line(178, 18, x0 + wide, 18);
        p.rect(x0, y0, wide, head + row * 5, INK, 0.5);
        p.line(x0, y0 + head, x0 + wide, y0 + head, INK, 0.5);
        for (let i = 1; i < 5; i++) p.line(x0, y0 + head + row * i, x0 + wide, y0 + head + row * i, INK, 0.3);
        let x = x0;
        cols.forEach(([name, w], i) => {
          if (i) p.line(x, y0, x, y0 + head + row * 5, INK, 0.3);
          p.text(name, x + w / 2, y0 + head / 2 + 0.2, 3.2, INK, 'center');
          x += w;
        });
        for (let i = 0; i < 5; i++) p.rect(x0 + 13 + 2, y0 + head + row * i + 3.5, 80, 45, INK, 0.5);
      },
      guide(p) {
        for (let i = 0; i < 5; i++) {
          const [x, y] = [23, 30 + 52 * i + 3.5];
          for (const k of [1, 2]) {
            p.line(x + (80 * k) / 3, y, x + (80 * k) / 3, y + 45, BLUE, 0.15, [2, 1.5]);
            p.line(x, y + 15 * k, x + 80, y + 15 * k, BLUE, 0.15, [2, 1.5]);
          }
          p.rect(x + 4, y + 2.25, 72, 40.5, GREEN, 0.15);
        }
        p.text('画面は 16:9。青：三分割線　緑：この外は切れることがある', 8, 293, 2.8, BLUE);
      },
    },
    // 漫画原稿：B5 の1ページ・見開き
    manga: {
      w: B5.w + 6, h: B5.h + 6,
      guide(p) { pageGuide(p, 3, 3, ''); },
    },
    spread: {
      w: B5.w * 2 + 6, h: B5.h + 6,
      guide(p) {
        pageGuide(p, 3, 3, '左ページ（後に読む）');
        pageGuide(p, 3 + B5.w, 3, '右ページ（先に読む）');
        p.text('ノド（とじる側）。顔やセリフを置かない', 3 + B5.w, 14, 2.8, GREEN, 'center');
      },
    },
    // コマ割り済み：コマの外は白く塗ってあり、はみ出した線が隠れる
    koma: {
      w: B5.w + 6, h: B5.h + 6,
      // 読む順（右から左、上から下）。内枠の左上からの位置
      panels: [[0, 0, 150, 62], [63, 68, 87, 68], [0, 68, 60, 68], [100, 142, 50, 78], [0, 142, 97, 78]],
      frame(p) {
        p.fill(0, 0, B5.w + 6, B5.h + 6, '#fff');
        for (const [x, y, w, h] of this.panels) {
          p.hole(19 + x, 21.5 + y, w, h);
          p.rect(19 + x, 21.5 + y, w, h, '#000', 0.6);
        }
      },
      guide(p) {
        p.rect(3, 3, B5.w, B5.h, RED, 0.35);
        p.text('赤：仕上がり線（外側は切り落とされる）', 6, 7, 2.8, RED);
        p.text('緑の数字：読む順（右から左、上から下）。コマの外は白で隠れる', 19, 246, 2.8, GREEN);
        this.panels.forEach(([x, y, w], i) => p.text(String(i + 1), 19 + x + w - 3, 21.5 + y + 6, 7, GREEN, 'right'));
      },
    },
    // ネーム：A4 横に、見開き4つ（8ページ）
    name: {
      w: 297, h: 210,
      each(f) {
        const [w, h] = [61, 86.1];
        for (let i = 0; i < 4; i++) {
          const x = i % 2 ? 14 : 161; // 右の見開きから
          f(x, i < 2 ? 14 : 112, w, h, i + 1);
        }
      },
      frame(p) {
        this.each((x, y, w, h, n) => {
          p.rect(x, y, w, h, INK, 0.4);
          p.rect(x + w, y, w, h, INK, 0.4);
          p.text(`見開き ${n}`, x + w * 2, y - 4, 3.4, INK, 'right');
        });
      },
      guide(p) {
        const [mx, my] = [(61 * 16) / 182, (86.1 * 18.5) / 257];
        this.each((x, y, w, h) => {
          for (const [k, s] of [[0, '左（後）'], [1, '右（先）']]) {
            p.rect(x + w * k + mx, y + my, w - mx * 2, h - my * 2, BLUE, 0.15, [2, 1.5]);
            p.text(s, x + w * (k + 1) - mx, y + h - 3, 2.6, BLUE, 'right');
          }
        });
        p.text('青：内枠。コマ割り・顔の向き・セリフだけを小さく描く（1ページ数分）', 14, 204, 2.8, BLUE);
      },
    },
  };

  /** → { w, h, frame, guide, thumb }（絵は PNG の data URL。無い絵は null） */
  function draw(id) {
    const t = LIST[id];
    const [w, h] = [Math.round(t.w * PX), Math.round(t.h * PX)];
    const make = (part) => {
      if (!t[part]) return null;
      const cv = Object.assign(document.createElement('canvas'), { width: w, height: h });
      t[part](pen(cv.getContext('2d')));
      return cv;
    };
    const [frame, guide] = [make('frame'), make('guide')];
    const k = 420 / Math.max(w, h);
    const small = Object.assign(document.createElement('canvas'), { width: Math.round(w * k), height: Math.round(h * k) });
    const c = small.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, small.width, small.height);
    c.imageSmoothingQuality = 'high';
    for (const part of [frame, guide]) if (part) c.drawImage(part, 0, 0, small.width, small.height);
    const url = (cv) => cv && cv.toDataURL('image/png');
    return { w, h, frame: url(frame), guide: url(guide), thumb: url(small) };
  }

  return { ids: Object.keys(LIST), draw };
})();
