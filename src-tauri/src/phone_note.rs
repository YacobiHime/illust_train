//! スマホ版で読む、進み具合の小さなファイル（中身は sync.js の phoneNote が作る）を作品フォルダに書く。
//!
//! - 中身が変わったときだけ書く（書いた時刻だけの違いでは、Google ドライブに上げ直さない）
//! - 別名で書いて置き換えずに、同じファイルに上書きする。置き換えるとドライブで別のファイルになり、
//!   スマホで一度選んだファイルを読み直せなくなるため。途中で止まっても、次の起動で書き直す

use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

/// sync.js の FILE と同じ
pub const FILE: &str = "スマホ用の進み具合.json";

/// 書いた時刻を除いた中身
fn body(text: &str) -> Option<Value> {
    let mut v: Value = serde_json::from_str(text).ok()?;
    v.as_object_mut()?.remove("at");
    Some(v)
}

/// → (ファイルの場所, 書いたか)
pub fn write(dir: &Path, text: &str) -> Result<(PathBuf, bool), String> {
    let new = body(text).ok_or("進み具合を書き出せません")?;
    if !dir.is_dir() {
        return Err(format!("作品フォルダが見つかりません: {}", dir.display()));
    }
    let path = dir.join(FILE);
    if fs::read_to_string(&path).ok().and_then(|old| body(&old)) == Some(new) {
        return Ok((path, false));
    }
    fs::write(&path, text).map_err(|e| format!("スマホ用の進み具合を書けません: {e}"))?;
    Ok((path, true))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_only_when_the_content_changes() {
        let d = std::env::temp_dir().join(format!("oekaki-note-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        assert!(write(&d, "{}").is_err(), "フォルダが無いときは作らずに知らせる");
        fs::create_dir_all(&d).unwrap();
        let (path, wrote) = write(&d, r#"{"at": 1, "task": "a"}"#).unwrap();
        assert!(wrote && path.ends_with(FILE));
        assert!(!write(&d, r#"{"task": "a", "at": 2}"#).unwrap().1, "時刻だけの違いでは書かない");
        assert_eq!(fs::read_to_string(&path).unwrap(), r#"{"at": 1, "task": "a"}"#);
        assert!(write(&d, r#"{"at": 3, "task": "b"}"#).unwrap().1);
        // 途中まで書けたファイルは書き直す
        fs::write(&path, r#"{"at": 3, "ta"#).unwrap();
        assert!(write(&d, r#"{"at": 4, "task": "b"}"#).unwrap().1);
        assert!(write(&d, "こわれた").is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), r#"{"at": 4, "task": "b"}"#);
        fs::remove_dir_all(&d).unwrap();
    }
}
