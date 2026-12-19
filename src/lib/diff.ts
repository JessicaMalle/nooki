export interface DiffLine {
  type: 'same' | 'add' | 'del';
  text: string;
}

function largeFileDiff(a: string[], b: string[]): DiffLine[] {
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const out: DiffLine[] = a
    .slice(0, prefix)
    .map((text): DiffLine => ({ type: 'same', text }));
  out.push(
    ...a
      .slice(prefix, a.length - suffix)
      .map((text): DiffLine => ({ type: 'del', text }))
  );
  out.push(
    ...b
      .slice(prefix, b.length - suffix)
      .map((text): DiffLine => ({ type: 'add', text }))
  );
  out.push(
    ...a
      .slice(a.length - suffix)
      .map((text): DiffLine => ({ type: 'same', text }))
  );
  return out;
}

export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before.replace(/\r\n/g, '\n').split('\n');
  const b = after.replace(/\r\n/g, '\n').split('\n');

  const n = a.length;
  const m = b.length;

  // Keep large diffs linear in memory and preserve their unchanged context.
  if (n * m > 250_000) return largeFileDiff(a, b);

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ type: 'same', text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'del', text: a[i] });
      i++;
    } else {
      out.push({ type: 'add', text: b[j] });
      j++;
    }
  }
  while (i < n) {
    out.push({ type: 'del', text: a[i++] });
  }
  while (j < m) {
    out.push({ type: 'add', text: b[j++] });
  }
  return out;
}
