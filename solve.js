// Sakura Diff — a fast drop-in replacement for makefun-diff 1.0.0.
//
// run(input) returns, for input { old, new }, exactly the patch string
// makefun-diff 1.0.0 returns, byte for byte, on every input:
//
//   - a text is cut into lines after every "\n" (the only separator; a "\r"
//     belongs to its line), and a trailing line without "\n" is a line too;
//     two lines are equal only as whole code units, newline included;
//   - the edit script keeps the common prefix of lines, then the common
//     suffix of what is left, and between them follows Myers's greedy
//     search: on each diagonal the path that reaches furthest into the old
//     text, a deletion winning a tie against an insertion, no move past
//     either text's end, no edge diagonal pruned, every run of equal lines
//     followed to its end; the first path reaching both ends is the script;
//   - the patch is the header line "makefun-diff/1 old=N new=M hunks=H
//     deleted=D inserted=I", then per hunk "@ os ol ns nl" and one line per
//     covered line ("=", "-", "+"), each change run listing its deletions
//     before its insertions, up to 3 kept lines of context around a run,
//     runs at most 6 kept lines apart sharing a hunk, and a line that ends
//     its text without a newline written with one and followed by "%".
//
// Where it wins its speed: the reference walks its search with a linked
// list of path objects per diagonal and step, allocating as it goes. This
// module interns each text's lines to small integers once, then runs the
// same search over typed arrays — one row of furthest reaches per edit
// count plus one choice byte per cell — and walks the recorded choices
// back to recover the very path the reference's tie-breaks select. No
// state is kept between calls: each run starts cold, as the rules ask.

/** Kept lines of context a hunk shows on each side of a change run. */
const CONTEXT = 3;

/** Run kinds, spelled as the patch spells them. */
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/**
 * A text cut into lines. `parts` is the text split on "\n": every part but
 * the last is a line with its "\n" still to be counted, and the last part
 * is a line without one when it is not empty. `count` is the line count
 * and `bare` says the last line has no "\n".
 */
function splitLines(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const bare = parts[last] !== '';
  return { parts, count: last + (bare ? 1 : 0), bare };
}

/**
 * Both texts' lines as small integer ids in two Int32Arrays, one id per
 * distinct line: equal lines share an id, and a line whose text lacks the
 * trailing "\n" (only ever a text's last line) takes the negated id, so
 * "abc" at a file's end never equals "abc\n" in its middle.
 */
function internLines(oldText, newText) {
  const seen = new Map();
  let nextId = 1;
  const encode = (text) => {
    const ids = new Int32Array(text.count);
    for (let i = 0; i < text.count; i++) {
      const part = text.parts[i];
      let id = seen.get(part);
      if (id === undefined) {
        id = nextId++;
        seen.set(part, id);
      }
      ids[i] = text.bare && i === text.count - 1 ? -id : id;
    }
    return ids;
  };
  return { oldIds: encode(oldText), newIds: encode(newText) };
}

/**
 * The edit runs of the middle section oldIds[a0 .. a0+n) -> newIds[b0 .. b0+m),
 * appended to `runs` as { kind, count } with adjacent runs of a kind merged.
 * The search is Myers's greedy one, choice for choice the reference's; the
 * rows it keeps are what the walk back reads.
 */
function middleRuns(oldIds, a0, n, newIds, b0, m, runs) {
  if (n === 0 && m === 0) return;
  const A = oldIds.subarray(a0, a0 + n);
  const B = newIds.subarray(b0, b0 + m);

  // The d = 0 path: the opening run of equal lines, and already the whole
  // script when it reaches both ends at once.
  let opening = 0;
  while (opening < n && opening < m && A[opening] === B[opening]) opening++;
  if (opening >= n && opening >= m) {
    if (opening > 0) pushRun(runs, KEEP, opening);
    return;
  }

  // One row per edit count d: the furthest old position (last old line
  // consumed, -1 for none, -2 for no path) reached on each diagonal k,
  // and the move that reached it (1 deletion, 2 insertion, 0 no path).
  // Row d has 2d + 1 cells, diagonal k at index k + d.
  const reachRows = [];
  const choiceRows = [];
  {
    const reach0 = new Int32Array(1);
    reach0[0] = opening - 1;
    const choice0 = new Uint8Array(1);
    choice0[0] = 1; // any nonzero byte marks the cell as holding a path
    reachRows.push(reach0);
    choiceRows.push(choice0);
  }

  let winD = -1;
  let winK = 0;
  for (let d = 1; winD < 0; d++) {
    const prevReach = reachRows[d - 1];
    const prevWidth = prevReach.length;
    const reach = new Int32Array(2 * d + 1);
    const choice = new Uint8Array(2 * d + 1);
    for (let k = -d; k <= d; k += 2) {
      // A deletion extends the (d-1)-path on diagonal k-1 by one old line;
      // an insertion extends the one on diagonal k+1 by one new line.
      const delCell = k - 1 + (d - 1);
      const insCell = k + 1 + (d - 1);
      const delPath = delCell >= 0 && delCell < prevWidth ? prevReach[delCell] : -2;
      const insPath = insCell >= 0 && insCell < prevWidth ? prevReach[insCell] : -2;
      const canDelete = delPath !== -2 && delPath + 1 < n;
      const canInsert = insPath !== -2 && insPath - k < m;
      if (!canDelete && !canInsert) {
        reach[k + d] = -2;
        continue;
      }
      // The candidate further into the old text wins; a tie goes to the
      // deletion, exactly as the reference has it.
      let oldPos;
      if ((canDelete ? delPath + 1 : -2) >= (canInsert ? insPath : -2)) {
        choice[k + d] = 1;
        oldPos = delPath + 1;
      } else {
        choice[k + d] = 2;
        oldPos = insPath;
      }
      // Follow the run of equal lines from there as far as it goes.
      let x = oldPos + 1;
      let y = x - k;
      while (x < n && y < m && A[x] === B[y]) {
        x++;
        y++;
      }
      reach[k + d] = x - 1;
      if (x >= n && y >= m) {
        winD = d;
        winK = k;
        break;
      }
    }
    reachRows.push(reach);
    choiceRows.push(choice);
  }

  // Walk the winning path back: at each step the recorded move, preceded
  // (reading backwards) by the equal run that followed it. Steps come out
  // last-first and are reversed into script order.
  const steps = [];
  let d = winD;
  let k = winK;
  let oldPos = reachRows[d][k + d];
  while (d > 0) {
    const prevReach = reachRows[d - 1];
    if (choiceRows[d][k + d] === 1) {
      const before = prevReach[k - 1 + (d - 1)];
      if (oldPos - (before + 1) > 0) steps.push({ kind: KEEP, count: oldPos - (before + 1) });
      steps.push({ kind: DELETE, count: 1 });
      oldPos = before;
      k -= 1;
    } else {
      const before = prevReach[k + 1 + (d - 1)];
      if (oldPos - before > 0) steps.push({ kind: KEEP, count: oldPos - before });
      steps.push({ kind: INSERT, count: 1 });
      oldPos = before;
      k += 1;
    }
    d--;
  }
  if (oldPos + 1 > 0) steps.push({ kind: KEEP, count: oldPos + 1 });
  for (let i = steps.length - 1; i >= 0; i--) pushRun(runs, steps[i].kind, steps[i].count);
}

/** Append one run, growing the previous run instead when the kinds meet. */
function pushRun(runs, kind, count) {
  const last = runs[runs.length - 1];
  if (last !== undefined && last.kind === kind) last.count += count;
  else runs.push({ kind, count });
}

/** One covered line as the patch writes it, "%"-marked when it had no "\n". */
function writtenLine(op, text, index) {
  const part = text.parts[index];
  return index < text.parts.length - 1 ? `${op}${part}\n` : `${op}${part}\n%\n`;
}

/** makefun-diff 1.0.0's patch of input.old into input.new, faster. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('sakura-diff: the input is { old, new }, two strings');
  }
  const oldText = splitLines(input.old);
  const newText = splitLines(input.new);
  const n = oldText.count;
  const m = newText.count;
  const { oldIds, newIds } = internLines(oldText, newText);

  // The common prefix of the lines, then the common suffix of the rest.
  let prefix = 0;
  while (prefix < n && prefix < m && oldIds[prefix] === newIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && oldIds[n - 1 - suffix] === newIds[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  middleRuns(oldIds, prefix, n - prefix - suffix, newIds, prefix, m - prefix - suffix, runs);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each stretch of deletions and insertions between two
  // kept lines, at old line o and new line p, totals kept as they are met.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h === undefined ? undefined : h[h.length - 1];
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(writtenLine(KEEP, oldText, at));
      for (let i = 0; i < c.dels; i++) out.push(writtenLine(DELETE, oldText, c.o + i));
      for (let i = 0; i < c.ins; i++) out.push(writtenLine(INSERT, newText, c.p + i));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(writtenLine(KEEP, oldText, at));
  }
  return out.join('');
}
