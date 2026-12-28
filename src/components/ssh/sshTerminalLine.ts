/**
 * Returns whether the shell input line is "dirty" (user typed characters that
 * were not yet submitted) after `data` was sent. Enter, Ctrl-C and Ctrl-U reset
 * the line; anything else marks it dirty. Used to avoid injecting an automatic
 * `cd` into a half-typed command (e.g. `rm -rf ` + path + Enter).
 */
export function nextLineDirtyState(previous: boolean, data: string): boolean {
  let dirty = previous;
  for (const ch of data) {
    if (ch === '\r' || ch === '\n' || ch === '\x03' || ch === '\x15') {
      dirty = false;
    } else {
      dirty = true;
    }
  }
  return dirty;
}
