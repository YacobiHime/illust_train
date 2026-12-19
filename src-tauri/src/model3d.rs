//! 人体（3D）：自分で用意したモデル（VRM・PMX・PMD）とポーズ（VPD・VRMA）を、お手本窓で表示できるようにする。
//!
//! ファイルは読むだけで、書き換えたり、どこかへ送ったりしない。
//! 表示の許可は、選んだファイルと、PMX・PMD ならそのフォルダの中のテクスチャ（画像）だけに出す
//! （フォルダごと許可すると、画像以外のファイルまで画面から読めてしまうため）。

use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

/// モデル・ポーズとして受け付ける拡張子
const MODEL_EXTS: &[&str] = &["vrm", "pmx", "pmd", "vpd", "vrma"];
/// PMX・PMD が使うテクスチャの拡張子（sph・spa はスフィアマップ）
const TEXTURE_EXTS: &[&str] = &["png", "jpg", "jpeg", "bmp", "tga", "gif", "webp", "sph", "spa", "dds"];
/// テクスチャを探す深さと数の上限（大きなフォルダに置かれていても止まらないように）
const MAX_DEPTH: usize = 5;
const MAX_TEXTURES: usize = 4000;
/// モデルの大きさの上限
const MAX_MODEL_BYTES: u64 = 600 * 1024 * 1024;

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct ModelFile {
    /// 選んだファイルのパス
    pub path: String,
    /// "vrm" / "pmx" / "pmd" / "vpd" / "vrma"
    pub kind: String,
    /// 表示する名前（ファイル名から拡張子を除いたもの）
    pub name: String,
    /// 表示を許可したテクスチャのパス（PMX・PMD のとき。モデルの中の名前と大文字・小文字が違っても見つけられるように返す）
    pub textures: Vec<String>,
}

fn ext_of(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

/// 選んだファイルを確かめる（種類・場所・大きさ・リンクでないこと）
pub fn check(path: &str) -> Result<(PathBuf, String), String> {
    // ネットワーク上の場所は読まない（勝手に接続しないため）
    if path.starts_with("\\\\") || path.starts_with("//") {
        return Err("ネットワーク上のファイルは読めません。パソコンに保存してから選んでください".into());
    }
    let p = PathBuf::from(path);
    let kind = ext_of(&p);
    if !MODEL_EXTS.contains(&kind.as_str()) {
        return Err("VRM・PMX・PMD のモデルか、VPD・VRMA のポーズを選んでください（zip などは先に展開してください）".into());
    }
    let meta = std::fs::symlink_metadata(&p).map_err(|_| format!("ファイルが見つかりません: {path}"))?;
    if meta.file_type().is_symlink() {
        return Err("リンクではなく、ファイルそのものを選んでください".into());
    }
    if !meta.is_file() {
        return Err(format!("ファイルが見つかりません: {path}"));
    }
    if meta.len() > MAX_MODEL_BYTES {
        return Err("ファイルが大きすぎます（600MBまで）".into());
    }
    Ok((p, kind))
}

/// PMX・PMD のフォルダから、テクスチャになりうる画像を探す（リンクはたどらない）
pub fn find_textures(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut stack = vec![(dir.to_path_buf(), 0usize)];
    while let Some((d, depth)) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let Ok(ft) = e.file_type() else { continue };
            let p = e.path();
            if ft.is_dir() {
                if depth < MAX_DEPTH {
                    stack.push((p, depth + 1));
                }
            } else if ft.is_file() && TEXTURE_EXTS.contains(&ext_of(&p).as_str()) {
                out.push(p);
                if out.len() >= MAX_TEXTURES {
                    return out;
                }
            }
        }
    }
    out
}

/// 選んだモデル・ポーズを、お手本窓から読めるようにする
pub fn allow(app: &AppHandle, path: &str) -> Result<ModelFile, String> {
    let (p, kind) = check(path)?;
    let scope = app.asset_protocol_scope();
    let err = |e: tauri::Error| format!("表示の許可に失敗しました: {e}");
    scope.allow_file(&p).map_err(err)?;
    let mut textures = Vec::new();
    if kind == "pmx" || kind == "pmd" {
        if let Some(dir) = p.parent() {
            for t in find_textures(dir) {
                scope.allow_file(&t).map_err(err)?;
                textures.push(t.to_string_lossy().to_string());
            }
        }
    }
    let name = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    Ok(ModelFile { path: path.to_string(), kind, name, textures })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("oekaki-model3d-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn check_accepts_models_and_poses_only() {
        let d = temp_dir("check");
        for f in ["a.pmx", "b.VRM", "c.vpd", "d.pmd", "e.zip", "f.txt", "g.vrma"] {
            fs::write(d.join(f), b"x").unwrap();
        }
        assert_eq!(check(d.join("a.pmx").to_str().unwrap()).unwrap().1, "pmx");
        assert_eq!(check(d.join("b.VRM").to_str().unwrap()).unwrap().1, "vrm");
        assert_eq!(check(d.join("c.vpd").to_str().unwrap()).unwrap().1, "vpd");
        assert_eq!(check(d.join("d.pmd").to_str().unwrap()).unwrap().1, "pmd");
        assert_eq!(check(d.join("g.vrma").to_str().unwrap()).unwrap().1, "vrma");
        assert!(check(d.join("e.zip").to_str().unwrap()).unwrap_err().contains("展開"));
        assert!(check(d.join("f.txt").to_str().unwrap()).is_err());
        assert!(check(d.join("none.pmx").to_str().unwrap()).is_err());
        assert!(check(d.to_str().unwrap()).is_err());
        assert!(check("\\\\server\\share\\m.pmx").unwrap_err().contains("ネットワーク"));
    }

    #[test]
    fn find_textures_walks_subfolders_but_only_images() {
        let d = temp_dir("tex");
        fs::create_dir_all(d.join("tex").join("sub")).unwrap();
        fs::write(d.join("m.pmx"), b"x").unwrap();
        fs::write(d.join("body.png"), b"x").unwrap();
        fs::write(d.join("tex").join("face.TGA"), b"x").unwrap();
        fs::write(d.join("tex").join("sub").join("toon.bmp"), b"x").unwrap();
        fs::write(d.join("tex").join("sub").join("s.sph"), b"x").unwrap();
        fs::write(d.join("readme.txt"), b"x").unwrap();
        fs::write(d.join("tex").join("secret.json"), b"x").unwrap();
        let mut found: Vec<String> = find_textures(&d)
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().to_string())
            .collect();
        found.sort();
        assert_eq!(found, vec!["body.png", "face.TGA", "s.sph", "toon.bmp"]);
    }
}
