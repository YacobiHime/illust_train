//! 白紙のキャンバス（PSD）を作る。SAI2 で開ける形にする：
//! レイヤーは2枚（下が白い「paper」、上が透明な「lines」）、解像度つき。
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
    f.extend_from_slice(&(res.len() as u32).to_be_bytes());
    f.extend_from_slice(&res);

    // ---- レイヤー ----
    // (名前, 不透明度の値, 色の値)。最初が一番下
    let layers = [("paper", 255u8, 255u8), ("lines", 0u8, 255u8)];
    let mut records = Vec::new();
    let mut pixels = Vec::new();
    for (name, alpha, color) in layers {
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
        records.extend_from_slice(&[255, 0, 0, 0]); // 不透明度・クリッピング・フラグ（表示）・予備
        let name = pascal_padded(name, 4);
        records.extend_from_slice(&((8 + name.len()) as u32).to_be_bytes());
        records.extend_from_slice(&0u32.to_be_bytes()); // レイヤーマスクなし
        records.extend_from_slice(&0u32.to_be_bytes()); // 合成範囲なし
        records.extend_from_slice(&name);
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

#[cfg(test)]
mod tests {
    use super::*;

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
            j += 12;
            let extra = u32at(&b, j);
            let e = j + 4;
            assert_eq!(u32at(&b, e), 0);
            assert_eq!(u32at(&b, e + 4), 0);
            let nl = b[e + 8] as usize;
            names.push(String::from_utf8(b[e + 9..e + 9 + nl].to_vec()).unwrap());
            j = e + extra;
        }
        assert_eq!(names, ["paper", "lines"]);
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
        // A4・350dpi でも数MB
        let (w, h, d) = size_of("a4l");
        assert!(blank(w, h, d).len() < 4_000_000);
    }
}
