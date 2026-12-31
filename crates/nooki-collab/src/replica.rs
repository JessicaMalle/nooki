use crate::{err, id, Change, Outcome, Page, Record, Result, PROTOCOL};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Pending {
    pub change: Change,
    pub attempts: u32,
    pub retry_at: u64,
    pub blocked: Option<Outcome>,
}

#[derive(Default, Clone, Debug, Serialize, Deserialize)]
pub struct Replica {
    pub cursor: String,
    pub confirmed: BTreeMap<String, Record>,
    pub pending: Vec<Pending>,
}

impl Replica {
    /// Called inside Store::update. Commit the entire selection, including
    /// dependencies, before attempting any network operation.
    pub fn import(&mut self, records: Vec<Record>) -> Result<()> {
        for record in records {
            if record.revision != 0
                || self.confirmed.contains_key(&record.id)
                || self.pending.iter().any(|p| p.change.edit.id == record.id)
            {
                return Err("Import déjà présent".into());
            }
            let deps = record
                .fields
                .get("parent")
                .and_then(|v| v.as_str())
                .and_then(|id| self.pending.iter().find(|p| p.change.edit.id == id))
                .map(|p| vec![p.change.key.clone()])
                .unwrap_or_default();
            self.edit(record, deps)?;
        }
        Ok(())
    }
    pub fn edit(&mut self, edit: Record, mut dependencies: Vec<String>) -> Result<String> {
        let mut base = self.confirmed.get(&edit.id).cloned();
        if let Some(last) = self
            .pending
            .iter()
            .rev()
            .find(|x| x.change.edit.id == edit.id)
        {
            dependencies.push(last.change.key.clone());
            base = Some(last.change.edit.clone());
        }
        if dependencies
            .iter()
            .any(|key| !self.pending.iter().any(|p| p.change.key == *key))
        {
            return Err("Dépendance inconnue".into());
        }
        if base
            .as_ref()
            .is_some_and(|r| r.kind != edit.kind || r.revision != edit.revision)
        {
            return Err("Révision obsolète".into());
        }
        let key = id();
        self.pending.push(Pending {
            change: Change {
                key: key.clone(),
                base,
                edit,
                dependencies,
            },
            attempts: 0,
            retry_at: 0,
            blocked: None,
        });
        Ok(key)
    }

    /// Persist the attempt before sending. A crash retries the same key.
    pub fn dispatch(&mut self, now: u64, force: bool) -> Vec<Change> {
        let mut batch = vec![];
        for p in &mut self.pending {
            if p.blocked.is_some()
                || !p.change.dependencies.is_empty()
                || (!force && p.retry_at > now)
            {
                continue;
            }
            p.attempts = p.attempts.saturating_add(1);
            p.retry_at = now.saturating_add(
                (1 << p.attempts.min(8)) + u64::from(p.change.key.as_bytes()[0] % 4),
            );
            batch.push(p.change.clone());
            if batch.len() == 32 {
                break;
            }
        }
        batch
    }

    pub fn receive(&mut self, scope: &str, page: Page) -> Result<()> {
        if page.protocol != PROTOCOL || page.scope != scope || page.from != self.cursor {
            return Err("Page incompatible ou périmée".into());
        }
        if page.reset {
            // A restore or a new membership invalidates automatic replay.
            if !self.cursor.is_empty()
                && self.cursor.split(':').next() != page.next.split(':').next()
            {
                let reason =
                    if self.cursor.split(['/', ':']).next() == page.next.split(['/', ':']).next() {
                        "Nouvelle adhésion. Vérifie le brouillon avant de le renvoyer."
                    } else {
                        "Serveur restauré. Vérifie le brouillon avant de le renvoyer."
                    };
                for pending in &mut self.pending {
                    pending.blocked = Some(Outcome::Rejected(reason.into()));
                }
            }
            // While offline a room may have closed and reopened, or its audience changed.
            if !self.cursor.is_empty() {
                for pending in &mut self.pending {
                    if pending.change.edit.kind == "chat" && pending.blocked.is_none() {
                        pending.blocked=Some(Outcome::Rejected("Accès modifiés. Vérifie les destinataires avant de renvoyer le message.".into()));
                    }
                }
            }
            self.confirmed.clear();
        }
        for r in page.records {
            self.apply(r);
        }
        self.cursor = page.next;
        Ok(())
    }

    fn apply(&mut self, record: Record) {
        for item in &mut self.pending {
            if let Some(Outcome::Conflict(remote)) = &mut item.blocked {
                if remote.id == record.id && remote.revision < record.revision {
                    remote.clone_from(&record);
                }
            }
        }
        if self
            .confirmed
            .get(&record.id)
            .is_none_or(|old| old.revision < record.revision)
        {
            self.confirmed.insert(record.id.clone(), record);
        }
    }

    pub fn finish(&mut self, key: &str, outcome: Outcome) -> Result<()> {
        let Some(i) = self.pending.iter().position(|p| p.change.key == key) else {
            return Ok(());
        };
        let edit = &self.pending[i].change.edit;
        if let Outcome::Accepted(r) | Outcome::Conflict(r) = &outcome {
            if r.id != edit.id || r.kind != edit.kind {
                return Err("Réponse incohérente".into());
            }
        }
        if let Outcome::Accepted(record) = outcome {
            self.pending.remove(i);
            for p in &mut self.pending {
                if !p.change.dependencies.iter().any(|dep| dep == key) {
                    continue;
                }
                p.change.dependencies.retain(|dep| dep != key);
                if p.change.edit.id == record.id {
                    let Some(old) = p.change.base.clone() else {
                        continue;
                    };
                    // Preserve fields concurrently accepted while the parent was in flight.
                    let mut before = old.clone();
                    before.revision = record.revision;
                    match crate::merge(&before, &p.change.edit, &record) {
                        Ok(edit) => {
                            p.change.edit = edit;
                            p.change.base = Some(record.clone());
                        }
                        Err(_) => p.blocked = Some(Outcome::Conflict(record.clone())),
                    }
                }
            }
            self.apply(record);
        } else {
            if let Outcome::Conflict(record) = &outcome {
                self.apply(record.clone());
            }
            self.pending[i].blocked = Some(outcome);
        }
        Ok(())
    }

    pub fn resolve(&mut self, key: &str, mut edit: Record) -> Result<String> {
        let current = self
            .pending
            .iter_mut()
            .find(|p| p.change.key == key)
            .ok_or("Envoi introuvable")?;
        let Some(Outcome::Conflict(remote)) = &current.blocked else {
            return Err("Aucun conflit à résoudre".into());
        };
        if edit.id != remote.id || edit.kind != remote.kind {
            return Err("Cible incorrecte".into());
        }
        edit.revision = remote.revision;
        let new_key = id();
        current.change = Change {
            key: new_key.clone(),
            base: Some(remote.clone()),
            edit,
            dependencies: vec![],
        };
        current.blocked = None;
        current.attempts = 0;
        current.retry_at = 0;
        for p in &mut self.pending {
            for dep in &mut p.change.dependencies {
                if dep == key {
                    dep.clone_from(&new_key);
                }
            }
        }
        Ok(new_key)
    }

    pub fn retry(&mut self, key: &str) -> Result<()> {
        let p = self
            .pending
            .iter_mut()
            .find(|p| p.change.key == key)
            .ok_or("Envoi introuvable")?;
        if !matches!(p.blocked, Some(Outcome::Rejected(_))) {
            return Err("Envoi non suspendu".into());
        }
        p.blocked = None;
        p.retry_at = 0;
        Ok(())
    }

    pub fn discard(&mut self, key: &str) -> Result<()> {
        if self
            .pending
            .iter()
            .any(|p| p.change.dependencies.iter().any(|k| k == key))
        {
            return Err("Des modifications dépendent de cet envoi. Retire-les en premier.".into());
        }
        let pos = self
            .pending
            .iter()
            .position(|p| {
                p.change.key == key && (p.blocked.is_some() || !p.change.dependencies.is_empty())
            })
            .ok_or("Envoi non suspendu")?;
        self.pending.remove(pos);
        Ok(())
    }

    pub fn restrict(&mut self, allowed: &BTreeSet<String>) {
        self.cursor.clear();
        self.confirmed.retain(|_, r| allowed.contains(&r.kind));
        for p in &mut self.pending {
            if !allowed.contains(&p.change.edit.kind) {
                p.blocked = Some(Outcome::Rejected("Accès retiré".into()));
            }
        }
    }
}

/// One atomic document per server, account and project. A failed closure or
/// interrupted write never advances the cursor separately from the outbox.
pub struct Store(Connection);
impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let db = Connection::open(path).map_err(err)?;
        db.execute_batch("PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS replicas (scope TEXT PRIMARY KEY, body TEXT NOT NULL);").map_err(err)?;
        Ok(Self(db))
    }
    pub fn update<T>(
        &mut self,
        scope: [&str; 3],
        f: impl FnOnce(&mut Replica) -> Result<T>,
    ) -> Result<T> {
        if scope.iter().any(|s| s.is_empty()) {
            return Err("Portée requise".into());
        }
        let key = serde_json::to_string(&scope).map_err(err)?;
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(err)?;
        let json: Option<String> = tx
            .query_row("SELECT body FROM replicas WHERE scope=?1", [&key], |row| {
                row.get(0)
            })
            .optional()
            .map_err(err)?;
        let mut state: Replica = json
            .as_deref()
            .map(serde_json::from_str)
            .transpose()
            .map_err(err)?
            .unwrap_or_default();
        let result = f(&mut state)?;
        let body = serde_json::to_string(&state).map_err(err)?;
        if json.as_ref() != Some(&body) {
            tx.execute(
                "INSERT OR REPLACE INTO replicas VALUES(?1,?2)",
                params![key, body],
            )
            .map_err(err)?;
        }
        tx.commit().map_err(err)?;
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn ticket(name: &str) -> Record {
        Record {
            id: name.into(),
            kind: "ticket".into(),
            revision: 0,
            fields: Default::default(),
            deleted: false,
        }
    }
    #[test]
    fn recovery_after_process_exit_and_sqlite_full() {
        const CHILD: &str = "NOOKI_TEST_EXIT_DB";
        let scope = ["host", "account", "project"];
        if let Some(path) = std::env::var_os(CHILD) {
            let mut store = Store::open(Path::new(&path)).unwrap();
            store
                .update(scope, |r| r.edit(ticket("first"), vec![]))
                .unwrap();
            // Deliberately skip all Rust destructors after SQLite confirmed the write.
            std::process::exit(42);
        }
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("offline.sqlite");
        let result = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "replica::tests::recovery_after_process_exit_and_sqlite_full",
            ])
            .env(CHILD, &path)
            .status()
            .unwrap();
        assert_eq!(result.code(), Some(42));
        let mut store = Store::open(&path).unwrap();
        let pages: i64 = store
            .0
            .query_row("PRAGMA page_count", [], |row| row.get(0))
            .unwrap();
        store
            .0
            .pragma_update(None, "max_page_count", pages)
            .unwrap();
        let failed = store.update(scope, |r| {
            r.cursor = "unconfirmed".into();
            let mut large = ticket("large");
            large
                .fields
                .insert("title".into(), "X".repeat(1_000_000).into());
            r.edit(large, vec![])
        });
        assert!(failed.unwrap_err().contains("full"));
        drop(store);
        Store::open(&path)
            .unwrap()
            .update(scope, |r| {
                assert!(r.cursor.is_empty());
                assert_eq!(r.pending.len(), 1);
                assert_eq!(r.dispatch(0, true)[0].edit.id, "first");
                r.edit(ticket("second"), vec![])?;
                Ok(())
            })
            .unwrap();
    }
    #[test]
    fn interrupted_import_has_no_partial_local_effect() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Store::open(&dir.path().join("import.db")).unwrap();
        let scope = ["s", "a", "p"];
        assert!(db
            .update(scope, |r| r.import(vec![ticket("a"), ticket("a")]))
            .is_err());
        let mut comment = ticket("c");
        comment.kind = "comment".into();
        comment.fields.insert("parent".into(), "a".into());
        db.update(scope, |r| r.import(vec![ticket("a"), comment]))
            .unwrap();
        db.update(scope, |r| {
            assert_eq!(r.dispatch(0, true).len(), 1);
            assert_eq!(r.pending[1].change.dependencies[0], r.pending[0].change.key);
            Ok(())
        })
        .unwrap();
    }
    #[test]
    fn offline_chat_waits_for_review_after_policy_reset_even_if_chat_reopened() {
        let mut r = Replica {
            cursor: "host:1:12".into(),
            ..Default::default()
        };
        let mut message = ticket("message");
        message.kind = "chat".into();
        let key = r.edit(message, vec![]).unwrap();
        let other = r.edit(ticket("ticket"), vec![]).unwrap();
        r.receive(
            "p",
            Page {
                protocol: PROTOCOL,
                scope: "p".into(),
                from: r.cursor.clone(),
                next: "host:3:12".into(),
                reset: true,
                records: vec![],
            },
        )
        .unwrap();
        let ready = r.dispatch(0, true);
        assert_eq!(ready.len(), 1);
        assert_eq!(ready[0].key, other);
        r.retry(&key).unwrap();
        assert_eq!(r.dispatch(0, false)[0].key, key);
    }
    #[test]
    fn restored_generation_needs_explicit_review_and_preserves_children() {
        let mut r = Replica {
            cursor: "old:1:12".into(),
            ..Default::default()
        };
        let parent = r.edit(ticket("a"), vec![]).unwrap();
        let child = r.edit(ticket("b"), vec![parent.clone()]).unwrap();
        r.receive(
            "p",
            Page {
                protocol: PROTOCOL,
                scope: "p".into(),
                from: r.cursor.clone(),
                next: "new:1:1".into(),
                reset: true,
                records: vec![],
            },
        )
        .unwrap();
        assert!(r.dispatch(0, true).is_empty());
        assert!(r.discard(&parent).is_err());
        r.discard(&child).unwrap();
        r.retry(&parent).unwrap();
        assert_eq!(r.dispatch(0, false)[0].key, parent);
    }
    #[test]
    fn third_edit_refreshes_the_conflict() {
        let mut r = Replica::default();
        let key = r.edit(ticket("a"), vec![]).unwrap();
        let mut server = ticket("a");
        server.revision = 2;
        r.finish(&key, Outcome::Conflict(server.clone())).unwrap();
        server.revision = 3;
        r.apply(server.clone());
        assert_eq!(r.pending[0].blocked, Some(Outcome::Conflict(server)));
    }
    #[test]
    fn survives_crash_and_rolls_back_cursor() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("offline.db");
        let account = ["a", "user", "project"];
        let key = Store::open(&path)
            .unwrap()
            .update(account, |r| r.edit(ticket("first"), vec![]))
            .unwrap();
        let mut db = Store::open(&path).unwrap();
        let result: Result<()> = db.update(account, |r| {
            r.cursor = "lost".into();
            r.pending.clear();
            Err("stop".into())
        });
        assert!(result.is_err());
        db.update(account, |r| {
            assert!(r.cursor.is_empty());
            assert_eq!(r.dispatch(1, false)[0].key, key);
            Ok(())
        })
        .unwrap();
        db.update(["b", "user", "project"], |r| {
            assert!(r.pending.is_empty());
            Ok(())
        })
        .unwrap();
        db.update(account, |r| {
            assert!(r.dispatch(1, false).is_empty());
            assert_eq!(r.dispatch(2, true)[0].key, key);
            Ok(())
        })
        .unwrap();
    }
    #[test]
    fn conflicts_only_block_descendants() {
        let mut r = Replica::default();
        let a = r.edit(ticket("a"), vec![]).unwrap();
        r.edit(ticket("b"), vec![a.clone()]).unwrap();
        let c = r.edit(ticket("c"), vec![]).unwrap();
        r.finish(&a, Outcome::Conflict(ticket("a"))).unwrap();
        assert_eq!(r.dispatch(0, true)[0].key, c);
        let k = r.resolve(&a, ticket("a")).unwrap();
        assert_ne!(a, k);
        r.finish(&k, Outcome::Accepted(ticket("a"))).unwrap();
        assert_eq!(r.dispatch(0, true).len(), 2);
        r.restrict(&BTreeSet::new());
        assert!(r.confirmed.is_empty() && r.dispatch(1, true).is_empty());
    }
    #[test]
    fn repeated_page_and_reset_preserve_edits() {
        let mut r = Replica::default();
        r.edit(ticket("draft"), vec![]).unwrap();
        let page = Page {
            protocol: PROTOCOL,
            scope: "p".into(),
            from: String::new(),
            next: "1".into(),
            records: vec![ticket("a")],
            reset: true,
        };
        r.receive("p", page.clone()).unwrap();
        assert!(r.receive("p", page).is_err());
        assert_eq!((r.confirmed.len(), r.pending.len()), (1, 1));
    }
}
