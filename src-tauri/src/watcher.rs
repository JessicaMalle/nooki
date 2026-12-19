use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter};

pub struct DocWatcherState {
    watcher: Mutex<Option<RecommendedWatcher>>,
}

impl Default for DocWatcherState {
    fn default() -> Self {
        Self {
            watcher: Mutex::new(None),
        }
    }
}

impl DocWatcherState {
    pub fn watch_repo(&self, app: AppHandle, repo_id: String, repo_path: &Path) -> Result<(), String> {
        let mut guard = self
            .watcher
            .lock()
            .map_err(|_| "Verrou watcher corrompu".to_string())?;

        // Drop previous watcher
        *guard = None;

        let last_emit = Arc::new(Mutex::new(Instant::now() - Duration::from_secs(5)));
        let emit_repo_id = repo_id.clone();

        let mut watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
            let Ok(ev) = res else {
                return;
            };
            let relevant = ev.paths.iter().any(|p| {
                let s = p.to_string_lossy();
                if s.contains("/.git/") || s.contains("/node_modules/") || s.contains("/target/") {
                    return false;
                }
                s.ends_with(".md") || s.ends_with("docnook.json")
            });
            if !relevant {
                return;
            }
            if let Ok(mut last) = last_emit.lock() {
                if last.elapsed() < Duration::from_millis(650) {
                    return;
                }
                *last = Instant::now();
            }
            let _ = app.emit("docs-changed", &emit_repo_id);
        })
        .map_err(|e| format!("Impossible d'initialiser le watcher: {e}"))?;

        // Watch root non-recursively (for README/CHANGELOG/SECURITY) + docs/ recursively
        let _ = watcher.watch(repo_path, RecursiveMode::NonRecursive);
        let docs_dir = repo_path.join("docs");
        if docs_dir.is_dir() {
            let _ = watcher.watch(&docs_dir, RecursiveMode::Recursive);
        }

        *guard = Some(watcher);
        Ok(())
    }

    pub fn stop(&self) {
        if let Ok(mut guard) = self.watcher.lock() {
            *guard = None;
        }
    }
}
