// Run before packaging, never at application startup.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  existsSync,
  mkdtempSync,
  renameSync,
  writeFileSync,
  rmSync,
  readdirSync,
  readlinkSync,
  unlinkSync,
} from 'node:fs';
import { join } from 'node:path';

const builds = {
  'aarch64-apple-darwin': ['macOS-arm64', '50d3cc0c2370304a137f52083912607b458fd05b2e1fed323379a8d264b5582a'],
  'x86_64-pc-windows-msvc': [
    'windows-x64',
    '1f5d4b9bea63233fdf76edd66b5b9555da12e5ca6769fc5bed2937a7d9bd4725',
  ],
  'x86_64-unknown-linux-gnu': [
    'ubuntu-x64',
    'ec5d29407d0cf0a0cbd00bbd89b79a91a8213c03581893fcc5e3709387c9ca19',
  ],
};
const nativeTargets = {
  'darwin-arm64': 'aarch64-apple-darwin',
  'win32-x64': 'x86_64-pc-windows-msvc',
  'linux-x64': 'x86_64-unknown-linux-gnu',
};
const target =
  process.argv[2] || process.env.NOOKI_BUNDLE_TARGET || nativeTargets[process.platform + '-' + process.arch];
if (!Object.hasOwn(builds, target)) throw Error('Cible Git non prise en charge : ' + target);
const [platform, expected] = builds[target];
const source =
  'https://github.com/desktop/dugite-native/releases/download/v2.56.1-1/dugite-native-v2.56.1-43cd244-' +
  platform +
  '.tar.gz';
const staging = mkdtempSync('src-tauri/.git-stage-');
const destination = 'src-tauri/runtime/bundled-git';
try {
  const response = await fetch(source, { signal: AbortSignal.timeout(180000) });
  if (!response.ok) throw Error('Téléchargement de Git : HTTP ' + response.status);
  const data = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(data).digest('hex') !== expected) throw Error('Archive Git non conforme');
  const archive = join(staging, 'git.tar.gz');
  const dir = join(staging, 'runtime');
  mkdirSync(dir);
  writeFileSync(archive, data);
  execFileSync('tar', ['-xzf', archive, '-C', dir]);
  const windows = platform.startsWith('windows');
  if (!windows) {
    // Tauri follows resource symlinks. Keep Git's multicall entry points without
    // shipping ~145 identical copies of the same executable.
    const core = join(dir, 'libexec/git-core');
    for (const entry of readdirSync(core, { withFileTypes: true })) {
      if (!entry.isSymbolicLink()) continue;
      const path = join(core, entry.name);
      if (readlinkSync(path) !== 'git') continue;
      if (!/^git-[a-z0-9-]+$/.test(entry.name)) throw Error('Unexpected Git alias ' + entry.name);
      unlinkSync(path);
      writeFileSync(path, '#!/bin/sh\nexec "$(dirname "$0")/git" ' + entry.name.slice(4) + ' "$@"\n', {
        mode: 0o755,
      });
    }
  }
  for (const file of windows
    ? ['cmd/git.exe', 'ucrt64/bin/git-remote-https.exe']
    : ['bin/git', 'libexec/git-core/git-remote-https']) {
    if (!existsSync(join(dir, file))) throw Error('Composant Git absent : ' + file);
  }
  writeFileSync(
    join(dir, 'NOOKI-SOURCE.txt'),
    source + '\nSHA256 ' + expected + '\nhttps://github.com/desktop/dugite-native/tree/v2.56.1-1\n'
  );
  if (existsSync(destination)) {
    if (!existsSync(join(destination, 'NOOKI-SOURCE.txt'))) throw Error('Dossier Git non géré');
    renameSync(destination, join(staging, 'previous'));
  }
  try {
    renameSync(dir, destination);
  } catch (e) {
    if (existsSync(join(staging, 'previous'))) renameSync(join(staging, 'previous'), destination);
    throw e;
  }
} finally {
  rmSync(staging, { recursive: true, force: true });
}
