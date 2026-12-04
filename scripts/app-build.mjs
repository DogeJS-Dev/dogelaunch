// npm run app:build: type-checks the web app, bundles it to ONE ES module and writes the page files.
//
// Output folder: DOGELAUNCH_OUT if set; else the DogeJS website folder when this package sits in the DogeJS workspace
// (../../../dogejs/site/os/dogelaunch); else dist/os/dogelaunch in this repository, with site-assets/ copied to dist/
// so the page finds its pictures. Files:
//   dogelaunch/index.html, app.css, app.js (bundle), config.js (only written when missing: it holds the site owner's
//   park and deployBlock, so a rebuild never overwrites it), and ../dogeswap/index.html (a redirect to #swap).
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { PKG } from './tools.mjs';

const workspaceSite = join(PKG, '..', '..', '..', 'dogejs', 'site');
// the workspace: this package is packages/os of the DogeJS monorepo, next to the website folder
const inWorkspace = basename(dirname(PKG)) === 'packages' && existsSync(join(PKG, '..', '..', 'shared')) && existsSync(workspaceSite);
const standalone = !process.env.DOGELAUNCH_OUT && !inWorkspace;
const out = resolve(process.env.DOGELAUNCH_OUT || (standalone ? join(PKG, 'dist', 'os', 'dogelaunch') : join(workspaceSite, 'os', 'dogelaunch')));
const swapDir = join(out, '..', 'dogeswap');
mkdirSync(out, { recursive: true });
mkdirSync(swapDir, { recursive: true });

if (!process.argv.includes('--no-check')) execFileSync('npx', ['tsc', '--noEmit', '-p', join(PKG, 'app', 'tsconfig.json')], { stdio: 'inherit', cwd: PKG });

// viem/accounts re-exports every BIP-39 wordlist; the app only ever uses English. The others (about 230 KB) become
// empty stubs so they are not shipped.
const onlyEnglish = {
  name: 'only-english-wordlist',
  setup(b) {
    b.onResolve({ filter: /^@scure\/bip39\/wordlists\// }, (a) => (a.path.endsWith('/english') ? undefined : { path: a.path, namespace: 'stub-wordlist' }));
    b.onLoad({ filter: /.*/, namespace: 'stub-wordlist' }, () => ({ contents: 'export const wordlist = [];', loader: 'js' }));
  },
};

await build({
  plugins: [onlyEnglish],
  entryPoints: [join(PKG, 'app', 'main.ts')],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  logLevel: 'error',
  outfile: join(out, 'app.js'),
  define: { 'process.env.NODE_ENV': '"production"' },
});

const page = join(PKG, 'app', 'page');
copyFileSync(join(page, 'index.html'), join(out, 'index.html'));
copyFileSync(join(page, 'app.css'), join(out, 'app.css'));
if (!existsSync(join(out, 'config.js'))) copyFileSync(join(page, 'config.js'), join(out, 'config.js'));
copyFileSync(join(page, 'dogeswap.html'), join(swapDir, 'index.html'));
if (standalone && existsSync(join(PKG, 'site-assets'))) cpSync(join(PKG, 'site-assets'), join(PKG, 'dist'), { recursive: true });

const kb = (f) => (statSync(join(out, f)).size / 1024).toFixed(1) + ' KB';
console.log(`DogeLaunch built into ${out}: app.js ${kb('app.js')}, app.css ${kb('app.css')}`);
