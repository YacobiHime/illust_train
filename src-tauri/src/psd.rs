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

/// 白紙のキャンバスの PSD（幅・高さはピクセル、1〜30000）
pub fn blank(width: u32, height: u32, dpi: u32) -> Vec<u8> {
    let (width, height) = (width.clamp(1, 30000), height.clamp(1, 30000));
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
    // ---- 画像リソース：解像度（ResolutionInfo 0x03ED） ----
    let mut res = Vec::new();
    res.extend_from_slice(b"8BIM");
    res.extend_from_slice(&0x03EDu16.to_be_bytes());
    res.extend_from_slice(&[0, 0]); // 名前（空）
    res.extend_from_slice(&16u32.to_be_bytes());
    for _ in 0..2 {
        res.extend_from_slice(&(dpi.clamp(1, 10000) << 16).to_be_bytes()); // 固定小数点 16.16
        res.extend_from_slice(&1u16.to_be_bytes()); // ピクセル/インチ
        res.extend_from_slice(&1u16.to_be_bytes()); // 単位：インチ
    }
    // 選ばれているレイヤー（0x0400。下から数えて何枚目か）：線画
    res.extend_from_slice(b"8BIM");
    res.extend_from_slice(&0x0400u16.to_be_bytes());
    res.extend_from_slice(&[0, 0]);
    res.extend_from_slice(&2u32.to_be_bytes());
    res.extend_from_slice(&1u16.to_be_bytes());
    f.extend_from_slice(&(res.len() as u32).to_be_bytes());
    f.extend_from_slice(&res);

    // ---- レイヤー ----
    // (名前, 画面に出る名前, 不透明度の値, 色の値, 不透明度保護)。最初が一番下
    let layers = [("paper", "用紙", 255u8, 255u8, true), ("lines", "線画（ここに描く）", 0u8, 255u8, false)];
    let mut records = Vec::new();
    let mut pixels = Vec::new();
    for (name, shown, alpha, color, protect) in layers {
        records.extend_from_slice(&0i32.to_be_bytes()); // 上
        records.extend_from_slice(&0i32.to_be_bytes()); // 左
        records.extend_from_slice(&(height as i32).to_be_bytes()); // 下
        records.extend_from_slice(&(width as i32).to_be_bytes()); // 右
        records.extend_from_slice(&4u16.to_be_bytes()); // チャンネル数
        for (id, value) in [(-1i16, alpha), (0, color), (1, color), (2, color)] {
            let (counts, data) = channel(width, height, value);
            records.extend_from_slice(&id.to_be_bytes());
            records.extend_from_slice(&((2 + counts.len() + data.len()) as u32).to_be_bytes());
            pixels.extend_from_slice(&1u16.to_be_bytes()); // RLE
            pixels.extend_from_slice(&counts);
            pixels.extend_from_slice(&data);
        }
        records.extend_from_slice(b"8BIMnorm");
        // 不透明度・クリッピング・フラグ（1 = 不透明度保護。表示はする）・予備
        records.extend_from_slice(&[255, 0, protect as u8, 0]);
        let name = pascal_padded(name, 4);
        let extra = [layer_info(b"luni", &unicode_name(shown)), layer_info(b"lspf", &(protect as u32).to_be_bytes())].concat();
        records.extend_from_slice(&((8 + name.len() + extra.len()) as u32).to_be_bytes());
        records.extend_from_slice(&0u32.to_be_bytes()); // レイヤーマスクなし
        records.extend_from_slice(&0u32.to_be_bytes()); // 合成範囲なし
        records.extend_from_slice(&name);
        records.extend_from_slice(&extra);
    }
    let mut info = Vec::new();
    info.extend_from_slice(&(layers.len() as i16).to_be_bytes());
    info.extend_from_slice(&records);
    info.extend_from_slice(&pixels);
    while info.len() % 4 != 0 {
        info.push(0);
    }
    let section_len = 4 + info.len() + 4;
    f.extend_from_slice(&(section_len as u32).to_be_bytes());
    f.extend_from_slice(&(info.len() as u32).to_be_bytes());
    f.extend_from_slice(&info);
    f.extend_from_slice(&0u32.to_be_bytes()); // 全体のマスクなし

    // ---- 統合した画像（白） ----
    f.extend_from_slice(&1u16.to_be_bytes());
    let (counts, data) = channel(width, height, 255);
    for _ in 0..3 {
        f.extend_from_slice(&counts);
    }
    for _ in 0..3 {
        f.extend_from_slice(&data);
    }
    f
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
}
