// Deterministic cleanup with comment markers. No AI, no guessing.
//
// Works in any language: FlagJanitor only looks for the marker text inside a
// line, whatever the comment syntax (//, #, <!-- -->, /* */).
//
//   flagjanitor:if <flag>=<v1>[,<v2>]   keep the block only if the winner is listed
//   flagjanitor:if <flag>!=<v1>[,<v2>]  keep the block only if the winner is NOT listed
//   flagjanitor:remove <flag>           always remove the block (flag plumbing)
//   flagjanitor:end                     closes the nearest open block
//   flagjanitor:delete-file <flag>      the whole file only exists for this flag:
//                                       delete it
//   flagjanitor:file <flag>=<v1>[,<v2>]  the whole file belongs to these variants:
//                                       keep it (marker line removed) if the
//                                       winner is listed, delete it otherwise
//   <code> flagjanitor:replace <flag> -> <new code>
//                                       replace this line with <new code>;
//                                       {winner} is filled in, indentation kept
//
// Marker lines themselves are always removed. Blocks can nest.

const IF_RE = /flagjanitor:if\s+([\w.-]+)\s*(!?=)\s*([\w.,-]+)/;
const REMOVE_RE = /flagjanitor:remove\s+([\w.-]+)/;
const END_RE = /flagjanitor:end\b/;
const REPLACE_RE = /flagjanitor:replace\s+([\w.-]+)\s*->\s*(.*?)\s*(\*\/|-->)?\s*$/;

export class MarkerError extends Error {}

export function hasMarkers(text, flag) {
  return new RegExp(`flagjanitor:(if|remove|replace|delete-file|file)\\s+${escapeRe(flag)}\\b`).test(text);
}

export function deletesFile(text, flag) {
  return new RegExp(`flagjanitor:delete-file\\s+${escapeRe(flag)}\\b`).test(text);
}

// For `flagjanitor:file <flag>=<values>`: does this file survive the winner?
// Returns null when the file has no such marker for this flag.
export function fileVerdict(text, flag, winner) {
  const m = text.match(new RegExp(`flagjanitor:file\\s+${escapeRe(flag)}\\s*(!?=)\\s*([\\w.,-]+)`));
  if (!m) return null;
  const values = m[2].split(',').map((v) => v.trim());
  return m[1] === '=' ? values.includes(winner) : !values.includes(winner);
}

export function applyMarkers(text, flag, winner, file = '<file>') {
  const lines = text.split('\n');
  const out = [];
  // Stack of { flag, keep, line }. Blocks for other flags are kept as-is.
  const stack = [];
  const keeping = () => stack.every((b) => b.keep);
  let changed = false;

  lines.forEach((line, i) => {
    const ln = i + 1;
    const ifM = line.match(IF_RE);
    const rmM = line.match(REMOVE_RE);
    const repM = line.match(REPLACE_RE);

    if (ifM || rmM) {
      const f = (ifM || rmM)[1];
      if (f !== flag) {
        stack.push({ flag: f, keep: true, other: true, line: ln });
        if (keeping()) out.push(line);
        return;
      }
      let keep = false;
      if (ifM) {
        const values = ifM[3].split(',').map((s) => s.trim());
        keep = ifM[2] === '=' ? values.includes(winner) : !values.includes(winner);
      }
      stack.push({ flag: f, keep, line: ln });
      changed = true;
      return; // marker line dropped
    }
    if (new RegExp(`flagjanitor:file\\s+${escapeRe(flag)}\\b`).test(line)) {
      changed = true;
      return; // file-level marker line dropped
    }
    if (END_RE.test(line)) {
      const block = stack.pop();
      if (!block) throw new MarkerError(`${file}:${ln}: flagjanitor:end with no open block`);
      if (block.other) {
        if (keeping()) out.push(line);
      } else changed = true;
      return;
    }
    if (repM && repM[1] === flag) {
      if (keeping()) {
        const indent = line.match(/^\s*/)[0];
        out.push(indent + repM[2].replaceAll('{winner}', winner));
      }
      changed = true;
      return;
    }
    if (keeping()) out.push(line);
  });

  const open = stack.find((b) => !b.other) ?? stack[0];
  if (open) throw new MarkerError(`${file}:${open.line}: block for "${open.flag}" is never closed with flagjanitor:end`);
  return { text: collapseBlankLines(out.join('\n')), changed };
}

// Removing blocks can leave runs of empty lines; keep at most one.
function collapseBlankLines(s) {
  return s.replace(/\n[ \t]*\n([ \t]*\n)+/g, '\n\n');
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
