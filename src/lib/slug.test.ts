import { describe, expect, it } from 'vitest';
import { slugify } from './slug';

describe('slugify', () => {
  it('matches the Rust ASCII mappings', () => {
    expect(slugify('Crème brûlée')).toBe('creme-brulee');
    expect(slugify('Architecture: Vue globale')).toBe('architecture-vue-globale');
  });

  it('does not normalize characters that Rust leaves non-ASCII', () => {
    expect(slugify('AĀB')).toBe('a-b');
    expect(slugify('ÿŸ')).toBe('y');
  });

  it('collapses separators and handles empty slugs', () => {
    expect(slugify('  hello---world  ')).toBe('hello-world');
    expect(slugify('📄')).toBe('untitled');
  });
});
