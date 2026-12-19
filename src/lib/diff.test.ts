import { describe, expect, it } from 'vitest';
import { computeLineDiff } from './diff';

describe('computeLineDiff', () => {
  it('keeps a precise diff for small documents', () => {
    expect(computeLineDiff('one\ntwo', 'one\nchanged')).toEqual([
      { type: 'same', text: 'one' },
      { type: 'del', text: 'two' },
      { type: 'add', text: 'changed' },
    ]);
  });

  it('preserves context instead of replacing large documents wholesale', () => {
    const before = Array.from({ length: 600 }, (_, index) => `line ${index}`);
    const after = [...before];
    after[200] = 'changed';

    const diff = computeLineDiff(before.join('\n'), after.join('\n'));
    expect(diff.filter((line) => line.type === 'same').length).toBeGreaterThan(590);
    expect(diff).toContainEqual({ type: 'del', text: 'line 200' });
    expect(diff).toContainEqual({ type: 'add', text: 'changed' });
  });

  it('handles identical large documents without quadratic work', () => {
    const content = Array.from({ length: 600 }, (_, index) => `line ${index}`).join('\n');
    const diff = computeLineDiff(content, content);
    expect(diff).toHaveLength(600);
    expect(diff.every((line) => line.type === 'same')).toBe(true);
  });
});
