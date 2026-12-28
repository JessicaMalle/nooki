import { describe, expect, it } from 'vitest';
import {
  buildBreadcrumbs,
  classifyEntry,
  dirnamePosix,
  formatBytes,
  formatOctalMode,
  formatSymbolicFromOctal,
  joinPosix,
  normalizePosixPath,
  parseOctalMode,
  sortEntries,
} from '@/components/ssh/sshFormat';
import type { RemoteDirEntry } from '@/types';

const makeEntry = (overrides: Partial<RemoteDirEntry>): RemoteDirEntry => ({
  name: 'file.txt',
  path: '/file.txt',
  kind: 'file',
  symlink_is_dir: false,
  symlink_target: null,
  size: 10,
  modified_at: 100,
  permissions_octal: '0644',
  permissions_display: '-rw-r--r--',
  uid: 1000,
  gid: 1000,
  is_hidden: false,
  ...overrides,
});

describe('sshFormat helpers', () => {
  it('normalizes, joins, and derives POSIX parent paths', () => {
    expect(normalizePosixPath('/var/www//html/../app/')).toBe('/var/www/app');
    expect(normalizePosixPath('/')).toBe('/');
    expect(joinPosix('/var/www', 'nginx.conf')).toBe('/var/www/nginx.conf');
    expect(joinPosix('/', 'etc')).toBe('/etc');
    expect(dirnamePosix('/var/www/app')).toBe('/var/www');
    expect(dirnamePosix('/etc')).toBe('/');
    expect(dirnamePosix('/')).toBe('/');
  });

  it('builds clickable breadcrumbs for nested paths', () => {
    expect(buildBreadcrumbs('/var/log/nginx')).toEqual([
      { label: '/', path: '/' },
      { label: 'var', path: '/var' },
      { label: 'log', path: '/var/log' },
      { label: 'nginx', path: '/var/log/nginx' },
    ]);
  });

  it('formats byte sizes and POSIX permissions', () => {
    expect(formatBytes(512)).toBe('512 o');
    expect(formatBytes(2048)).toBe('2.0 Ko');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 Mo');
    expect(parseOctalMode('755')).toBe(0o755);
    expect(parseOctalMode('999')).toBeNull();
    expect(formatOctalMode(0o755)).toBe('0755');
    expect(formatSymbolicFromOctal(0o755)).toBe('rwxr-xr-x');
  });

  it('sorts directories before files across sort columns', () => {
    const entries = [
      makeEntry({ name: 'alpha.txt', size: 1000 }),
      makeEntry({ name: 'zeta', kind: 'dir', size: 0 }),
      makeEntry({ name: 'beta.txt', size: 5 }),
    ];
    expect(sortEntries(entries, 'size', 'asc').map((e) => e.name)).toEqual([
      'zeta',
      'beta.txt',
      'alpha.txt',
    ]);
    expect(sortEntries(entries, 'name', 'desc').map((e) => e.name)).toEqual([
      'zeta',
      'beta.txt',
      'alpha.txt',
    ]);
  });

  it('classifies common file categories accurately', () => {
    expect(classifyEntry(makeEntry({ name: 'README.md' }))).toBe('markdown');
    expect(classifyEntry(makeEntry({ name: 'docker-compose.yml' }))).toBe('config');
    expect(classifyEntry(makeEntry({ name: 'deploy.sh' }))).toBe('script');
    expect(classifyEntry(makeEntry({ name: 'main.rs' }))).toBe('code');
    expect(classifyEntry(makeEntry({ name: 'logo.png' }))).toBe('image');
    expect(classifyEntry(makeEntry({ name: 'backup.tar.gz' }))).toBe('archive');
  });
});
