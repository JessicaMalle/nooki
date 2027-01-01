//! Versioned, transport-independent collaboration contracts.
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeSet;

#[cfg(feature = "client")]
pub mod client;
pub mod replica;
#[cfg(feature = "client")]
pub mod sync;
pub const PROTOCOL: u32 = 1;
pub type Fields = Map<String, Value>;
pub type Result<T> = std::result::Result<T, String>;
pub fn id() -> String {
    uuid::Uuid::new_v4().to_string()
}
pub fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Record {
    pub id: String,
    pub kind: String,
    pub revision: u64,
    pub fields: Fields,
    #[serde(default)]
    pub deleted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Change {
    pub key: String,
    pub base: Option<Record>,
    pub edit: Record,
    #[serde(default)]
    pub dependencies: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Page {
    pub protocol: u32,
    pub scope: String,
    pub from: String,
    pub next: String,
    pub reset: bool,
    pub records: Vec<Record>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "status", content = "value", rename_all = "snake_case")]
pub enum Outcome {
    Accepted(Record),
    Conflict(Record),
    Rejected(String),
}

// Conservatively merge independent Markdown paragraphs. Structural changes
// require review when both authors edited the body.
fn paragraphs(base: Option<&Value>, a: Option<&Value>, b: Option<&Value>) -> Option<Value> {
    let split = |s: &Value| {
        s.as_str()
            .map(|t| t.split("\n\n").map(String::from).collect::<Vec<_>>())
    };
    let (base, a, b) = (split(base?)?, split(a?)?, split(b?)?);
    if base.len() != a.len() || a.len() != b.len() {
        return None;
    }
    let mut result = vec![];
    for ((old, left), right) in base.into_iter().zip(a).zip(b) {
        if left == old {
            result.push(right);
        } else if right == old || left == right {
            result.push(left);
        } else {
            return None;
        }
    }
    Some(result.join("\n\n").into())
}

/// Compare against the authoritative base revision, never against a client clock.
pub fn merge(
    base: &Record,
    local: &Record,
    remote: &Record,
) -> std::result::Result<Record, Vec<String>> {
    if local.id != base.id
        || remote.id != base.id
        || base.kind != local.kind
        || local.kind != remote.kind
    {
        return Err(vec!["identity".into()]);
    }
    if remote.deleted != base.deleted || local.deleted != base.deleted {
        if local.deleted == remote.deleted {
            return Ok(remote.clone());
        }
        if remote.revision != base.revision || remote.deleted != base.deleted {
            return Err(vec!["deleted".into()]);
        }
    }
    let mut result = remote.clone();
    result.deleted = local.deleted;
    let mut conflicts = vec![];
    let keys = base
        .fields
        .keys()
        .chain(local.fields.keys())
        .chain(remote.fields.keys())
        .collect::<BTreeSet<_>>();
    for key in keys {
        let before = base.fields.get(key);
        let ours = local.fields.get(key);
        let theirs = remote.fields.get(key);
        if ours == before || ours == theirs {
            continue;
        }
        if before != theirs {
            if matches!(base.kind.as_str(), "page" | "note") && key == "body" {
                if let Some(text) = paragraphs(before, ours, theirs) {
                    result.fields.insert(key.clone(), text);
                    continue;
                }
            }
            conflicts.push(key.clone());
            continue;
        }
        match ours {
            Some(v) => {
                result.fields.insert(key.clone(), v.clone());
            }
            None => {
                result.fields.remove(key);
            }
        }
    }
    if conflicts.is_empty() {
        Ok(result)
    } else {
        Err(conflicts)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn independent_paragraphs_and_overlaps() {
        let base = Value::from("a\n\nb");
        let a = Value::from("A\n\nb");
        let b = Value::from("a\n\nB");
        assert_eq!(
            paragraphs(Some(&base), Some(&a), Some(&b)),
            Some("A\n\nB".into())
        );
        assert_eq!(
            paragraphs(Some(&base), Some(&a), Some(&Value::from("X\n\nb"))),
            None
        );
    }
    #[test]
    fn conflicts_do_not_depend_on_clocks() {
        let a = Record {
            id: id(),
            kind: "ticket".into(),
            revision: 1,
            fields: Fields::new(),
            deleted: false,
        };
        let mut b = a.clone();
        b.fields.insert("title".into(), "X".into());
        let mut c = a.clone();
        c.revision = 2;
        c.fields.insert("status".into(), "todo".into());
        assert_eq!(merge(&a, &b, &c).unwrap().fields.len(), 2);
        b.fields.insert("status".into(), "done".into());
        assert_eq!(merge(&a, &b, &c).unwrap_err(), ["status"]);
        b.deleted = true;
        assert!(merge(&a, &b, &c).is_err());
    }
}
