import { describe, expect, it } from 'vitest';
import { nextLineDirtyState } from '@/components/ssh/sshTerminalLine';

describe('nextLineDirtyState', () => {
  it('marks the line dirty while a command is being typed', () => {
    expect(nextLineDirtyState(false, 'rm -rf ')).toBe(true);
  });

  it('resets on Enter, Ctrl-C and Ctrl-U', () => {
    expect(nextLineDirtyState(true, '\r')).toBe(false);
    expect(nextLineDirtyState(true, '\x03')).toBe(false);
    expect(nextLineDirtyState(true, '\x15')).toBe(false);
  });

  it('uses the last relevant character of a chunk', () => {
    expect(nextLineDirtyState(false, 'ls\rcd ')).toBe(true);
    expect(nextLineDirtyState(false, 'ls -la\r')).toBe(false);
  });
});
