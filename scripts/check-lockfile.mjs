// Fails if package-lock.json contains "git+ssh". npm rewrites GitHub git
// dependencies to git+ssh whenever it regenerates the lockfile, even when
// package.json says git+https; the HTTPS form is what lets `npm ci` install
// without SSH keys (e.g. on Render). See docs/DEPLOY.md.
import { readFileSync } from 'node:fs';

const lines = readFileSync('package-lock.json', 'utf8').split('\n');
const hits = lines
  .map((line, i) => [i + 1, line.trim()])
  .filter(([, line]) => line.includes('git+ssh'));

if (hits.length) {
  console.error('package-lock.json contains git+ssh URLs:');
  for (const [n, line] of hits) console.error(`  ${n}: ${line}`);
  console.error(
    "\nFix: sed -i.bak 's#git+ssh://git@github.com/#git+https://github.com/#g' package-lock.json && rm package-lock.json.bak",
  );
  process.exit(1);
}
