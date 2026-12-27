import { useCallback, useEffect, useRef, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';

export type UpdaterStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'error';

export interface AppUpdaterState {
  currentVersion: string;
  status: UpdaterStatus;
  availableVersion: string | null;
  releaseNotes: string | null;
  releaseDate: string | null;
  progressPct: number | null;
  downloadedBytes: number;
  totalBytes: number | null;
  error: string | null;
  dismissed: boolean;
  checkForUpdates: (silent?: boolean) => Promise<void>;
  installUpdate: () => Promise<void>;
  dismissBanner: () => void;
}

function formatUpdaterError(raw: unknown): string {
  const msg = String(raw);
  if (/404|not found|No release/i.test(msg)) {
    return "Aucune release publiée sur GitHub pour l'instant (JessicaMalle/nooki).";
  }
  if (/network|dns|timeout|connect|offline|fetch/i.test(msg)) {
    return 'Impossible de contacter GitHub (vérifie ta connexion Internet).';
  }
  if (/signature|minisign|verify/i.test(msg)) {
    return 'Signature cryptographique de la mise à jour invalide — installation bloquée par sécurité.';
  }
  return `Vérification impossible : ${msg}`;
}

export function useAppUpdater(enabled = true): AppUpdaterState {
  const [currentVersion, setCurrentVersion] = useState('0.2.0');
  const [status, setStatus] = useState<UpdaterStatus>('idle');
  const [availableVersion, setAvailableVersion] = useState<string | null>(null);
  const [releaseNotes, setReleaseNotes] = useState<string | null>(null);
  const [releaseDate, setReleaseDate] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState<number | null>(null);
  const [downloadedBytes, setDownloadedBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);

  const pendingUpdateRef = useRef<Update | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    getVersion()
      .then(setCurrentVersion)
      .catch(() => {});
  }, []);

  const checkForUpdates = useCallback(async (silent = false) => {
    if (busyRef.current) return;
    busyRef.current = true;
    if (!silent) {
      setStatus('checking');
      setError(null);
    }
    try {
      const update = await check();
      if (update) {
        pendingUpdateRef.current = update;
        setAvailableVersion(update.version);
        setReleaseNotes(update.body ?? null);
        setReleaseDate(update.date ?? null);
        setStatus('available');
        setDismissed(false);
        setError(null);
      } else {
        pendingUpdateRef.current = null;
        setAvailableVersion(null);
        setReleaseNotes(null);
        setReleaseDate(null);
        if (!silent) {
          setStatus('up-to-date');
        } else {
          setStatus('idle');
        }
      }
    } catch (err) {
      if (!silent) {
        setStatus('error');
        setError(formatUpdaterError(err));
      }
    } finally {
      busyRef.current = false;
    }
  }, []);

  // Quiet background check 4 seconds after launch (never disturbs user if offline or pre-release)
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(() => {
      void checkForUpdates(true);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [enabled, checkForUpdates]);

  const installUpdate = useCallback(async () => {
    const update = pendingUpdateRef.current;
    if (!update || busyRef.current) return;
    busyRef.current = true;
    setStatus('downloading');
    setError(null);
    setDownloadedBytes(0);
    setTotalBytes(null);
    setProgressPct(0);

    let downloaded = 0;
    let total: number | null = null;

    try {
      await update.downloadAndInstall((ev) => {
        if (ev.event === 'Started') {
          total = ev.data.contentLength ?? null;
          setTotalBytes(total);
        } else if (ev.event === 'Progress') {
          downloaded += ev.data.chunkLength;
          setDownloadedBytes(downloaded);
          if (total && total > 0) {
            setProgressPct(Math.min(100, Math.round((downloaded / total) * 100)));
          }
        } else if (ev.event === 'Finished') {
          setProgressPct(100);
          setStatus('installing');
        }
      });
      setStatus('installing');
      await relaunch();
    } catch (err) {
      setStatus('error');
      setError(formatUpdaterError(err));
    } finally {
      busyRef.current = false;
    }
  }, []);

  const dismissBanner = useCallback(() => {
    setDismissed(true);
  }, []);

  return {
    currentVersion,
    status,
    availableVersion,
    releaseNotes,
    releaseDate,
    progressPct,
    downloadedBytes,
    totalBytes,
    error,
    dismissed,
    checkForUpdates,
    installUpdate,
    dismissBanner,
  };
}
