// Find every file in a repo that still mentions a flag.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.venv', 'venv', '__pycache__', 'vendor']);
const TEXT_EXT = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.vue', '.svelte', '.html', '.css',
  '.py', '.go', '.java', '.kt', '.rb', '.php', '.dart', '.swift', '.cs', '.rs',
]);

export function scanRepo(root, flag, { ignore = [] } = {}) {
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const full = join(dir, name);
      const rel = relative(root, full);
      if (ignore.some((p) => rel === p || rel.startsWith(p + '/'))) continue;
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (TEXT_EXT.has(extname(name)) && st.size < 1_000_000) {
        const text = readFileSync(full, 'utf8');
        if (!text.includes(flag)) continue;
        const lines = text.split('\n');
        const refs = [];
        lines.forEach((l, i) => l.includes(flag) && refs.push({ line: i + 1, text: l.trim() }));
        hits.push({ file: rel, refs, marked: text.includes('flagjanitor:') });
      }
    }
  };
  walk(root);
  return hits.sort((a, b) => a.file.localeCompare(b.file));
}
