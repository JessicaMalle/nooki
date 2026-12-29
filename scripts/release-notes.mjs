#!/usr/bin/env node
/**
 * Zero-dependency Conventional Commits release planner, CHANGELOG updater,
 * version bumper, and GitHub Release notes generator for Nooki.
 *
 * Usage:
 *   node scripts/release-notes.mjs plan [--bump auto|patch|minor|major] [--version X.Y.Z]
 *   node scripts/release-notes.mjs apply --version X.Y.Z [--date YYYY-MM-DD] [--skip-changelog]
 *   node scripts/release-notes.mjs release-body --version X.Y.Z
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;
const RELEASE_COMMIT_RE = /^chore(?:\([^)]*\))?:\s*release\s+v?\d+\.\d+\.\d+/i;
const CONVENTIONAL_RE =
  /^(?<type>[a-zA-Z]+)(?:\((?<scope>[^)]+)\))?(?<bang>!)?:\s*(?<desc>.+)$/;

const PATCH_TYPES = new Set(['fix', 'perf', 'revert']);
const RELEASE_NOTES_SECTIONS = [
  { key: 'breaking', heading: '### Breaking Changes' },
  { key: 'added', heading: '### Added' },
  { key: 'fixed', heading: '### Fixed' },
  { key: 'improved', heading: '### Performance & Improvements' },
];

export function isValidSemver(version) {
  return SEMVER_RE.test(String(version || '').trim());
}

export function bumpSemver(currentVersion, bump) {
  const match = String(currentVersion).trim().match(SEMVER_RE);
  if (!match) {
    throw new Error(`Invalid semver version: ${currentVersion}`);
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (bump === 'major') return `${major + 1}.0.0`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  if (bump === 'patch') return `${major}.${minor}.${patch + 1}`;
  return `${major}.${minor}.${patch}`;
}

export function parseConventionalCommit(subject, body = '', hash = '') {
  const cleanSubject = String(subject || '').trim();
  const cleanBody = String(body || '').trim();
  const shortHash = String(hash || '').trim().slice(0, 7);

  const breakingInBody = /^BREAKING[ -]CHANGE:/m.test(cleanBody);
  const match = cleanSubject.match(CONVENTIONAL_RE);
  if (!match?.groups) {
    return {
      type: 'other',
      scope: null,
      breaking: breakingInBody,
      description: cleanSubject,
      hash: shortHash,
    };
  }

  return {
    type: match.groups.type.toLowerCase(),
    scope: match.groups.scope ? match.groups.scope.trim() : null,
    breaking: Boolean(match.groups.bang) || breakingInBody,
    description: match.groups.desc.trim(),
    hash: shortHash,
  };
}

function formatBullet(parsed) {
  const prefix = parsed.scope ? `**${parsed.scope}**: ` : '';
  const suffix = parsed.hash ? ` (${parsed.hash})` : '';
  return `- ${prefix}${parsed.description}${suffix}`;
}

export function computeReleasePlan(currentVersion, commits) {
  const parsedCommits = [];
  let hasBreaking = false;
  let hasFeat = false;
  let hasPatch = false;

  for (const commit of commits) {
    const subject = typeof commit === 'string' ? commit : commit.subject;
    const body = typeof commit === 'string' ? '' : commit.body || '';
    const hash = typeof commit === 'string' ? '' : commit.hash || '';
    const trimmed = String(subject || '').trim();
    if (!trimmed) continue;
    if (RELEASE_COMMIT_RE.test(trimmed)) continue;
    if (trimmed.includes('[skip release]')) continue;

    const parsed = parseConventionalCommit(trimmed, body, hash);
    parsedCommits.push(parsed);

    if (parsed.breaking) hasBreaking = true;
    else if (parsed.type === 'feat') hasFeat = true;
    else if (PATCH_TYPES.has(parsed.type)) hasPatch = true;
  }

  let bump = 'none';
  if (hasBreaking) bump = 'major';
  else if (hasFeat) bump = 'minor';
  else if (hasPatch) bump = 'patch';

  const buckets = {
    breaking: [],
    added: [],
    fixed: [],
    improved: [],
  };

  for (const p of parsedCommits) {
    if (p.breaking) {
      buckets.breaking.push(formatBullet(p));
    } else if (p.type === 'feat') {
      buckets.added.push(formatBullet(p));
    } else if (p.type === 'fix' || p.type === 'revert') {
      buckets.fixed.push(formatBullet(p));
    } else if (p.type === 'perf') {
      buckets.improved.push(formatBullet(p));
    }
  }

  const sections = [];
  for (const { key, heading } of RELEASE_NOTES_SECTIONS) {
    if (buckets[key].length > 0) {
      sections.push(`${heading}\n${buckets[key].join('\n')}`);
    }
  }

  const shouldRelease = bump !== 'none';
  const nextVersion = shouldRelease ? bumpSemver(currentVersion, bump) : currentVersion;

  return {
    shouldRelease,
    bump,
    currentVersion,
    nextVersion,
    commitCount: parsedCommits.length,
    changelogSection: sections.join('\n\n'),
  };
}

export function prependChangelog(existingChangelog, version, dateIso, sectionsMarkdown) {
  const cleanVersion = String(version).replace(/^v/, '').trim();
  const escaped = cleanVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const existingHeadingRe = new RegExp(`^## \\[${escaped}\\]`, 'm');
  if (existingHeadingRe.test(existingChangelog)) {
    return existingChangelog;
  }

  const body =
    String(sectionsMarkdown || '').trim() ||
    '### Changed\n- Maintenance and internal updates.';
  const entry = `## [${cleanVersion}] - ${dateIso}\n\n${body}`;

  const firstReleaseIdx = existingChangelog.search(/^## \[/m);
  if (firstReleaseIdx !== -1) {
    const before = existingChangelog.slice(0, firstReleaseIdx).trimEnd();
    const after = existingChangelog.slice(firstReleaseIdx);
    return `${before}\n\n${entry}\n\n${after}`;
  }

  const trimmed = existingChangelog.trimEnd();
  if (!trimmed) {
    return `# Changelog\n\nAll notable changes to **Nooki** will be documented in this file.\n\n${entry}\n`;
  }
  return `${trimmed}\n\n${entry}\n`;
}

export function extractChangelogSection(changelogContent, version) {
  const cleanVersion = String(version).replace(/^v/, '').trim();
  const escaped = cleanVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const startRe = new RegExp(`^## \\[${escaped}\\][^\\n]*\\n`, 'm');
  const match = startRe.exec(changelogContent);
  if (!match) return '';

  const startIdx = match.index + match[0].length;
  const rest = changelogContent.slice(startIdx);
  const nextIdx = rest.search(/^## \[/m);
  const section = nextIdx === -1 ? rest : rest.slice(0, nextIdx);
  return section.trim();
}

export function buildGitHubReleaseBody(version, changelogSection) {
  const cleanVersion = String(version).replace(/^v/, '').trim();
  const notes = String(changelogSection || '').trim();
  const notesBlock = notes ? `${notes}\n\n---\n\n` : '';

  return [
    `## Nooki v${cleanVersion}`,
    '',
    `${notesBlock}- **Mise à jour automatique** : déjà sur Nooki ? L'app te propose la mise à jour directement au lancement (ou via *Paramètres → Général → Vérifier maintenant*).`,
    '- **macOS (Apple Silicon)** : télécharge le `.dmg` et glisse **Nooki.app** dans `/Applications`.',
    '- **Windows (x64)** : télécharge l\'installeur `.exe` (NSIS) ou `.msi`.',
    '- **Linux (x64)** : télécharge l\'`.AppImage` (universel) ou le paquet `.deb` / `.rpm`.',
    '',
  ].join('\n');
}

function runGit(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

// A release-only version commit can live on its tag while main stays protected.
// Restrict the baseline to ancestors of HEAD or a release commit made on one.
function getPrevTag() {
  const tags = runGit(['tag', '--list', 'v*', '--sort=-version:refname']).split('\n');
  for (const tag of tags) {
    if (!/^v\d+\.\d+\.\d+$/.test(tag)) continue;
    const commit = runGit(['rev-parse', tag + '^{commit}']);
    const subject = runGit(['log', '-1', '--pretty=%s', commit]);
    const base = subject === 'chore: release ' + tag ? commit + '^' : commit;
    try {
      runGit(['merge-base', '--is-ancestor', base, 'HEAD']);
      return tag;
    } catch {
      // Ignore versions from unrelated branches.
    }
  }
  return '';
}

export function versionBaseline(source, tag) {
  const previous = tag.replace(/^v/, '');
  if (!isValidSemver(previous)) return source;
  const parts = source.split('.').map(Number);
  for (const [i, component] of previous.split('.').map(Number).entries()) {
    if (component !== parts[i]) return component > parts[i] ? previous : source;
  }
  return source;
}

function getHeadTags() {
  try {
    const raw = runGit(['tag', '--points-at', 'HEAD', '--list', 'v*']);
    return raw ? raw.split('\n').map((s) => s.trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function getCommitsSince(prevTag) {
  const range = prevTag ? `${prevTag}..HEAD` : 'HEAD';
  const recSep = '\x1e';
  const fieldSep = '\x1f';
  const raw = runGit([
    'log',
    range,
    '--no-merges',
    `--pretty=format:%h${fieldSep}%s${fieldSep}%b${recSep}`,
  ]);
  if (!raw) return [];
  return raw
    .split(recSep)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const [hash = '', subject = '', body = ''] = chunk.split(fieldSep);
      return { hash: hash.trim(), subject: subject.trim(), body: body.trim() };
    });
}

function readCurrentPackageVersion(repoRoot = process.cwd()) {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  return String(pkg.version);
}

function applyVersionFiles(version, { dateIso, skipChangelog = false, repoRoot = process.cwd() }) {
  const cleanVersion = version.replace(/^v/, '').trim();
  if (!isValidSemver(cleanVersion)) {
    throw new Error(`Invalid semver version: ${version}`);
  }

  for (const rel of ['package.json', 'src-tauri/tauri.conf.json']) {
    const abs = path.join(repoRoot, rel);
    const data = JSON.parse(fs.readFileSync(abs, 'utf8'));
    data.version = cleanVersion;
    fs.writeFileSync(abs, `${JSON.stringify(data, null, 2)}\n`);
  }

  const lockPath = path.join(repoRoot, 'package-lock.json');
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    lock.version = cleanVersion;
    if (lock.packages && lock.packages['']) {
      lock.packages[''].version = cleanVersion;
    }
    fs.writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
  }

  for (const rel of ['src-tauri/Cargo.toml', 'crates/docnook-cli/Cargo.toml']) {
    const abs = path.join(repoRoot, rel);
    const raw = fs.readFileSync(abs, 'utf8');
    const next = raw.replace(/^version = "[^"]+"/m, `version = "${cleanVersion}"`);
    fs.writeFileSync(abs, next);
  }

  const readmePath = path.join(repoRoot, 'README.md');
  if (fs.existsSync(readmePath)) {
    const readme = fs.readFileSync(readmePath, 'utf8');
    const updatedReadme = readme.replace(
      /https:\/\/badgen\.net\/badge\/release\/v[^/]+\/blue/g,
      `https://badgen.net/badge/release/v${cleanVersion}/blue`
    );
    fs.writeFileSync(readmePath, updatedReadme);
  }

  let changelogUpdated = false;
  if (!skipChangelog) {
    const changelogPath = path.join(repoRoot, 'CHANGELOG.md');
    let existing = fs.existsSync(changelogPath)
      ? fs.readFileSync(changelogPath, 'utf8')
      : '# Changelog\n\nAll notable changes to **Nooki** will be documented in this file.\n';
    const prevTag = getPrevTag();
    if (prevTag && !extractChangelogSection(existing, prevTag)) {
      const prior = runGit(['show', prevTag + ':CHANGELOG.md']);
      const history = prior.match(/^## \[.*$/ms)?.[0];
      if (history) existing = existing.split(/^## \[/m)[0] + history + '\n';
    }
    const commits = getCommitsSince(prevTag);
    const plan = computeReleasePlan(readCurrentPackageVersion(repoRoot), commits);
    const section = plan.changelogSection || '### Changed\n- Maintenance and internal updates.';
    const updated = prependChangelog(existing, cleanVersion, dateIso, section);
    if (updated !== existing) {
      fs.writeFileSync(changelogPath, updated);
      changelogUpdated = true;
    }
  }

  return { version: cleanVersion, changelogUpdated };
}

function parseArgValue(args, flag) {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return '';
  return args[idx + 1];
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === 'plan') {
    const overrideBump = parseArgValue(rest, '--bump') || 'auto';
    const overrideVersion = parseArgValue(rest, '--version').replace(/^v/, '').trim();
    const currentVersion = versionBaseline(readCurrentPackageVersion(), getPrevTag());
    const headSubject = runGit(['log', '-1', '--pretty=%s']);
    const headTags = getHeadTags();
    const prevTag = getPrevTag();
    const commits = getCommitsSince(prevTag);
    const autoPlan = computeReleasePlan(currentVersion, commits);

    let shouldRelease = autoPlan.shouldRelease;
    let bump = autoPlan.bump;
    let nextVersion = autoPlan.nextVersion;
    let reason = shouldRelease ? `Detected ${bump} bump from commits` : 'No releasable commits';

    if (overrideVersion) {
      if (!isValidSemver(overrideVersion)) {
        throw new Error(`Invalid semver version: ${overrideVersion}`);
      }
      shouldRelease = true;
      bump = 'custom';
      nextVersion = overrideVersion;
      reason = 'Explicit version override';
    } else if (overrideBump !== 'auto') {
      shouldRelease = true;
      bump = overrideBump;
      nextVersion = bumpSemver(currentVersion, overrideBump);
      reason = `Manual ${overrideBump} bump`;
    } else {
      if (headTags.length > 0) {
        shouldRelease = false;
        reason = `HEAD is already tagged (${headTags.join(', ')})`;
      } else if (RELEASE_COMMIT_RE.test(headSubject)) {
        shouldRelease = false;
        reason = 'HEAD is a release commit';
      } else if (headSubject.includes('[skip release]')) {
        shouldRelease = false;
        reason = 'HEAD contains [skip release]';
      }
    }

    const releaseBody = shouldRelease
      ? buildGitHubReleaseBody(nextVersion, autoPlan.changelogSection)
      : '';

    process.stdout.write(
      `${JSON.stringify(
        {
          shouldRelease,
          reason,
          currentVersion,
          nextVersion,
          bump,
          prevTag,
          commitCount: autoPlan.commitCount,
          changelogSection: autoPlan.changelogSection,
          releaseBody,
        },
        null,
        2
      )}\n`
    );
    return;
  }

  if (cmd === 'apply') {
    const version = parseArgValue(rest, '--version');
    if (!version) {
      throw new Error('Missing required --version <X.Y.Z>');
    }
    const dateIso = parseArgValue(rest, '--date') || new Date().toISOString().slice(0, 10);
    const skipChangelog = rest.includes('--skip-changelog');
    const res = applyVersionFiles(version, { dateIso, skipChangelog });
    process.stdout.write(`${JSON.stringify(res)}\n`);
    return;
  }

  if (cmd === 'release-body') {
    const version = parseArgValue(rest, '--version') || readCurrentPackageVersion();
    const changelogPath = path.join(process.cwd(), 'CHANGELOG.md');
    const changelog = fs.existsSync(changelogPath)
      ? fs.readFileSync(changelogPath, 'utf8')
      : '';
    let section = extractChangelogSection(changelog, version);
    if (!section) {
      const prevTag = getPrevTag();
      const plan = computeReleasePlan(version, getCommitsSince(prevTag));
      section = plan.changelogSection;
    }
    process.stdout.write(buildGitHubReleaseBody(version, section));
    return;
  }

  console.error(
    'Usage: node scripts/release-notes.mjs <plan|apply|release-body> [options]'
  );
  process.exit(1);
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main(process.argv.slice(2));
}
