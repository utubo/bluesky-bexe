export type DiffPartType = 'equal' | 'added' | 'removed' | 'replaced';

export interface DiffPart {
  type: DiffPartType;
  value: string;
}

// Split text into English/alphanumeric words (including hyphens/contractions),
// newlines, horizontal whitespace, or single characters (for Japanese/symbols).
const TOKEN_REGEX = /[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*|\r?\n|[ \t]+|./gu;

export function tokenizeText(text: string): string[] {
  if (!text) return [];
  return text.match(TOKEN_REGEX) ?? [];
}

function mergeAdjacentDiffParts(parts: DiffPart[]): DiffPart[] {
  const merged: DiffPart[] = [];
  for (const part of parts) {
    if (!part.value) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.type === part.type) {
      prev.value += part.value;
    } else {
      merged.push({ ...part });
    }
  }
  return merged;
}

function foldReplacedParts(parts: DiffPart[]): DiffPart[] {
  const result: DiffPart[] = [];
  let idx = 0;

  while (idx < parts.length) {
    const curr = parts[idx];
    const next = parts[idx + 1];

    // Pair adjacent removed + added (or added + removed) into a single replaced part
    if (curr.type === 'removed' && next?.type === 'added') {
      result.push({ type: 'replaced', value: next.value });
      idx += 2;
    } else if (curr.type === 'added' && next?.type === 'removed') {
      result.push({ type: 'replaced', value: curr.value });
      idx += 2;
    } else {
      result.push(curr);
      idx += 1;
    }
  }

  return result;
}

/**
 * Computes a mixed English-word / character-level diff between `oldText` and `newText`.
 */
export function computeTextDiff(oldText: string, newText: string): DiffPart[] {
  const oldTokens = tokenizeText(oldText);
  const newTokens = tokenizeText(newText);

  const m = oldTokens.length;
  const n = newTokens.length;

  // Build LCS table from the end so forward traversal preserves original order
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    Array<number>(n + 1).fill(0)
  );

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (oldTokens[i] === newTokens[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const rawParts: DiffPart[] = [];
  let i = 0;
  let j = 0;

  while (i < m && j < n) {
    if (oldTokens[i] === newTokens[j]) {
      rawParts.push({ type: 'equal', value: oldTokens[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rawParts.push({ type: 'removed', value: oldTokens[i] });
      i++;
    } else {
      rawParts.push({ type: 'added', value: newTokens[j] });
      j++;
    }
  }

  while (i < m) {
    rawParts.push({ type: 'removed', value: oldTokens[i] });
    i++;
  }

  while (j < n) {
    rawParts.push({ type: 'added', value: newTokens[j] });
    j++;
  }

  const merged = mergeAdjacentDiffParts(rawParts);
  return foldReplacedParts(merged);
}
