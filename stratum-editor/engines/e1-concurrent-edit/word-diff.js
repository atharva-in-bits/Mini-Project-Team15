// Word-level LCS diff for history word counts and the diff viewer.
// diffWords(a, b) -> [{ t: 'eq' | 'add' | 'del', s }]

const tokenize = (text) => text.match(/\s+|[^\s]+/g) || [];

// above this the DP table gets too big; fall back to delete-all/add-all
const MAX_CELLS = 4_000_000;

export function diffWords(a, b) {
  if (a === b) return a ? [{ t: 'eq', s: a }] : [];

  const tokensA = tokenize(a);
  const tokensB = tokenize(b);

  // trim common prefix/suffix to keep the DP small
  let prefix = 0;
  while (prefix < tokensA.length && prefix < tokensB.length && tokensA[prefix] === tokensB[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < tokensA.length - prefix &&
    suffix < tokensB.length - prefix &&
    tokensA[tokensA.length - 1 - suffix] === tokensB[tokensB.length - 1 - suffix]
  ) {
    suffix++;
  }

  const middleA = tokensA.slice(prefix, tokensA.length - suffix);
  const middleB = tokensB.slice(prefix, tokensB.length - suffix);

  const pieces = [];
  const push = (type, text) => {
    if (!text) return;
    const last = pieces[pieces.length - 1];
    if (last && last.t === type) last.s += text;
    else pieces.push({ t: type, s: text });
  };

  push('eq', tokensA.slice(0, prefix).join(''));

  const n = middleA.length;
  const m = middleB.length;

  if (n * m > MAX_CELLS) {
    push('del', middleA.join(''));
    push('add', middleB.join(''));
  } else {
    const width = m + 1;
    const lcs = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * width + j] = middleA[i] === middleB[j]
          ? lcs[(i + 1) * width + j + 1] + 1
          : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
      }
    }

    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (middleA[i] === middleB[j]) {
        push('eq', middleA[i]);
        i++;
        j++;
      } else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) {
        push('del', middleA[i]);
        i++;
      } else {
        push('add', middleB[j]);
        j++;
      }
    }
    while (i < n) push('del', middleA[i++]);
    while (j < m) push('add', middleB[j++]);
  }

  push('eq', tokensA.slice(tokensA.length - suffix).join(''));
  return pieces;
}

const countWords = (text) => (text.match(/[^\s]+/g) || []).length;

export function wordDelta(a, b) {
  let added = 0;
  let removed = 0;
  for (const piece of diffWords(a, b)) {
    if (piece.t === 'add') added += countWords(piece.s);
    else if (piece.t === 'del') removed += countWords(piece.s);
  }
  return { added, removed };
}
