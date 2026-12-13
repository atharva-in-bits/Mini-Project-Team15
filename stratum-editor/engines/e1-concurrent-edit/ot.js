// E1: plain-text operational transformation.
//
// An operation is a list of components applied left to right:
//   n > 0   retain n characters
//   n < 0   delete -n characters
//   "s"     insert s
// Ops are kept normalised: no empty components, neighbours of the same kind merged,
// and an insert always placed before an adjacent delete. Jupiter-style OT (same model as ot.js).

const isRetain = (component) => typeof component === 'number' && component > 0;
const isDelete = (component) => typeof component === 'number' && component < 0;
const isInsert = (component) => typeof component === 'string';

class Builder {
  constructor() {
    this.ops = [];
  }

  retain(count) {
    if (count <= 0) return this;
    const last = this.ops[this.ops.length - 1];
    if (isRetain(last)) {
      this.ops[this.ops.length - 1] += count;
    } else {
      this.ops.push(count);
    }
    return this;
  }

  insert(text) {
    if (!text) return this;
    const ops = this.ops;
    const last = ops[ops.length - 1];

    if (isInsert(last)) {
      ops[ops.length - 1] += text;
    } else if (isDelete(last)) {
      // keep the "insert before delete" invariant
      const beforeLast = ops[ops.length - 2];
      if (isInsert(beforeLast)) {
        ops[ops.length - 2] += text;
      } else {
        ops[ops.length] = last;
        ops[ops.length - 2] = text;
      }
    } else {
      ops.push(text);
    }
    return this;
  }

  delete(count) {
    if (count <= 0) return this;
    const last = this.ops[this.ops.length - 1];
    if (isDelete(last)) {
      this.ops[this.ops.length - 1] -= count;
    } else {
      this.ops.push(-count);
    }
    return this;
  }

  done() {
    return this.ops;
  }
}

export function baseLength(op) {
  let length = 0;
  for (const component of op) {
    if (isRetain(component)) length += component;
    else if (isDelete(component)) length -= component;
  }
  return length;
}

export function targetLength(op) {
  let length = 0;
  for (const component of op) {
    if (isRetain(component)) length += component;
    else if (isInsert(component)) length += component.length;
  }
  return length;
}

export function isNoop(op) {
  return op.every(isRetain);
}

export function isValid(op) {
  return Array.isArray(op) && op.every((component) =>
    (typeof component === 'string' && component.length > 0) ||
    (Number.isInteger(component) && component !== 0));
}

export function apply(text, op) {
  if (baseLength(op) !== text.length) {
    throw new Error(`OT apply: base length ${baseLength(op)} != text length ${text.length}`);
  }
  let result = '';
  let cursor = 0;
  for (const component of op) {
    if (isRetain(component)) {
      result += text.slice(cursor, cursor + component);
      cursor += component;
    } else if (isInsert(component)) {
      result += component;
    } else {
      cursor -= component;
    }
  }
  return result;
}

// transform(a, b) -> [a', b'] with apply(apply(S, a), b') === apply(apply(S, b), a').
// On inserts at the same position, a goes first.
export function transform(a, b) {
  if (baseLength(a) !== baseLength(b)) {
    throw new Error('OT transform: both operations must have the same base length');
  }
  const aPrime = new Builder();
  const bPrime = new Builder();
  let indexA = 0;
  let indexB = 0;
  let compA = a[indexA++];
  let compB = b[indexB++];

  while (true) {
    if (compA === undefined && compB === undefined) break;

    if (isInsert(compA)) {
      aPrime.insert(compA);
      bPrime.retain(compA.length);
      compA = a[indexA++];
      continue;
    }
    if (isInsert(compB)) {
      aPrime.retain(compB.length);
      bPrime.insert(compB);
      compB = b[indexB++];
      continue;
    }

    if (compA === undefined || compB === undefined) {
      throw new Error('OT transform: operations too short');
    }

    if (isRetain(compA) && isRetain(compB)) {
      const shared = Math.min(compA, compB);
      aPrime.retain(shared);
      bPrime.retain(shared);
      if (compA > compB) {
        compA -= compB;
        compB = b[indexB++];
      } else if (compA === compB) {
        compA = a[indexA++];
        compB = b[indexB++];
      } else {
        compB -= compA;
        compA = a[indexA++];
      }
    } else if (isDelete(compA) && isDelete(compB)) {
      // both sides deleted the same text
      if (-compA > -compB) {
        compA -= compB;
        compB = b[indexB++];
      } else if (compA === compB) {
        compA = a[indexA++];
        compB = b[indexB++];
      } else {
        compB -= compA;
        compA = a[indexA++];
      }
    } else if (isDelete(compA) && isRetain(compB)) {
      const shared = Math.min(-compA, compB);
      aPrime.delete(shared);
      if (-compA > compB) {
        compA += compB;
        compB = b[indexB++];
      } else if (-compA === compB) {
        compA = a[indexA++];
        compB = b[indexB++];
      } else {
        compB += compA;
        compA = a[indexA++];
      }
    } else if (isRetain(compA) && isDelete(compB)) {
      const shared = Math.min(compA, -compB);
      bPrime.delete(shared);
      if (compA > -compB) {
        compA += compB;
        compB = b[indexB++];
      } else if (compA === -compB) {
        compA = a[indexA++];
        compB = b[indexB++];
      } else {
        compB += compA;
        compA = a[indexA++];
      }
    } else {
      throw new Error('OT transform: unreachable');
    }
  }
  return [aPrime.done(), bPrime.done()];
}

// compose(a, b) -> c with apply(S, c) === apply(apply(S, a), b).
// Used to merge a burst of keystrokes into one op.
export function compose(a, b) {
  if (targetLength(a) !== baseLength(b)) throw new Error('OT compose: length mismatch');
  const result = new Builder();
  let indexA = 0;
  let indexB = 0;
  let compA = a[indexA++];
  let compB = b[indexB++];

  while (true) {
    if (compA === undefined && compB === undefined) break;

    if (isDelete(compA)) {
      result.delete(-compA);
      compA = a[indexA++];
      continue;
    }
    if (isInsert(compB)) {
      result.insert(compB);
      compB = b[indexB++];
      continue;
    }

    if (compA === undefined || compB === undefined) {
      throw new Error('OT compose: operations too short');
    }

    if (isRetain(compA) && isRetain(compB)) {
      if (compA > compB) {
        result.retain(compB);
        compA -= compB;
        compB = b[indexB++];
      } else if (compA === compB) {
        result.retain(compA);
        compA = a[indexA++];
        compB = b[indexB++];
      } else {
        result.retain(compA);
        compB -= compA;
        compA = a[indexA++];
      }
    } else if (isInsert(compA) && isDelete(compB)) {
      // b deletes what a inserted: they cancel out
      if (compA.length > -compB) {
        compA = compA.slice(-compB);
        compB = b[indexB++];
      } else if (compA.length === -compB) {
        compA = a[indexA++];
        compB = b[indexB++];
      } else {
        compB += compA.length;
        compA = a[indexA++];
      }
    } else if (isInsert(compA) && isRetain(compB)) {
      if (compA.length > compB) {
        result.insert(compA.slice(0, compB));
        compA = compA.slice(compB);
        compB = b[indexB++];
      } else if (compA.length === compB) {
        result.insert(compA);
        compA = a[indexA++];
        compB = b[indexB++];
      } else {
        result.insert(compA);
        compB -= compA.length;
        compA = a[indexA++];
      }
    } else if (isRetain(compA) && isDelete(compB)) {
      if (compA > -compB) {
        result.delete(-compB);
        compA += compB;
        compB = b[indexB++];
      } else if (compA === -compB) {
        result.delete(-compB);
        compA = a[indexA++];
        compB = b[indexB++];
      } else {
        result.delete(compA);
        compB += compA;
        compA = a[indexA++];
      }
    } else {
      throw new Error('OT compose: unreachable');
    }
  }
  return result.done();
}

// Map a caret index in the old text to the new text after `op`.
export function transformIndex(index, op) {
  let newIndex = index;
  let remaining = index;
  for (const component of op) {
    if (isRetain(component)) {
      remaining -= component;
    } else if (isInsert(component)) {
      newIndex += component.length;
    } else {
      newIndex -= Math.min(remaining, -component);
      remaining += component;
    }
    if (remaining < 0) break;
  }
  return newIndex;
}

const isHighSurrogate = (code) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code) => code >= 0xdc00 && code <= 0xdfff;

// Op turning oldText into newText (one contiguous change).
// caret = caret position in newText, used to resolve ambiguous edits.
export function fromDiff(oldText, newText, caret) {
  let start = 0;
  const maxStart = Math.min(oldText.length, newText.length);
  while (start < maxStart && oldText[start] === newText[start]) start++;

  let end = 0;
  while (
    end < oldText.length - start &&
    end < newText.length - start &&
    oldText[oldText.length - 1 - end] === newText[newText.length - 1 - end]
  ) {
    end++;
  }

  // for ambiguous diffs (typing "a" into "aa"), line the change up with the caret
  if (typeof caret === 'number') {
    const insertedCount = newText.length - start - end;
    const deletedCount = oldText.length - start - end;

    if (deletedCount === 0 && insertedCount > 0) {
      while (
        start > caret - insertedCount &&
        start > 0 &&
        oldText[start - 1] === newText[newText.length - end - 1]
      ) {
        start--;
        end++;
      }
    } else if (insertedCount === 0 && deletedCount > 0) {
      while (
        start > caret &&
        start > 0 &&
        newText[start - 1] === oldText[oldText.length - end - 1]
      ) {
        start--;
        end++;
      }
    }
  }

  // never split a UTF-16 surrogate pair
  if (start > 0 && isHighSurrogate(oldText.charCodeAt(start - 1))) start--;
  if (end > 0 && isLowSurrogate(oldText.charCodeAt(oldText.length - end))) end--;

  const builder = new Builder();
  builder.retain(start);
  builder.insert(newText.slice(start, newText.length - end));
  builder.delete(oldText.length - start - end);
  builder.retain(end);
  return builder.done();
}
