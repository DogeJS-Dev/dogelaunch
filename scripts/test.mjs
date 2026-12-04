// npm test: runs the contract tests with forge (or skips them, exit 0, when the tools are not installed), then the web
// app's unit tests (vitest, no network).
//
// Without arguments the output is one summary line per part when everything passes (the full output when something
// fails). With arguments they go to forge only and its output is shown as is, e.g.
// `npm test -- --match-contract Park -vvv`. Deeper fuzzing: npm run test:deep. App tests only: npm run app:test.
import { spawnSync } from 'node:child_process';
import { findTools, forgeEnv, PKG } from './tools.mjs';

/** The app's vitest run: one line when it passes, the full output when it does not. */
function appTests() {
  const r = spawnSync('npx', ['vitest', 'run'], { cwd: PKG, encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' } });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const files = out.match(/Test Files\s+(\d+) passed/);
  const tests = out.match(/Tests\s+(\d+) passed \((\d+)\)/);
  if (r.status !== 0 || !files || !tests || tests[1] !== tests[2]) {
    process.stdout.write(out);
    process.exit(r.status || 1);
  }
  console.log(`dogelaunch: ${tests[1]} app tests passed in ${files[1]} files`);
}

const tools = findTools();
const args = process.argv.slice(2);
if (!tools) {
  console.log('dogelaunch: skipped contract tests (forge/solc 0.8.30 not found; see scripts/setup.sh)');
  if (args.length === 0) appTests();
  process.exit(0);
}
const env = forgeEnv(tools);
if (args.length > 0) {
  const r = spawnSync(tools.forge, ['test', ...args], { cwd: PKG, env, stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

const r = spawnSync(tools.forge, ['test'], { cwd: PKG, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
const total = out.match(/Ran (\d+) test suites? .*?: (\d+) tests passed, (\d+) failed, (\d+) skipped/);
if (r.status !== 0 || !total || total[3] !== '0') {
  process.stdout.write(out);
  process.exit(r.status || 1);
}
const fuzz = out.match(/\(runs: (\d+), μ/);
const inv = out.match(/\(runs: (\d+), calls: (\d+), reverts: 0\)/);
const depth = [fuzz && `fuzz ${fuzz[1]} runs`, inv && `invariants ${inv[1]} runs, ${inv[2]} calls each`].filter(Boolean);
console.log(`dogelaunch: ${total[2]} contract tests passed in ${total[1]} suites (${depth.join('; ')}), profile ${process.env.FOUNDRY_PROFILE || 'default'}`);
appTests();
