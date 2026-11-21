// Adds each exported page's script-hash Content-Security-Policy (see scripts/csp-lib.mjs). Runs after `next build`.
// Usage: node scripts/add-csp-hashes.mjs [outDir]   (default: out)
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { withCspMeta, inlineScriptHashes } from './csp-lib.mjs';

const root = resolve(process.argv[2] ?? 'out');
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.html')) files.push(p);
  }
};
walk(root);
if (files.length === 0) throw new Error(`no .html files under ${root}; run next build first`);

let scripts = 0;
for (const f of files) {
  const html = readFileSync(f, 'utf8');
  scripts += inlineScriptHashes(html).length;
  writeFileSync(f, withCspMeta(html));
}
console.log(`[csp] ${files.length} pages now carry a script-hash policy (${scripts} inline script hashes)`);
