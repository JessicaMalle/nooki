import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractChangelogSection } from './release-notes.mjs';

// Each runner contributes binaries and signatures. Only the publisher writes latest.json.
export function manifest(version, repo, notes, files, readSignature) {
  if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new Error('Invalid release identity');
  }
  const platforms = {};
  const root = 'Nooki_' + version;
  const dmg = root + '_aarch64.dmg';
  if (!files.includes(dmg)) throw new Error('Missing ' + dmg);
  for (const [file, targets] of [
    [root + '_aarch64.app.tar.gz', ['darwin-aarch64', 'darwin-aarch64-app']],
    [root + '_x64_en-US.msi', ['windows-x86_64', 'windows-x86_64-msi']],
    [root + '_x64-setup.exe', ['windows-x86_64-nsis']],
    [root + '_amd64.AppImage', ['linux-x86_64', 'linux-x86_64-appimage']],
    [root + '_amd64.deb', ['linux-x86_64-deb']],
    ['Nooki-' + version + '-1.x86_64.rpm', ['linux-x86_64-rpm']],
  ]) {
    if (!files.includes(file) || !files.includes(file + '.sig')) throw new Error('Missing signed ' + file);
    const signature = readSignature(file + '.sig').trim();
    if (!signature) throw new Error('Empty signature for ' + file);
    const url = 'https://github.com/' + repo + '/releases/download/v' + version + '/' + file;
    for (const target of targets) platforms[target] = { url, signature };
  }
  return { version, notes, pub_date: new Date().toISOString(), platforms };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  const { VERSION, GITHUB_REPOSITORY } = process.env;
  const notes = extractChangelogSection(readFileSync('CHANGELOG.md', 'utf8'), VERSION);
  const data = manifest(VERSION, GITHUB_REPOSITORY, notes, readdirSync(dir),
    (name) => readFileSync(join(dir, name), 'utf8'));
  writeFileSync(join(dir, 'latest.json'), JSON.stringify(data, null, 2) + '\n');
}
