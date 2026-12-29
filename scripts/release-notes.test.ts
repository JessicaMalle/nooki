import { describe, expect, it } from 'vitest';
import {
  buildGitHubReleaseBody,
  bumpSemver,
  versionBaseline,
  computeReleasePlan,
  extractChangelogSection,
  parseConventionalCommit,
  prependChangelog,
} from './release-notes.mjs';

describe('release-notes', () => {
  it('parses conventional commits including scopes and breaking markers', () => {
    expect(parseConventionalCommit('feat(tickets): add kanban board', '', 'abcdef1234')).toEqual({
      type: 'feat',
      scope: 'tickets',
      breaking: false,
      description: 'add kanban board',
      hash: 'abcdef1',
    });

    expect(parseConventionalCommit('fix!: drop legacy schema', '', '1234567')).toEqual({
      type: 'fix',
      scope: null,
      breaking: true,
      description: 'drop legacy schema',
      hash: '1234567',
    });

    expect(
      parseConventionalCommit('refactor(core): rename api', 'BREAKING CHANGE: old API removed', '9999999')
    ).toEqual({
      type: 'refactor',
      scope: 'core',
      breaking: true,
      description: 'rename api',
      hash: '9999999',
    });
  });

  it('computes minor, patch, major, and none bumps accurately', () => {
    const nonePlan = computeReleasePlan('0.7.1', [
      { hash: '1111111', subject: 'docs: update readme' },
      { hash: '2222222', subject: 'ci(release): tweak workflow' },
      { hash: '3333333', subject: 'chore: release v0.7.1' },
    ]);
    expect(nonePlan.shouldRelease).toBe(false);
    expect(nonePlan.bump).toBe('none');
    expect(nonePlan.nextVersion).toBe('0.7.1');

    const patchPlan = computeReleasePlan('0.7.1', [
      { hash: 'aaaaaaa', subject: 'fix(tickets): enforce backlog' },
      { hash: 'bbbbbbb', subject: 'perf(index): cache ast map' },
    ]);
    expect(patchPlan.shouldRelease).toBe(true);
    expect(patchPlan.bump).toBe('patch');
    expect(patchPlan.nextVersion).toBe('0.7.2');
    expect(patchPlan.changelogSection).toContain('### Fixed');
    expect(patchPlan.changelogSection).toContain('- **tickets**: enforce backlog (aaaaaaa)');
    expect(patchPlan.changelogSection).toContain('### Performance & Improvements');

    const minorPlan = computeReleasePlan('0.7.1', [
      { hash: 'ccccccc', subject: 'feat(kanban): add sprint velocity' },
      { hash: 'ddddddd', subject: 'fix(ui): align header' },
    ]);
    expect(minorPlan.bump).toBe('minor');
    expect(minorPlan.nextVersion).toBe('0.8.0');
    expect(minorPlan.changelogSection).toContain('### Added');
    expect(minorPlan.changelogSection).toContain('### Fixed');

    const majorPlan = computeReleasePlan('0.7.1', [
      { hash: 'eeeeeee', subject: 'feat!: new config format' },
    ]);
    expect(majorPlan.bump).toBe('major');
    expect(majorPlan.nextVersion).toBe('1.0.0');
    expect(majorPlan.changelogSection).toContain('### Breaking Changes');
  });

  it('prepends changelog idempotently above the previous release', () => {
    const initial = [
      '# Changelog',
      '',
      'All notable changes.',
      '',
      '## [0.7.1] - 2026-12-28',
      '',
      '### Changed',
      '- Old change',
      '',
    ].join('\n');

    const updated = prependChangelog(initial, '0.7.2', '2026-12-29', '### Fixed\n- New fix (abc1234)');
    expect(updated.indexOf('## [0.7.2] - 2026-12-29')).toBeGreaterThan(-1);
    expect(updated.indexOf('## [0.7.2] - 2026-12-29')).toBeLessThan(
      updated.indexOf('## [0.7.1] - 2026-12-28')
    );

    // Calling again is a no-op
    expect(prependChangelog(updated, '0.7.2', '2026-12-29', '### Fixed\n- Duplicate')).toBe(updated);
  });

  it('extracts changelog sections and builds GitHub release body', () => {
    const changelog = [
      '# Changelog',
      '',
      '## [0.7.2] - 2026-12-29',
      '',
      '### Fixed',
      '- **tickets**: prevent duplicate locks (abc1234)',
      '',
      '## [0.7.1] - 2026-12-28',
      '',
      '### Changed',
      '- Enforced backlog',
      '',
    ].join('\n');

    const section = extractChangelogSection(changelog, '0.7.2');
    expect(section).toBe('### Fixed\n- **tickets**: prevent duplicate locks (abc1234)');
    expect(section).not.toContain('0.7.1');

    const body = buildGitHubReleaseBody('0.7.2', section);
    expect(body).toContain('## Nooki v0.7.2');
    expect(body).toContain('prevent duplicate locks');
    expect(body).toContain('macOS (Apple Silicon)');
    expect(body).toContain('Windows (x64)');
    expect(body).toContain('Linux (x64)');
  });

  it('bumps semver cleanly', () => {
    expect(bumpSemver('0.7.1', 'patch')).toBe('0.7.2');
    expect(bumpSemver('0.7.1', 'minor')).toBe('0.8.0');
    expect(bumpSemver('0.7.1', 'major')).toBe('1.0.0');
  });
});

it('continues from an automatic release tag without rewriting main', () => {
  expect(versionBaseline('0.7.2', 'v0.7.10')).toBe('0.7.10');
  expect(versionBaseline('0.8.0', 'v0.7.10')).toBe('0.8.0');
  expect(versionBaseline('0.7.2', '')).toBe('0.7.2');
});
