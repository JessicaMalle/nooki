use std::path::{Component, Path};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use docnook_core::docs::{effective_docs_dir, load_manifest};
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter};

const INTERNAL_WRITE_SUPPRESS_WINDOW: Duration = Duration::from_millis(900);

pub struct DocWatcherState {
    watcher: Mutex<Option<RecommendedWatcher>>,
    last_internal_write: Arc<Mutex<Option<Instant>>>,
}

impl Default for DocWatcherState {
    fn default() -> Self {
        Self {
            watcher: Mutex::new(None),
            last_internal_write: Arc::new(Mutex::new(None)),
        }
    }
}

fn is_ignored(path: &Path) -> bool {
    path.components().any(|component| {
        matches!(
            component,
            Component::Normal(name)
                if name == ".git" || name == "node_modules" || name == "target"
        )
    })
}

fn is_relevant(path: &Path) -> bool {
    if is_ignored(path) {
        return false;
    }
    let is_markdown = path.extension().and_then(|extension| extension.to_str()) == Some("md");
    let is_manifest = path.file_name().and_then(|name| name.to_str()) == Some("docnook.json");
    is_markdown || is_manifest
}

impl DocWatcherState {
    /// Marks a write initiated by DocNook itself so the watcher suppresses self-triggered echoes.
    pub fn mark_internal_write(&self) {
        if let Ok(mut guard) = self.last_internal_write.lock() {
            *guard = Some(Instant::now());
        }
    }

    pub fn watch_repo(
        &self,
        app: AppHandle,
        repo_id: String,
        repo_path: &Path,
    ) -> Result<(), String> {
        let mut guard = self
            .watcher
            .lock()
            .map_err(|_| "Verrou watcher corrompu".to_string())?;

        *guard = None;

        let manifest = load_manifest(repo_path);
        let docs_dir = repo_path.join(effective_docs_dir(manifest.as_ref()));
        let (sender, receiver) = mpsc::channel::<()>();
        let worker_app = app.clone();
        let worker_repo_id = repo_id.clone();
        let suppress_ref = Arc::clone(&self.last_internal_write);

        // Emit once after a quiet period, including the final event in a burst.
        thread::spawn(move || {
            while receiver.recv().is_ok() {
                loop {
                    match receiver.recv_timeout(Duration::from_millis(650)) {
                        Ok(()) => continue,
                        Err(mpsc::RecvTimeoutError::Timeout) => {
                            let is_self_echo = suppress_ref
                                .lock()
                                .ok()
                                .and_then(|g| *g)
                                .map(|ts| ts.elapsed() < INTERNAL_WRITE_SUPPRESS_WINDOW)
                                .unwrap_or(false);
                            if !is_self_echo {
                                let _ = worker_app.emit("docs-changed", &worker_repo_id);
                            }
                            break;
                        }
                        Err(mpsc::RecvTimeoutError::Disconnected) => return,
                    }
                }
            }
        });

        let mut watcher =
            notify::recommended_watcher(move |res: Result<Event, notify::Error>| match res {
                Ok(event) => {
                    if event.paths.iter().any(|path| is_relevant(path)) {
                        let _ = sender.send(());
                    }
                }
                Err(error) => eprintln!("Erreur du watcher DocNook: {error}"),
            })
            .map_err(|e| format!("Impossible d'initialiser le watcher: {e}"))?;

        watcher
            .watch(repo_path, RecursiveMode::NonRecursive)
            .map_err(|e| format!("Impossible de surveiller la racine du dépôt: {e}"))?;
        if docs_dir.is_dir() {
            watcher
                .watch(&docs_dir, RecursiveMode::Recursive)
                .map_err(|e| {
                    format!("Impossible de surveiller le dossier de documentation: {e}")
                })?;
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

#[cfg(test)]
mod tests {
    use super::{is_ignored, is_relevant};
    use std::path::Path;

    #[test]
    fn filters_git_and_generated_directories() {
        assert!(!is_relevant(Path::new("docs/.git/config.md")));
        assert!(!is_relevant(Path::new("docs/node_modules/pkg/index.md")));
        assert!(!is_relevant(Path::new("target/doc.md")));
        assert!(is_ignored(Path::new("src/.git/config")));
    }

    #[test]
    fn accepts_markdown_and_manifest_only() {
        assert!(is_relevant(Path::new("docs/guide.md")));
        assert!(is_relevant(Path::new("docs/docnook.json")));
        assert!(!is_relevant(Path::new("docs/image.png")));
        assert!(!is_relevant(Path::new("src/main.rs")));
    }
}
