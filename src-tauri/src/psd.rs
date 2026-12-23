//! 白紙のキャンバス（PSD）を作る。SAI2 で開ける形にする：
//! レイヤーは2枚（下が白い「用紙」、上が透明な「線画（ここに描く）」）、解像度つき。
//! 開いたときに線画のレイヤーが選ばれているようにし（画像リソース 0x0400）、用紙は不透明度保護にする
//! （用紙に描いてしまっても、消しゴムで白が抜けて透明にならないように）。
//! 画素は PackBits（RLE）で縮めるので、A4・350dpi でも数MBで済む。

/// キャンバスの大きさの候補（設定の canvas_size）。幅・高さ（ピクセル）と dpi
pub fn size_of(name: &str) -> (u32, u32, u32) {
    match name {
        "a4p" => (2894, 4093, 350),   // A4 縦
        "sq" => (3000, 3000, 350),    // 正方形
        "fhd" => (1920, 1080, 144),   // 画面と同じくらい（軽い）
        "b5l" => (3583, 2508, 350),   // B5 横
        _ => (4093, 2894, 350),       // A4 横（既定）
    }
}

/// 1行ぶん（すべて同じ値）を PackBits で縮める
fn packbits_row(width: u32, value: u8) -> Vec<u8> {
    let mut out = Vec::new();
    let mut left = width;
    while left > 0 {
        let n = left.min(128);
        if n == 1 {
            out.extend_from_slice(&[0, value]); // 1バイトはそのまま
        } else {
            out.extend_from_slice(&[(257 - n) as u8, value]); // 同じ値が n 個
        }
        left -= n;
    }
    out
}

/// 1チャンネル（すべて同じ値）：行ごとのバイト数の表 と 縮めた画素
fn channel(width: u32, height: u32, value: u8) -> (Vec<u8>, Vec<u8>) {
    let row = packbits_row(width, value);
    let mut counts = Vec::with_capacity(height as usize * 2);
    let mut data = Vec::with_capacity(height as usize * row.len());
    for _ in 0..height {
        counts.extend_from_slice(&(row.len() as u16).to_be_bytes());
        data.extend_from_slice(&row);
    }
    (counts, data)
}

fn pascal_padded(name: &str, multiple: usize) -> Vec<u8> {
    let b = name.as_bytes();
    let mut v = vec![b.len() as u8];
    v.extend_from_slice(b);
    while v.len() % multiple != 0 {
        v.push(0);
    }
    v
}

/// レイヤーの追加情報（8BIM・キー・長さ・中身。中身は偶数バイトにそろえる）
fn layer_info(key: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut v = Vec::with_capacity(12 + data.len() + 1);
    v.extend_from_slice(b"8BIM");
    v.extend_from_slice(key);
    let padded = data.len() + data.len() % 2;
    v.extend_from_slice(&(padded as u32).to_be_bytes());
    v.extend_from_slice(data);
    v.resize(12 + padded, 0);
    v
}

/// レイヤーの名前（日本語）：文字数と UTF-16（ビッグエンディアン）
fn unicode_name(s: &str) -> Vec<u8> {
    let units: Vec<u16> = s.encode_utf16().collect();
    let mut v = (units.len() as u32).to_be_bytes().to_vec();
    for u in units {
        v.extend_from_slice(&u.to_be_bytes());
    }
    v
}

/// 描くためのレイヤーの名前（テンプレートから始めた作品に足す）
pub const DRAW_LAYER: &str = "ここに描く";

/// 書き出すレイヤー1枚（キャンバスと同じ大きさ）
struct Sheet {
    name: &'static str,
    /// 画面に出る名前
    shown: &'static str,
    /// 不透明度保護
    protect: bool,
    /// (チャンネルの番号, 圧縮の種類・行の長さの表・画素)。-1 は不透明度
    chans: Vec<(i16, Vec<u8>)>,
}

/// 1チャンネルを、レイヤーの画素の形にする（1 = RLE）
fn rle((counts, data): (Vec<u8>, Vec<u8>)) -> Vec<u8> {
    [&1u16.to_be_bytes()[..], &counts, &data].concat()
}

/// 全体が同じ色のレイヤー
fn flat_sheet(name: &'static str, shown: &'static str, (w, h): (u32, u32), alpha: u8, color: u8, protect: bool) -> Sheet {
    let chans = [(-1i16, alpha), (0, color), (1, color), (2, color)];
    Sheet { name, shown, protect, chans: chans.map(|(id, v)| (id, rle(channel(w, h, v)))).to_vec() }
}

/// 描くための透明なレイヤー
fn draw_sheet(size: (u32, u32)) -> Sheet {
    flat_sheet("draw", DRAW_LAYER, size, 0, 255, false)
}

/// 1行を PackBits で縮める（同じ値が3つ以上続くところをまとめる）
fn pack_row(src: &[u8], out: &mut Vec<u8>) {
    let run = |i: usize| src[i..].iter().take(128).take_while(|v| **v == src[i]).count();
    let mut i = 0;
    while i < src.len() {
        let n = run(i);
        if n >= 3 {
            out.extend_from_slice(&[(257 - n) as u8, src[i]]);
            i += n;
            continue;
        }
        let start = i;
        while i < src.len() && i - start < 128 && run(i) < 3 {
            i += 1;
        }
        out.push((i - start - 1) as u8);
        out.extend_from_slice(&src[start..i]);
    }
}

/// 絵の1チャンネル。px は step バイトおきに並んだ画素
fn plane(px: &[u8], w: usize, step: usize, at: usize) -> (Vec<u8>, Vec<u8>) {
    let (mut counts, mut data) = (Vec::new(), Vec::new());
    let mut row = Vec::with_capacity(w);
    for line in px.chunks_exact(w * step) {
        row.clear();
        row.extend(line.iter().skip(at).step_by(step));
        let before = data.len();
        pack_row(&row, &mut data);
        counts.extend_from_slice(&((data.len() - before) as u16).to_be_bytes());
    }
    (counts, data)
}

/// 統合した画像（3チャンネル）の形にする
fn merged_section(planes: [(Vec<u8>, Vec<u8>); 3]) -> Vec<u8> {
    let mut v = 1u16.to_be_bytes().to_vec(); // RLE
    planes.iter().for_each(|(counts, _)| v.extend_from_slice(counts));
    planes.iter().for_each(|(_, data)| v.extend_from_slice(data));
    v
}

/// レイヤーの記録（画素の前に並ぶ部分）
fn record(l: &Sheet, (width, height): (u32, u32)) -> Vec<u8> {
    let mut v = Vec::new();
    for n in [0, 0, height as i32, width as i32] {
        v.extend_from_slice(&n.to_be_bytes()); // 上・左・下・右
    }
    v.extend_from_slice(&(l.chans.len() as u16).to_be_bytes());
    for (id, data) in &l.chans {
        v.extend_from_slice(&id.to_be_bytes());
        v.extend_from_slice(&(data.len() as u32).to_be_bytes());
    }
    v.extend_from_slice(b"8BIMnorm");
    // 不透明度・クリッピング・フラグ（1 = 不透明度保護。表示はする）・予備
    v.extend_from_slice(&[255, 0, l.protect as u8, 0]);
    let name = pascal_padded(l.name, 4);
    let extra = [layer_info(b"luni", &unicode_name(l.shown)), layer_info(b"lspf", &(l.protect as u32).to_be_bytes())].concat();
    v.extend_from_slice(&((8 + name.len() + extra.len()) as u32).to_be_bytes());
    v.extend_from_slice(&0u32.to_be_bytes()); // レイヤーマスクなし
    v.extend_from_slice(&0u32.to_be_bytes()); // 合成範囲なし
    v.extend_from_slice(&name);
    v.extend_from_slice(&extra);
    v
}

/// 画像リソース1つ（名前は空）
fn resource(id: u16, data: &[u8]) -> Vec<u8> {
    let mut v = b"8BIM".to_vec();
    v.extend_from_slice(&id.to_be_bytes());
    v.extend_from_slice(&[0, 0]);
    v.extend_from_slice(&(data.len() as u32).to_be_bytes());
    v.extend_from_slice(data);
    v.resize(v.len() + data.len() % 2, 0);
    v
}

/// レイヤーと統合した画像の区画（sheets は下から順）
fn layer_section(sheets: &[Sheet], size: (u32, u32)) -> Vec<u8> {
    let mut info = (sheets.len() as i16).to_be_bytes().to_vec();
    sheets.iter().for_each(|l| info.extend_from_slice(&record(l, size)));
    sheets.iter().flat_map(|l| &l.chans).for_each(|(_, data)| info.extend_from_slice(data));
    info.resize(info.len().next_multiple_of(4), 0);
    let mut v = ((4 + info.len() + 4) as u32).to_be_bytes().to_vec();
    v.extend_from_slice(&(info.len() as u32).to_be_bytes());
    v.extend_from_slice(&info);
    v.extend_from_slice(&0u32.to_be_bytes()); // 全体のマスクなし
    v
}

/// PSD にまとめる。sheets は下から順、active … 選んでおくレイヤー（下から数えて何枚目か。0 から）
fn assemble((width, height): (u32, u32), dpi: u32, sheets: &[Sheet], active: u16, merged: &[u8]) -> Vec<u8> {
    let mut f = Vec::new();
    // ---- ヘッダー ----
    f.extend_from_slice(b"8BPS");
    f.extend_from_slice(&1u16.to_be_bytes()); // 版
    f.extend_from_slice(&[0; 6]);
    f.extend_from_slice(&3u16.to_be_bytes()); // チャンネル（RGB）
    f.extend_from_slice(&height.to_be_bytes());
    f.extend_from_slice(&width.to_be_bytes());
    f.extend_from_slice(&8u16.to_be_bytes()); // 8ビット
    f.extend_from_slice(&3u16.to_be_bytes()); // RGB
    // ---- カラーモード（なし） ----
    f.extend_from_slice(&0u32.to_be_bytes());
    // ---- 画像リソース：解像度（ResolutionInfo 0x03ED）と、選ばれているレイヤー（0x0400） ----
    let mut dots = (dpi.clamp(1, 10000) << 16).to_be_bytes().to_vec(); // 固定小数点 16.16
    dots.extend_from_slice(&1u16.to_be_bytes()); // ピクセル/インチ
    dots.extend_from_slice(&1u16.to_be_bytes()); // 単位：インチ
    let res = [resource(0x03ED, &dots.repeat(2)), resource(ACTIVE_LAYER, &active.to_be_bytes())].concat();
    f.extend_from_slice(&(res.len() as u32).to_be_bytes());
    f.extend_from_slice(&res);
    f.extend_from_slice(&layer_section(sheets, (width, height)));
    f.extend_from_slice(merged);
    f
}

/// 選ばれているレイヤーを書く画像リソース（下から数えて何枚目か）
const ACTIVE_LAYER: u16 = 0x0400;

/// 白紙のキャンバスの PSD（幅・高さはピクセル、1〜30000）
pub fn blank(width: u32, height: u32, dpi: u32) -> Vec<u8> {
    let size = (width.clamp(1, 30000), height.clamp(1, 30000));
    let sheets = [
        flat_sheet("paper", "用紙", size, 255, 255, true),
        flat_sheet("lines", "線画（ここに描く）", size, 0, 255, false),
    ];
    let white = channel(size.0, size.1, 255);
    assemble(size, dpi, &sheets, 1, &merged_section([white.clone(), white.clone(), white]))
}

/// 透明な絵（RGBA）
pub struct Rgba {
    pub w: u32,
    pub h: u32,
    pub px: Vec<u8>,
}

impl Rgba {
    /// アプリに入れてある PNG（8ビットの RGBA）を読む
    pub fn from_png(bytes: &[u8]) -> Result<Rgba, String> {
        let mut r = png::Decoder::new(bytes).read_info().map_err(|e| e.to_string())?;
        let mut px = vec![0; r.output_buffer_size()];
        let i = r.next_frame(&mut px).map_err(|e| e.to_string())?;
        if (i.color_type, i.bit_depth) != (png::ColorType::Rgba, png::BitDepth::Eight) {
            return Err("テンプレートの絵の形式が違います".into());
        }
        Ok(Rgba { w: i.width, h: i.height, px })
    }
}

/// 白い紙に、透明な絵を順に重ねた見た目
pub fn over_white(pictures: &[Rgba]) -> Option<Rgb> {
    let (w, h) = pictures.first().map(|p| (p.w, p.h))?;
    let mut px = vec![255u8; w as usize * h as usize * 3];
    for p in pictures {
        for (d, s) in px.chunks_exact_mut(3).zip(p.px.chunks_exact(4)) {
            let a = s[3] as u32;
            if a > 0 {
                for k in 0..3 {
                    d[k] = ((d[k] as u32 * (255 - a) + s[k] as u32 * a + 127) / 255) as u8;
                }
            }
        }
    }
    Some(Rgb { w, h, px })
}

/// はじめから入っているテンプレートの PSD。下から 用紙・ここに描く（選んでおく）・pictures の順。
/// pictures … (名前, 画面に出る名前, 絵) は、どれも同じ大きさ
pub fn template(names: &[(&'static str, &'static str)], pictures: &[Rgba], dpi: u32) -> Result<Vec<u8>, String> {
    let look = over_white(pictures).ok_or("テンプレートの絵がありません")?;
    let size = (look.w, look.h);
    if names.len() != pictures.len() || pictures.iter().any(|p| (p.w, p.h) != size) {
        return Err("テンプレートの絵の大きさがそろっていません".into());
    }
    let w = size.0 as usize;
    let mut sheets = vec![flat_sheet("paper", "用紙", size, 255, 255, true), draw_sheet(size)];
    for ((name, shown), p) in names.iter().zip(pictures) {
        let chans = [(-1i16, 3), (0, 0), (1, 1), (2, 2)].map(|(id, at)| (id, rle(plane(&p.px, w, 4, at)))).to_vec();
        sheets.push(Sheet { name, shown, protect: false, chans });
    }
    Ok(assemble(size, dpi, &sheets, 1, &merged_section([0, 1, 2].map(|k| plane(&look.px, w, 3, k)))))
}

// ---------------------------------------------------------------------------
// 読む：SAI2 などで保存した PSD を、作品の画面に出すための RGB の絵にする

/// 読んだ絵（RGB、1画素3バイト、左上から）
#[derive(Debug, Clone, PartialEq)]
pub struct Rgb {
    pub w: u32,
    pub h: u32,
    pub px: Vec<u8>,
}

impl Rgb {
    /// ほとんど白だけ（何も描いていない）か
    pub fn is_blank(&self) -> bool {
        self.px.iter().all(|&v| v >= 245)
    }
    /// 見た目が同じか（保存し直したときの、わずかな色の違いは同じとみなす）
    pub fn looks_like(&self, o: &Rgb) -> bool {
        self.w == o.w && self.h == o.h && self.px.iter().zip(&o.px).all(|(a, b)| a.abs_diff(*b) <= 32)
    }
    /// 全部同じ色か（統合画像が空のまま保存されている PSD を見分ける）
    fn is_uniform(&self) -> bool {
        self.px.chunks(3).all(|c| c == &self.px[0..3])
    }
    /// 長い辺が max 以下になるよう縮める（画素の平均）
    pub fn shrink(&self, max: u32) -> Rgb {
        let long = self.w.max(self.h);
        if long <= max || max == 0 {
            return self.clone();
        }
        let k = long.div_ceil(max) as usize;
        let (w, h) = (self.w as usize, self.h as usize);
        let (nw, nh) = (w.div_ceil(k), h.div_ceil(k));
        let mut px = vec![0u8; nw * nh * 3];
        for ny in 0..nh {
            for nx in 0..nw {
                let mut sum = [0u32; 3];
                let mut n = 0u32;
                for y in ny * k..((ny + 1) * k).min(h) {
                    for x in nx * k..((nx + 1) * k).min(w) {
                        let i = (y * w + x) * 3;
                        sum[0] += self.px[i] as u32;
                        sum[1] += self.px[i + 1] as u32;
                        sum[2] += self.px[i + 2] as u32;
                        n += 1;
                    }
                }
                let o = (ny * nw + nx) * 3;
                for c in 0..3 {
                    px[o + c] = (sum[c] / n.max(1)) as u8;
                }
            }
        }
        Rgb { w: nw as u32, h: nh as u32, px }
    }
}

struct Rd<'a> {
    b: &'a [u8],
    i: usize,
}
impl<'a> Rd<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], String> {
        if self.i + n > self.b.len() {
            return Err("PSD が途中で切れています（保存中かもしれません）".into());
        }
        let s = &self.b[self.i..self.i + n];
        self.i += n;
        Ok(s)
    }
    fn u8(&mut self) -> Result<u8, String> {
        Ok(self.take(1)?[0])
    }
    fn u16(&mut self) -> Result<u16, String> {
        let s = self.take(2)?;
        Ok(u16::from_be_bytes([s[0], s[1]]))
    }
    fn u32(&mut self) -> Result<u32, String> {
        let s = self.take(4)?;
        Ok(u32::from_be_bytes([s[0], s[1], s[2], s[3]]))
    }
    fn i32(&mut self) -> Result<i32, String> {
        Ok(self.u32()? as i32)
    }
}

/// PackBits の1行を、w バイトに戻す
fn unpack_row(src: &[u8], w: usize, out: &mut Vec<u8>) {
    let start = out.len();
    let mut i = 0;
    while i < src.len() && out.len() - start < w {
        let h = src[i] as i8;
        i += 1;
        if h >= 0 {
            let n = (h as usize + 1).min(src.len().saturating_sub(i));
            out.extend_from_slice(&src[i..i + n]);
            i += n;
        } else if h != -128 && i < src.len() {
            out.extend(std::iter::repeat_n(src[i], (1 - h as isize) as usize));
            i += 1;
        }
    }
    out.resize(start + w, 0);
}

/// チャンネルの画素（w×h）。data は圧縮の種類から。zip（2・3）は読めないので None
fn read_channel(data: &[u8], w: usize, h: usize) -> Option<Vec<u8>> {
    if data.len() < 2 {
        return None;
    }
    let comp = u16::from_be_bytes([data[0], data[1]]);
    let body = &data[2..];
    match comp {
        0 => {
            let mut v = body.get(..w * h)?.to_vec();
            v.resize(w * h, 0);
            Some(v)
        }
        1 => {
            let table = body.get(..h * 2)?;
            let mut p = h * 2;
            let mut out = Vec::with_capacity(w * h);
            for r in 0..h {
                let n = u16::from_be_bytes([table[r * 2], table[r * 2 + 1]]) as usize;
                let row = body.get(p..p + n)?;
                unpack_row(row, w, &mut out);
                p += n;
            }
            Some(out)
        }
        _ => None,
    }
}

struct Layer {
    top: i32,
    left: i32,
    bottom: i32,
    right: i32,
    chans: Vec<(i16, usize)>,
    opacity: u8,
    hidden: bool,
}

/// レイヤーを下から順に重ねる（白い紙の上に、通常の合成で）。レイヤーが無い・読めないときは None
fn composite_layers(sec: &[u8], w: usize, h: usize, gray: bool) -> Result<Option<Rgb>, String> {
    let mut r = Rd { b: sec, i: 0 };
    let li_len = r.u32()? as usize;
    if li_len == 0 {
        return Ok(None);
    }
    let count = (r.u16()? as i16).unsigned_abs() as usize;
    let mut layers = Vec::with_capacity(count);
    for _ in 0..count {
        let (top, left, bottom, right) = (r.i32()?, r.i32()?, r.i32()?, r.i32()?);
        let nch = r.u16()? as usize;
        let mut chans = Vec::with_capacity(nch);
        for _ in 0..nch {
            let id = r.u16()? as i16;
            let len = r.u32()? as usize;
            chans.push((id, len));
        }
        r.take(8)?; // 8BIM と合成の種類（どれも通常として重ねる）
        let opacity = r.u8()?;
        r.u8()?; // クリッピング
        let flags = r.u8()?;
        r.u8()?;
        let extra = r.u32()? as usize;
        r.take(extra)?;
        layers.push(Layer { top, left, bottom, right, chans, opacity, hidden: flags & 2 != 0 });
    }
    let mut px = vec![255u8; w * h * 3];
    let mut drew = false;
    for l in &layers {
        let (lw, lh) = ((l.right - l.left).max(0) as usize, (l.bottom - l.top).max(0) as usize);
        let mut data: Vec<(i16, Option<Vec<u8>>)> = Vec::new();
        for &(id, len) in &l.chans {
            let bytes = r.take(len)?;
            let use_it = !l.hidden && lw > 0 && lh > 0 && (-1..=2).contains(&id);
            data.push((id, if use_it { read_channel(bytes, lw, lh) } else { None }));
        }
        if l.hidden || lw == 0 || lh == 0 || l.opacity == 0 {
            continue;
        }
        let get = |id: i16| data.iter().find(|(i, _)| *i == id).and_then(|(_, v)| v.as_ref());
        let (Some(c0), alpha) = (get(0), get(-1)) else { continue };
        let (c1, c2) = if gray { (c0, c0) } else { match (get(1), get(2)) { (Some(a), Some(b)) => (a, b), _ => continue } };
        drew = true;
        let op = l.opacity as u32;
        for y in 0..lh {
            let cy = l.top as i64 + y as i64;
            if cy < 0 || cy >= h as i64 {
                continue;
            }
            for x in 0..lw {
                let cx = l.left as i64 + x as i64;
                if cx < 0 || cx >= w as i64 {
                    continue;
                }
                let s = y * lw + x;
                let a = alpha.map(|v| v[s] as u32).unwrap_or(255) * op / 255;
                if a == 0 {
                    continue;
                }
                let d = (cy as usize * w + cx as usize) * 3;
                for (k, ch) in [c0, c1, c2].iter().enumerate() {
                    px[d + k] = ((px[d + k] as u32 * (255 - a) + ch[s] as u32 * a + 127) / 255) as u8;
                }
            }
        }
    }
    Ok(if drew { Some(Rgb { w: w as u32, h: h as u32, px }) } else { None })
}

/// 統合した画像（ファイルの最後）
fn merged(data: &[u8], w: usize, h: usize, channels: usize, gray: bool) -> Result<Rgb, String> {
    let mut r = Rd { b: data, i: 0 };
    let comp = r.u16()?;
    let planes: Vec<Vec<u8>> = match comp {
        0 => (0..channels.min(3)).map(|_| r.take(w * h).map(|s| s.to_vec())).collect::<Result<_, _>>()?,
        1 => {
            let table = r.take(channels * h * 2)?;
            let mut out = Vec::new();
            for c in 0..channels.min(3) {
                let mut plane = Vec::with_capacity(w * h);
                for row in 0..h {
                    let k = c * h + row;
                    let n = u16::from_be_bytes([table[k * 2], table[k * 2 + 1]]) as usize;
                    unpack_row(r.take(n)?, w, &mut plane);
                }
                out.push(plane);
            }
            out
        }
        _ => return Err("この圧縮の PSD は読めません".into()),
    };
    let pick = |c: usize| if gray || planes.len() < 3 { &planes[0] } else { &planes[c] };
    let mut px = Vec::with_capacity(w * h * 3);
    for i in 0..w * h {
        px.extend_from_slice(&[pick(0)[i], pick(1)[i], pick(2)[i]]);
    }
    Ok(Rgb { w: w as u32, h: h as u32, px })
}

/// PSD を読んで RGB の絵にする。統合画像があればそれを、空（一色）ならレイヤーを重ねて作る
pub fn decode(bytes: &[u8]) -> Result<Rgb, String> {
    let mut r = Rd { b: bytes, i: 0 };
    if r.take(4)? != b"8BPS" {
        return Err("PSD ではありません".into());
    }
    if r.u16()? != 1 {
        return Err("大きな PSD（PSB）は読めません".into());
    }
    r.take(6)?;
    let channels = r.u16()? as usize;
    let h = r.u32()? as usize;
    let w = r.u32()? as usize;
    let depth = r.u16()?;
    let mode = r.u16()?;
    if depth != 8 || !(mode == 3 || mode == 1) || w == 0 || h == 0 || w > 30000 || h > 30000 {
        return Err("8ビットの RGB・グレーの PSD だけ読めます".into());
    }
    let gray = mode == 1;
    let n = r.u32()? as usize;
    r.take(n)?;
    let n = r.u32()? as usize;
    r.take(n)?;
    let lm_len = r.u32()? as usize;
    let lm = r.take(lm_len)?;
    let rest = &bytes[r.i..];
    let flat = merged(rest, w, h, channels, gray);
    if let Ok(img) = &flat {
        if !img.is_uniform() {
            return flat;
        }
    }
    if lm_len > 0 {
        if let Ok(Some(img)) = composite_layers(lm, w, h, gray) {
            return Ok(img);
        }
    }
    flat
}

/// PSD のレイヤーの、足す場所を決めるのに使うところ
#[derive(Debug, Default, PartialEq)]
struct Slot {
    name: String,
    /// フォルダの始まり・終わりの印
    folder: bool,
    /// 下のレイヤーでクリッピングしている
    clipped: bool,
}

/// 「ここに描く」を入れる場所（下から数えて何枚目にするか）。
/// 紙・ラフなどの上で、いちばん下のフォルダや、ガイド・枠・文字よりは下。
/// フォルダより上にしないのは、開いたときに選ぶレイヤーの数え方が、フォルダの印を数えるかどうかで変わってしまうため
fn draw_place(layers: &[Slot]) -> usize {
    const ABOVE: &[&str] = &["ガイド", "guide", "枠", "コマ", "文字", "セリフ", "フキダシ", "吹き出し"];
    let over = |l: &Slot| l.folder || ABOVE.iter().any(|k| l.name.to_lowercase().contains(k));
    let mut at = match layers.first() {
        Some(l) if !l.folder => 1 + layers[1..].iter().take_while(|l| !over(l)).count(),
        _ => layers.len(),
    };
    // クリッピングの組の間には入れない
    while at > 0 && layers.get(at).is_some_and(|l| l.clipped) {
        at -= 1;
    }
    if at == 0 { layers.len() } else { at }
}

/// レイヤーの追加情報から、名前とフォルダの印を読む
fn slot_of(extra: &[u8], clipped: bool) -> Result<Slot, String> {
    let mut r = Rd { b: extra, i: 0 };
    for _ in 0..2 {
        let n = r.u32()? as usize; // マスク・合成範囲
        r.take(n)?;
    }
    let n = r.u8()? as usize;
    let mut s = Slot { name: String::from_utf8_lossy(r.take(n)?).into_owned(), folder: false, clipped };
    r.take((n + 1).next_multiple_of(4) - (n + 1))?;
    while r.i + 12 <= extra.len() {
        if !matches!(r.take(4)?, b"8BIM" | b"8B64") {
            break;
        }
        let key = r.take(4)?;
        let n = r.u32()? as usize;
        let data = r.take(n)?;
        r.i += n % 2;
        match key {
            b"luni" if n >= 4 => {
                let units: Vec<u16> = data[4..].chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
                s.name = String::from_utf16_lossy(&units).trim_end_matches('\0').into();
            }
            b"lsct" | b"lsdk" if n >= 4 => s.folder = data[..4] != [0; 4],
            _ => {}
        }
    }
    Ok(s)
}

/// 画像リソースの、選ばれているレイヤーを書きかえる
fn resources_with_active(res: &[u8], active: u16) -> Result<Vec<u8>, String> {
    let mut r = Rd { b: res, i: 0 };
    let mut out = Vec::with_capacity(res.len() + 16);
    while r.i + 12 <= res.len() {
        let from = r.i;
        r.take(4)?;
        let id = r.u16()?;
        let n = r.u8()? as usize;
        r.take(n + (n + 1) % 2)?;
        let n = r.u32()? as usize;
        r.take(n)?;
        r.i = (r.i + n % 2).min(res.len());
        // 選択（0x0400・0x042D）と、レイヤーの枚数ぶん並ぶ組の情報（0x0402・0x0430）は、枚数が変わるので外す
        if ![ACTIVE_LAYER, 0x042D, 0x0402, 0x0430].contains(&id) {
            out.extend_from_slice(&res[from..r.i]);
        }
    }
    out.extend_from_slice(&resource(ACTIVE_LAYER, &active.to_be_bytes()));
    Ok(out)
}

/// PSD に透明なレイヤー「ここに描く」を足し、開いたときに選ばれているようにする。
/// ほかのレイヤー・見た目は変えない。もう同じ名前のレイヤーがあれば、それを選ぶだけ。
/// 8ビットの RGB でない・読めない PSD は Err（呼ぶ側は、足さずにそのまま使う）
pub fn with_draw_layer(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut r = Rd { b: bytes, i: 0 };
    if r.take(4)? != b"8BPS" || r.u16()? != 1 {
        return Err("PSD ではありません".into());
    }
    r.take(6)?;
    let channels = r.u16()? as usize;
    let (h, w) = (r.u32()?, r.u32()?);
    if (r.u16()?, r.u16()?) != (8, 3) || w == 0 || h == 0 || w > 30000 || h > 30000 {
        return Err("8ビットの RGB の PSD にだけ足せます".into());
    }
    let n = r.u32()? as usize;
    r.take(n)?;
    let head = &bytes[..r.i];
    let n = r.u32()? as usize;
    let res = r.take(n)?;
    let n = r.u32()? as usize;
    let section = r.take(n)?;
    let rest = &bytes[r.i..];
    let finish = |active: usize, section: &[u8]| -> Result<Vec<u8>, String> {
        let res = resources_with_active(res, active as u16)?;
        Ok([head, &(res.len() as u32).to_be_bytes(), &res, section, rest].concat())
    };

    let mut r = Rd { b: section, i: 0 };
    let info_len = if section.len() >= 4 { r.u32()? as usize } else { 0 };
    if info_len == 0 {
        // レイヤーの無い PSD：絵を「用紙」にして、その上に足す
        let img = merged(rest, w as usize, h as usize, channels, false)?;
        let mut paper = flat_sheet("paper", "用紙", (w, h), 255, 255, false);
        for k in 0..3 {
            paper.chans[k + 1].1 = rle(plane(&img.px, w as usize, 3, k));
        }
        return finish(1, &layer_section(&[paper, draw_sheet((w, h))], (w, h)));
    }
    let info = r.take(info_len)?;
    let after = &section[r.i..]; // 全体のマスクなど
    let mut r = Rd { b: info, i: 0 };
    let signed = r.u16()? as i16; // 負なら、統合した画像の最初の追加チャンネルが透明度
    let mut slots = Vec::new();
    // レイヤーごとの、記録の始まりと、画素のバイト数
    let (mut starts, mut sizes) = (Vec::new(), Vec::new());
    for _ in 0..signed.unsigned_abs() {
        starts.push(r.i);
        r.take(16)?;
        let mut size = 0usize;
        for _ in 0..r.u16()? {
            r.take(2)?;
            size += r.u32()? as usize;
        }
        sizes.push(size);
        r.take(9)?; // 8BIM・合成の種類・不透明度
        let clipped = r.u8()? != 0;
        r.take(2)?;
        let n = r.u32()? as usize;
        slots.push(slot_of(r.take(n)?, clipped)?);
    }
    starts.push(r.i);
    let records_end = r.i;
    let pixels = r.take(sizes.iter().sum())?;
    if let Some(i) = slots.iter().position(|s| !s.folder && s.name.contains(DRAW_LAYER)) {
        return finish(i, &[&(section.len() as u32).to_be_bytes(), section].concat());
    }
    if slots.len() >= i16::MAX as usize {
        return Err("レイヤーが多すぎます".into());
    }

    let at = draw_place(&slots);
    let sheet = draw_sheet((w, h));
    let cut: usize = sizes[..at].iter().sum();
    let mut out = (signed + if signed < 0 { -1 } else { 1 }).to_be_bytes().to_vec();
    out.extend_from_slice(&info[2..starts[at]]);
    out.extend_from_slice(&record(&sheet, (w, h)));
    out.extend_from_slice(&info[starts[at]..records_end]);
    out.extend_from_slice(&pixels[..cut]);
    sheet.chans.iter().for_each(|(_, data)| out.extend_from_slice(data));
    out.extend_from_slice(&pixels[cut..]);
    out.resize(out.len().next_multiple_of(4), 0);
    let len = u32::try_from(4 + out.len() + after.len()).map_err(|_| "PSD が大きすぎます")?;
    finish(at, &[&len.to_be_bytes()[..], &(out.len() as u32).to_be_bytes(), &out, after].concat())
}

/// RGB の絵を PNG にする
pub fn to_png(img: &Rgb) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, img.w, img.h);
        enc.set_color(png::ColorType::Rgb);
        enc.set_depth(png::BitDepth::Eight);
        let mut wr = enc.write_header().map_err(|e| e.to_string())?;
        wr.write_image_data(&img.px).map_err(|e| e.to_string())?;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// テスト用：レイヤー1枚（生の画素・圧縮なし）と、白い統合画像の PSD
    fn psd_with_layer(w: u32, h: u32, rect: (i32, i32, i32, i32), rgb: [u8; 3], alpha: u8, opacity: u8, flags: u8) -> Vec<u8> {
        let mut f = Vec::new();
        f.extend_from_slice(b"8BPS");
        f.extend_from_slice(&1u16.to_be_bytes());
        f.extend_from_slice(&[0; 6]);
        f.extend_from_slice(&3u16.to_be_bytes());
        f.extend_from_slice(&h.to_be_bytes());
        f.extend_from_slice(&w.to_be_bytes());
        f.extend_from_slice(&8u16.to_be_bytes());
        f.extend_from_slice(&3u16.to_be_bytes());
        f.extend_from_slice(&0u32.to_be_bytes());
        f.extend_from_slice(&0u32.to_be_bytes());
        let (t, l, b, r) = rect;
        let n = ((b - t) * (r - l)) as usize;
        let mut info = Vec::new();
        info.extend_from_slice(&1i16.to_be_bytes());
        for v in [t, l, b, r] {
            info.extend_from_slice(&v.to_be_bytes());
        }
        info.extend_from_slice(&4u16.to_be_bytes());
        for id in [-1i16, 0, 1, 2] {
            info.extend_from_slice(&id.to_be_bytes());
            info.extend_from_slice(&((2 + n) as u32).to_be_bytes());
        }
        info.extend_from_slice(b"8BIMnorm");
        info.extend_from_slice(&[opacity, 0, flags, 0]);
        info.extend_from_slice(&12u32.to_be_bytes());
        info.extend_from_slice(&0u32.to_be_bytes());
        info.extend_from_slice(&0u32.to_be_bytes());
        info.extend_from_slice(&[1, b'a', 0, 0]);
        for v in [alpha, rgb[0], rgb[1], rgb[2]] {
            info.extend_from_slice(&0u16.to_be_bytes());
            info.extend(std::iter::repeat_n(v, n));
        }
        while info.len() % 2 != 0 {
            info.push(0);
        }
        f.extend_from_slice(&((4 + info.len() + 4) as u32).to_be_bytes());
        f.extend_from_slice(&(info.len() as u32).to_be_bytes());
        f.extend_from_slice(&info);
        f.extend_from_slice(&0u32.to_be_bytes());
        f.extend_from_slice(&0u16.to_be_bytes());
        f.extend(std::iter::repeat_n(255u8, (w * h * 3) as usize));
        f
    }

    #[test]
    fn blank_reads_back_as_blank() {
        let img = decode(&blank(130, 7, 350)).unwrap();
        assert_eq!((img.w, img.h), (130, 7));
        assert!(img.is_blank());
    }

    #[test]
    fn white_merged_image_falls_back_to_layers() {
        // 4×3 の絵の、(1,1) から 2×1 に黒（不透明度 100%）
        let img = decode(&psd_with_layer(4, 3, (1, 1, 2, 3), [0, 0, 0], 255, 255, 0)).unwrap();
        assert!(!img.is_blank());
        let at = |x: usize, y: usize| img.px[(y * 4 + x) * 3];
        assert_eq!((at(1, 1), at(2, 1), at(0, 1), at(3, 1), at(1, 0)), (0, 0, 255, 255, 255));
        // 不透明度 50% なら灰色
        let img = decode(&psd_with_layer(4, 3, (0, 0, 3, 4), [0, 0, 0], 255, 128, 0)).unwrap();
        assert!((126..=128).contains(&img.px[0]));
        // 隠したレイヤーは重ねない
        assert!(decode(&psd_with_layer(4, 3, (0, 0, 3, 4), [0, 0, 0], 255, 255, 2)).unwrap().is_blank());
        // はみ出したレイヤーも落ちない
        assert!(!decode(&psd_with_layer(4, 3, (-2, -2, 2, 2), [10, 20, 30], 255, 255, 0)).unwrap().is_blank());
    }

    #[test]
    fn shrink_and_encode_png() {
        let img = Rgb { w: 10, h: 4, px: (0..120).map(|i| (i * 2) as u8).collect() };
        let s = img.shrink(5);
        assert_eq!((s.w, s.h), (5, 2));
        let png = to_png(&s).unwrap();
        assert_eq!(&png[1..4], b"PNG");
        // 切れた PSD・違うファイルは、落ちずに Err
        let b = blank(50, 50, 72);
        assert!(decode(&b[..b.len() / 2]).is_err() || decode(&b[..b.len() / 2]).unwrap().w == 50);
        assert!(decode(b"hello").is_err());
    }

    fn u16at(b: &[u8], i: usize) -> usize {
        u16::from_be_bytes([b[i], b[i + 1]]) as usize
    }
    fn u32at(b: &[u8], i: usize) -> usize {
        u32::from_be_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]) as usize
    }

    /// PackBits を戻す
    fn unpack(mut src: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        while !src.is_empty() {
            let h = src[0] as i8;
            if h >= 0 {
                let n = h as usize + 1;
                out.extend_from_slice(&src[1..1 + n]);
                src = &src[1 + n..];
            } else if h != -128 {
                out.extend(std::iter::repeat_n(src[1], (1 - h as isize) as usize));
                src = &src[2..];
            } else {
                src = &src[1..];
            }
        }
        out
    }

    #[test]
    fn 行の縮め方() {
        for w in [1u32, 2, 127, 128, 129, 300, 4093] {
            let r = packbits_row(w, 255);
            assert_eq!(unpack(&r), vec![255u8; w as usize], "幅 {w}");
        }
    }

    /// 書いた PSD を読み戻して、区切りの長さがすべて合っているか確かめる
    #[test]
    fn 区切りの長さが合っている() {
        let (w, h) = (130u32, 7u32);
        let b = blank(w, h, 350);
        assert_eq!(&b[0..4], b"8BPS");
        assert_eq!(u16at(&b, 4), 1);
        assert_eq!(u16at(&b, 12), 3);
        assert_eq!(u32at(&b, 14), h as usize);
        assert_eq!(u32at(&b, 18), w as usize);
        let mut i = 26;
        i += 4 + u32at(&b, i); // カラーモード
        let res_len = u32at(&b, i);
        assert_eq!(&b[i + 4..i + 8], b"8BIM");
        assert_eq!(u32at(&b, i + 4 + 12), 350 << 16);
        // 2つ目のリソース：選ばれているレイヤー（0x0400）＝ 下から2枚目（線画）
        let r2 = i + 4 + 12 + 16;
        assert_eq!(&b[r2..r2 + 4], b"8BIM");
        assert_eq!(u16at(&b, r2 + 4), 0x0400);
        assert_eq!(u32at(&b, r2 + 8), 2);
        assert_eq!(u16at(&b, r2 + 12), 1);
        assert_eq!(res_len, 12 + 16 + 12 + 2);
        i += 4 + res_len;
        let lm_len = u32at(&b, i);
        let lm_end = i + 4 + lm_len;
        let li_len = u32at(&b, i + 4);
        let mut j = i + 8;
        let li_end = j + li_len;
        assert_eq!(li_len % 2, 0);
        let count = u16at(&b, j);
        assert_eq!(count, 2);
        j += 2;
        let mut chan_lens = Vec::new();
        let mut names = Vec::new();
        let mut shown = Vec::new();
        let mut flags = Vec::new();
        let mut locks = Vec::new();
        for _ in 0..count {
            assert_eq!(u32at(&b, j + 8), h as usize);
            assert_eq!(u32at(&b, j + 12), w as usize);
            let nch = u16at(&b, j + 16);
            j += 18;
            for _ in 0..nch {
                chan_lens.push(u32at(&b, j + 2));
                j += 6;
            }
            assert_eq!(&b[j..j + 8], b"8BIMnorm");
            flags.push(b[j + 10]);
            j += 12;
            let extra = u32at(&b, j);
            let e = j + 4;
            assert_eq!(u32at(&b, e), 0);
            assert_eq!(u32at(&b, e + 4), 0);
            let nl = b[e + 8] as usize;
            names.push(String::from_utf8(b[e + 9..e + 9 + nl].to_vec()).unwrap());
            // 追加情報：luni（日本語の名前）と lspf（保護）
            let mut a = e + 8 + (nl + 1).div_ceil(4) * 4;
            while a < e + extra {
                assert_eq!(&b[a..a + 4], b"8BIM");
                let key = &b[a + 4..a + 8];
                let len = u32at(&b, a + 8);
                assert_eq!(len % 2, 0);
                let d = &b[a + 12..a + 12 + len];
                if key == b"luni" {
                    let n = u32at(d, 0);
                    let units: Vec<u16> = (0..n).map(|k| u16at(d, 4 + k * 2) as u16).collect();
                    shown.push(String::from_utf16(&units).unwrap());
                } else if key == b"lspf" {
                    locks.push(u32at(d, 0));
                }
                a += 12 + len;
            }
            assert_eq!(a, e + extra);
            j = e + extra;
        }
        assert_eq!(names, ["paper", "lines"]);
        assert_eq!(shown, ["用紙", "線画（ここに描く）"]);
        // 用紙だけ不透明度保護（消しゴムで白が抜けない）
        assert_eq!(flags, [1, 0]);
        assert_eq!(locks, [1, 0]);
        // 各チャンネル：圧縮の種類・行の表・画素。読み戻すと、白い用紙と透明な線画
        let expect = [255u8, 255, 255, 255, 0, 255, 255, 255];
        for (k, len) in chan_lens.iter().enumerate() {
            assert_eq!(u16at(&b, j), 1);
            let counts: Vec<usize> = (0..h as usize).map(|r| u16at(&b, j + 2 + r * 2)).collect();
            let data = &b[j + 2 + h as usize * 2..j + len];
            assert_eq!(counts.iter().sum::<usize>(), data.len());
            assert_eq!(unpack(data), vec![expect[k]; (w * h) as usize]);
            j += len;
        }
        assert!(j <= li_end && li_end - j < 4);
        assert_eq!(u32at(&b, li_end), 0); // 全体のマスク
        assert_eq!(li_end + 4, lm_end);
        // 統合した画像
        let mut k = lm_end;
        assert_eq!(u16at(&b, k), 1);
        k += 2;
        let total: usize = (0..3 * h as usize).map(|r| u16at(&b, k + r * 2)).sum();
        k += 3 * h as usize * 2;
        assert_eq!(k + total, b.len());
        assert_eq!(unpack(&b[k..]), vec![255u8; (3 * w * h) as usize]);
    }

    #[test]
    fn 大きさの候補() {
        assert_eq!(size_of("a4l"), (4093, 2894, 350));
        assert_eq!(size_of("a4p"), (2894, 4093, 350));
        assert_eq!(size_of("unknown"), size_of("a4l"));
        // どの大きさも、同じ作り（線画が選ばれる・用紙は保護）で、数MBに収まる
        let count = |b: &[u8], pat: &[u8]| b.windows(pat.len()).filter(|w| *w == pat).count();
        for name in ["a4l", "a4p", "b5l", "sq", "fhd"] {
            let (w, h, d) = size_of(name);
            let b = blank(w, h, d);
            assert!(b.len() < 4_000_000, "{name}");
            let head = &b[..200];
            assert_eq!(count(head, &[b'8', b'B', b'I', b'M', 0x04, 0x00, 0, 0, 0, 0, 0, 2, 0, 1]), 1, "{name}");
            assert_eq!(count(&b, b"8BIMlspf"), 2, "{name}");
            assert_eq!(count(&b, b"8BIMluni"), 2, "{name}");
            let img = decode(&b).unwrap();
            assert_eq!((img.w, img.h), (w, h));
            assert!(img.is_blank(), "{name}");
        }
    }

    /// 名前・フォルダの印と、選ばれているレイヤーを読む
    fn layers_of(f: &[u8]) -> (Vec<Slot>, Option<u16>) {
        let mut r = Rd { b: f, i: 26 };
        let n = r.u32().unwrap() as usize;
        r.take(n).unwrap();
        let n = r.u32().unwrap() as usize;
        let res = r.take(n).unwrap();
        let active = res.windows(6).position(|w| w == [b'8', b'B', b'I', b'M', 4, 0]).map(|i| u16at(res, i + 12) as u16);
        let n = r.u32().unwrap() as usize;
        let end = r.i + n;
        let n = r.u32().unwrap() as usize;
        assert!(r.i + n <= end);
        let count = (r.u16().unwrap() as i16).unsigned_abs();
        let slots = (0..count)
            .map(|_| {
                r.take(16).unwrap();
                let ch = r.u16().unwrap() as usize;
                r.take(ch * 6 + 9).unwrap();
                let clipped = r.u8().unwrap() != 0;
                r.take(2).unwrap();
                let n = r.u32().unwrap() as usize;
                slot_of(r.take(n).unwrap(), clipped).unwrap()
            })
            .collect();
        (slots, active)
    }

    fn names(f: &[u8]) -> Vec<String> {
        layers_of(f).0.into_iter().map(|s| s.name).collect()
    }

    #[test]
    fn 行を縮めても元に戻る() {
        let mut rows: Vec<Vec<u8>> = vec![vec![], vec![1], vec![1, 1], vec![1, 1, 1], vec![1, 2, 2, 3, 3, 3, 4], vec![7; 1000], (0..=255).chain(0..=255).collect()];
        let mut seed = 1u32;
        rows.push((0..5000).map(|_| { seed = seed.wrapping_mul(1103515245).wrapping_add(12345); (seed >> 16 & 1) as u8 }).collect());
        for row in rows {
            let mut packed = Vec::new();
            pack_row(&row, &mut packed);
            assert_eq!(unpack(&packed), row);
        }
    }

    #[test]
    fn 描くレイヤーを足す場所() {
        let at = |names: &[&str]| {
            draw_place(&names.iter().map(|n| Slot { name: n.to_string(), folder: n.starts_with('<'), clipped: n.starts_with('^') }).collect::<Vec<_>>())
        };
        assert_eq!(at(&["背景", "背景美術", "ラフ", "</Layer group>", "下塗り", "<塗り", "線画", "ガイド"]), 3);
        assert_eq!(at(&["背景", "ラフ", "コマ枠", "線画", "</Layer group>", "<塗り", "ガイド"]), 2);
        assert_eq!(at(&["背景", "ガイド（書き出す前に非表示）"]), 1);
        assert_eq!(at(&["紙"]), 1);
        assert_eq!(at(&["枠", "ラフ"]), 2); // いちばん下は、名前によらず紙と見る
        assert_eq!(at(&["紙", "人", "^影", "^枠", "ガイド"]), 1); // クリッピングの組の間には入れない
        assert_eq!(at(&["</Layer group>", "絵", "<組"]), 3); // 紙までフォルダの中なら、いちばん上
        assert_eq!(at(&[]), 0);
    }

    #[test]
    fn 描くレイヤーを足しても見た目は同じ() {
        // レイヤー1枚の PSD
        let f = psd_with_layer(40, 30, (5, 5, 20, 30), [10, 20, 200], 255, 255, 0);
        let g = with_draw_layer(&f).unwrap();
        let (slots, active) = layers_of(&g);
        assert_eq!((slots.len(), slots[1].name.as_str(), active), (2, DRAW_LAYER, Some(1)));
        assert_eq!(decode(&g).unwrap().px, decode(&f).unwrap().px);
        // もう一度足しても増えない
        assert_eq!(with_draw_layer(&g).unwrap(), g);
        // 白紙のキャンバスは「線画（ここに描く）」を選ぶだけ
        let b = blank(50, 40, 350);
        assert_eq!(with_draw_layer(&b).unwrap(), b);
        // 途中で切れた PSD・PSD でないものは、足さない
        for n in 0..f.len() - 1 {
            let _ = with_draw_layer(&f[..n]);
        }
        assert!(with_draw_layer(&f[..200]).is_err() && with_draw_layer(b"x").is_err());
    }

    #[test]
    fn レイヤーの無い_psd_は絵を用紙にする() {
        let px: Vec<u8> = (0..60 * 20 * 3).map(|i| (i % 251) as u8).collect();
        let merged = merged_section([0, 1, 2].map(|k| plane(&px, 60, 3, k)));
        let mut f = assemble((60, 20), 350, &[], 0, &[]);
        f.truncate(f.len() - layer_section(&[], (60, 20)).len());
        f.extend_from_slice(&0u32.to_be_bytes());
        f.extend_from_slice(&merged);
        let g = with_draw_layer(&f).unwrap();
        assert_eq!(names(&g), ["用紙", DRAW_LAYER]);
        assert_eq!(layers_of(&g).1, Some(1));
        assert_eq!(decode(&g).unwrap().px, px);
        // 統合した画像ではなく、レイヤーから作っても同じ絵になる
        let mut r = Rd { b: &g, i: 26 };
        for _ in 0..2 {
            let n = r.u32().unwrap() as usize;
            r.take(n).unwrap();
        }
        let n = r.u32().unwrap() as usize;
        assert_eq!(composite_layers(r.take(n).unwrap(), 60, 20, false).unwrap().unwrap().px, px);
    }
}
