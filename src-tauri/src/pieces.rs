//! 「作品を始める」：テンプレート（か白紙）から作品のファイルを作り、何日もかけて描けるようにする。
//!
//! 作品は日付ごとのキャンバスとは別に、名前の付いた1つのファイル（oekaki_作品_名前.psd）にする。
//! テンプレートは利用者の PC にあるファイルをコピーして使うだけで、書きかえない。
//! 絵コンテ・漫画のテンプレートは、はじめから入れてある（絵は tools/templates.js で作ったもの）。
//! どちらも、紙とは別の「ここに描く」レイヤーを選んだ状態で開く（psd.rs の with_draw_layer）。

use crate::psd::{self, Rgb, Rgba};
use serde::Serialize;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// 作品のファイル名の頭。「oekaki_」で始まるので、区切りの自動保存（sai2.rs の title_allows_save）の対象になる
const PREFIX: &str = "oekaki_作品_";
/// テンプレートにできる形式（SAI2 で開けるもの）
const TEMPLATE_EXTS: &[&str] = &["psd", "sai2", "sai"];

/// はじめから入っているテンプレートを指すときの頭（作品の記録の template に「builtin:koma」のように入る）
const BUILTIN: &str = "builtin:";
/// はじめから入っているテンプレート：(id, 枠, ガイド)。名前と説明は pieces.js の BUILTIN
type Builtin = (&'static str, Option<&'static [u8]>, &'static [u8]);
const BUILTINS: &[Builtin] = &[
    ("ekonte", Some(include_bytes!("../templates/ekonte-frame.png")), include_bytes!("../templates/ekonte-guide.png")),
    ("name", Some(include_bytes!("../templates/name-frame.png")), include_bytes!("../templates/name-guide.png")),
    ("manga", None, include_bytes!("../templates/manga-guide.png")),
    ("koma", Some(include_bytes!("../templates/koma-frame.png")), include_bytes!("../templates/koma-guide.png")),
    ("spread", None, include_bytes!("../templates/spread-guide.png")),
];

/// はじめから入っているテンプレートの、レイヤーの名前と絵（下から順）
type Pictures = (Vec<(&'static str, &'static str)>, Vec<Rgba>);
fn builtin_pictures(template: &str) -> Option<Result<Pictures, String>> {
    let id = template.strip_prefix(BUILTIN)?;
    let Some((_, frame, guide)) = BUILTINS.iter().find(|b| b.0 == id) else {
        return Some(Err("このテンプレートはありません".into()));
    };
    let parts = [frame.map(|f| (("frame", "枠"), f)), Some((("guide", "ガイド（書き出す前に非表示）"), *guide))];
    let (names, files): (Vec<_>, Vec<_>) = parts.into_iter().flatten().unzip();
    Some(files.into_iter().map(Rgba::from_png).collect::<Result<_, _>>().map(|p| (names, p)))
}

/// テンプレートの見た目（まだ描いていないかを見比べる）。無い・読めないときは None
pub fn template_look(template: &str) -> Option<Rgb> {
    match builtin_pictures(template) {
        Some(p) => psd::over_white(&p.ok()?.1),
        None => psd::decode(&fs::read(template).ok()?).ok(),
    }
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Made {
    /// 作ったファイル
    pub path: String,
    /// 作ったフォルダ
    pub dir: String,
    /// 作ったときの更新日時（ミリ秒）。まだ保存していないことを見分ける
    pub born: i64,
    /// 描くためのレイヤーを選んだ状態にできたか（SAI2 形式・特別な PSD には足せない）
    pub layer: bool,
}

/// テンプレートや作品の、今のようす
#[derive(Serialize, Debug, Default, PartialEq)]
pub struct Card {
    /// 聞かれたパス
    pub path: String,
    /// 「続きを描く」で開くファイル（SAI2 形式で保存し直していれば、そちら）。無ければ空
    pub file: String,
    pub exists: bool,
    /// 開くファイルの更新日時（ミリ秒）
    pub mtime: i64,
    /// 見本の PNG（PSD のときだけ。白紙・読めないときは無い）
    pub preview: Option<String>,
}

fn ext_of(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

pub fn mtime_ms(meta: &fs::Metadata) -> i64 {
    meta.modified().ok().and_then(|m| m.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// 作品の名前を、ファイル名に使える形にする。使える字が無ければ「無題」
fn safe_name(name: &str) -> String {
    let s: String = name
        .chars()
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { ' ' } else { c })
        .collect();
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    let s: String = s.chars().take(40).collect();
    let s = s.trim_end_matches(['.', ' ']);
    if s.is_empty() { "無題".into() } else { s.into() }
}

/// 作品のファイルの中身：(拡張子, 中身, 描くためのレイヤーを選んだか)
fn contents(template: Option<&str>, size: &str) -> Result<(String, Vec<u8>, bool), String> {
    let Some(t) = template else {
        let (w, h, dpi) = psd::size_of(size);
        return Ok(("psd".into(), psd::blank(w, h, dpi), true));
    };
    if let Some(p) = builtin_pictures(t) {
        let (names, pictures) = p?;
        return Ok(("psd".into(), psd::template(&names, &pictures, 350)?, true));
    }
    let path = Path::new(t);
    if !path.is_file() {
        return Err(format!("テンプレートが見つかりません：{t}"));
    }
    let ext = ext_of(path);
    if !TEMPLATE_EXTS.contains(&ext.as_str()) {
        return Err("テンプレートに使えるのは PSD・SAI2・SAI のファイルです".into());
    }
    let bytes = fs::read(path).map_err(|e| format!("テンプレートを読めませんでした（{e}）"))?;
    // 足せない形式は、もとのまま使う
    let added = if ext == "psd" { psd::with_draw_layer(&bytes).ok() } else { None };
    let layer = added.is_some();
    Ok((ext, added.unwrap_or(bytes), layer))
}

/// 作品のファイルを作る。template が無ければ、size の大きさの白紙。「builtin:」で始まれば、はじめから入っているもの。
/// 同じ名前の作品（.psd でも .sai2 でも）があれば「名前 (2)」にして、前のファイルには触らない
pub fn create(dir: &Path, name: &str, template: Option<&str>, size: &str) -> Result<Made, String> {
    let (ext, bytes, layer) = contents(template, size)?;
    let fail = |e: io::Error| format!("作品のファイルを作れませんでした（{e}）");
    fs::create_dir_all(dir).map_err(fail)?;
    let name = safe_name(name);
    for n in 1..1000 {
        let stem = if n == 1 { format!("{PREFIX}{name}") } else { format!("{PREFIX}{name} ({n})") };
        if TEMPLATE_EXTS.iter().any(|e| dir.join(format!("{stem}.{e}")).exists()) {
            continue;
        }
        let dest = dir.join(format!("{stem}.{ext}"));
        let mut out = match fs::OpenOptions::new().write(true).create_new(true).open(&dest) {
            Ok(f) => f,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(fail(e)),
        };
        let done = io::Write::write_all(&mut out, &bytes).and_then(|_| out.sync_all());
        drop(out);
        if let Err(e) = done {
            let _ = fs::remove_file(&dest);
            return Err(fail(e));
        }
        let born = fs::metadata(&dest).map(|m| mtime_ms(&m)).map_err(fail)?;
        return Ok(Made {
            path: dest.to_string_lossy().into_owned(),
            dir: dir.to_string_lossy().into_owned(),
            born,
            layer,
        });
    }
    Err("同じ名前の作品が多すぎます。別の名前にしてください".into())
}

/// 「続きを描く」で開くファイル。同じ名前の .sai2 のほうが新しければ、そちら
/// （SAI2 で「名前を付けて保存」で .sai2 にしたとき）。どちらも無ければ None
pub fn current_file(path: &Path) -> Option<PathBuf> {
    let time = |p: &Path| fs::metadata(p).ok().filter(|m| m.is_file()).map(|m| mtime_ms(&m));
    let other = path.with_extension("sai2");
    match (time(path), time(&other)) {
        (Some(a), Some(b)) if b > a => Some(other),
        (Some(_), _) => Some(path.to_path_buf()),
        (None, Some(_)) => Some(other),
        (None, None) => None,
    }
}

/// テンプレートと作品の今のようす（あるか・いつ保存したか・見本の絵）
pub fn cards(paths: &[String], previews: Option<&Path>) -> Vec<Card> {
    paths
        .iter()
        .map(|path| {
            let p = Path::new(path);
            let Some(file) = current_file(p) else { return Card { path: path.clone(), ..Default::default() } };
            // 見本は PSD から作る（.sai2 は読めないので、そちらが新しくても PSD の見本を出す）
            let preview = previews
                .filter(|_| ext_of(p) == "psd")
                .and_then(|dir| fs::metadata(p).ok().map(|m| (dir, m)))
                .and_then(|(dir, m)| crate::artworks::psd_preview(p, m.len(), mtime_ms(&m), dir));
            Card {
                path: path.clone(),
                exists: true,
                mtime: fs::metadata(&file).map(|m| mtime_ms(&m)).unwrap_or(0),
                file: file.to_string_lossy().into_owned(),
                preview: preview.map(|p| p.to_string_lossy().into_owned()),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("oekaki-renshu-test-pieces-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn names_become_file_names() {
        assert_eq!(safe_name("夏の一枚"), "夏の一枚");
        assert_eq!(safe_name(r#" a/b\c:d*e?"f"<g>|h "#), "a b c d e f g h");
        assert_eq!(safe_name("..\\..\\x"), ".. .. x");
        assert_eq!(safe_name("おわり..."), "おわり");
        assert_eq!(safe_name(" ?? "), "無題");
        assert_eq!(safe_name(&"あ".repeat(100)).chars().count(), 40);
    }

    #[test]
    fn piece_is_a_copy_and_never_overwrites() {
        let d = temp("copy");
        let (t, out) = (d.join("テンプレート.psd"), d.join("out"));
        fs::write(&t, b"template").unwrap();
        let t = t.to_str().unwrap();
        let a = create(&out, "夏の一枚", Some(t), "a4l").unwrap();
        assert_eq!(PathBuf::from(&a.path), out.join("oekaki_作品_夏の一枚.psd"));
        assert_eq!(fs::read(&a.path).unwrap(), b"template");
        assert!(a.born > 0 && !a.layer); // PSD として読めないものは、もとのまま
        assert!(crate::sai2::title_allows_save("PaintTool SAI Ver.2 - oekaki_作品_夏の一枚.psd"));
        // 描いたあとに同じ名前で始めても、前の絵はそのまま
        fs::write(&a.path, b"drawn").unwrap();
        let b = create(&out, "夏の一枚", Some(t), "a4l").unwrap();
        assert_eq!(PathBuf::from(&b.path), out.join("oekaki_作品_夏の一枚 (2).psd"));
        assert_eq!(fs::read(&a.path).unwrap(), b"drawn");
        // SAI2 形式だけ残っている名前も使わない
        fs::write(out.join("oekaki_作品_冬.sai2"), b"x").unwrap();
        assert!(create(&out, "冬", Some(t), "a4l").unwrap().path.ends_with("冬 (2).psd"));
        assert_eq!(fs::read(t).unwrap(), b"template");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn blank_piece_and_bad_templates() {
        let d = temp("blank");
        let a = create(&d, "白紙", None, "fhd").unwrap();
        assert!(crate::psd::decode(&fs::read(&a.path).unwrap()).unwrap().is_blank());
        assert!(create(&d, "x", d.join("none.psd").to_str(), "fhd").is_err());
        fs::write(d.join("t.exe"), b"x").unwrap();
        assert!(create(&d, "x", d.join("t.exe").to_str(), "fhd").is_err());
        assert!(create(&d, "x", Some("builtin:none"), "fhd").is_err());
        assert!(!d.join("oekaki_作品_x.psd").exists());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn continues_with_the_newer_file() {
        let d = temp("newer");
        let (psd, sai) = (d.join("a.psd"), d.join("a.sai2"));
        assert_eq!(current_file(&psd), None);
        assert!(!cards(&[psd.to_string_lossy().into_owned()], None)[0].exists);
        fs::write(&psd, b"1").unwrap();
        assert_eq!(current_file(&psd), Some(psd.clone()));
        fs::write(&sai, b"2").unwrap();
        let t = fs::metadata(&psd).unwrap().modified().unwrap();
        let set = |p: &Path, s: u64| {
            fs::File::options().write(true).open(p).unwrap().set_modified(t + std::time::Duration::from_secs(s)).unwrap()
        };
        set(&sai, 60);
        assert_eq!(current_file(&psd), Some(sai.clone()));
        set(&psd, 120);
        assert_eq!(current_file(&psd), Some(psd.clone()));
        fs::remove_file(&psd).unwrap();
        assert_eq!(current_file(&psd), Some(sai));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn template_gets_a_layer_to_draw_on() {
        let d = temp("layer");
        let t = d.join("t.psd");
        // レイヤーの無い PSD（絵だけ）のかわりに、白紙から「ここに描く」の無いものを作る
        let flat = psd::Rgba { w: 64, h: 48, px: [200, 30, 30, 255].repeat(64 * 48) };
        let bytes = psd::template(&[("a", "絵")], &[flat], 350).unwrap();
        let hide = |b: &[u8]| {
            let name: Vec<u8> = psd::DRAW_LAYER.encode_utf16().flat_map(|u| u.to_be_bytes()).collect();
            let at = b.windows(name.len()).position(|w| w == name).unwrap();
            let mut v = b.to_vec();
            v[at + 1] ^= 1;
            v
        };
        let bytes = hide(&bytes);
        fs::write(&t, &bytes).unwrap();
        let a = create(&d, "a", t.to_str(), "fhd").unwrap();
        let made = fs::read(&a.path).unwrap();
        assert!(a.layer && made.len() > bytes.len());
        assert_eq!(fs::read(&t).unwrap(), bytes);
        assert!(psd::decode(&made).unwrap().looks_like(&template_look(t.to_str().unwrap()).unwrap()));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn builtin_templates_open_as_psd() {
        let d = temp("builtin");
        std::thread::scope(|s| {
            for (id, ..) in BUILTINS {
                let d = &d;
                s.spawn(move || {
                    let t = format!("{BUILTIN}{id}");
                    let a = create(d, id, Some(&t), "a4l").unwrap();
                    let bytes = fs::read(&a.path).unwrap();
                    let (img, look) = (psd::decode(&bytes).unwrap(), template_look(&t).unwrap());
                    assert!(a.layer && !img.is_blank());
                    assert!(img.w == look.w && img.h == look.h && img.px == look.px, "{id}");
                    assert!(bytes.len() < 12_000_000, "{id} {}", bytes.len());
                });
            }
        });
        let _ = fs::remove_dir_all(&d);
    }
}
