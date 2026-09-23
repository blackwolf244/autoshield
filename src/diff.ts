import { diffLines } from "diff";

export interface ChangeMetrics {
  changedLines: number;
  totalLines: number;
  ratio: number;
}

function countLines(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  const segments = text.split("\n");
  let n = segments.length;
  // A trailing newline means the last segment is empty and is not a line.
  if (segments[segments.length - 1] === "") {
    n -= 1;
  }
  return Math.max(n, 0);
}

/**
 * Measures how different `formatted` is from `original` in terms of lines.
 *
 * `changedLines` is the larger of the number of lines added and the number of
 * lines removed across all diff hunks. Using the max keeps a pure replacement
 * of N lines counting as N changed lines (not 2N), so the figure and the ratio
 * read intuitively against the file size. It is a conservative heuristic: a
 * reflow that indents a whole file counts essentially every line, which is
 * exactly the case the shield exists to catch.
 */
export function computeChangeMetrics(original: string, formatted: string): ChangeMetrics {
  if (original === formatted) {
    return { changedLines: 0, totalLines: countLines(original), ratio: 0 };
  }
  const totalLines = Math.max(countLines(original), 1);
  const parts = diffLines(original, formatted);
  let addedLines = 0;
  let removedLines = 0;
  for (const part of parts) {
    if (part.added) {
      addedLines += countLines(part.value);
    } else if (part.removed) {
      removedLines += countLines(part.value);
    }
  }
  const changedLines = Math.max(addedLines, removedLines);
  const ratio = Math.min(1, changedLines / totalLines);
  return { changedLines, totalLines, ratio };
}

export interface ThresholdConfig {
  maxChangedLines: number;
  maxChangedRatio: number;
}

/**
 * True when the change is large enough that formatting should be blocked.
 * A check is skipped when its limit is <= 0 (disabled). When both checks are
 * active, blocking on either one blocks the change.
 */
export function shouldBlock(metrics: ChangeMetrics, config: ThresholdConfig): boolean {
  if (config.maxChangedLines > 0 && metrics.changedLines > config.maxChangedLines) {
    return true;
  }
  if (config.maxChangedRatio > 0 && metrics.ratio > config.maxChangedRatio) {
    return true;
  }
  return false;
}