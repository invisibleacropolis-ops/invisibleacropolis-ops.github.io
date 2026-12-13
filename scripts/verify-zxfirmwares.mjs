// Clean reviewed BlockGUI MVAVE FM-1 Firmware Workbench artifact verifier.
// Enforces exact file boundary, SHA-256 digests, verified WASM/fixture hashes,
// BlockGUI font licenses, and exact Vite pass-through to dist/zxfirmwares.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { posix, resolve } from 'node:path';

const allowed = [
  '.nojekyll',
  'SHA256SUMS',
  'THIRD_PARTY_NOTICES.md',
  'assets/css/workbench.css',
  'assets/favicon.svg',
  'assets/fonts/PressStart2P-OFL.txt',
  'assets/fonts/Silkscreen-OFL.txt',
  'assets/fonts/press_start_2p_regular.ttf',
  'assets/fonts/silkscreen_bold.ttf',
  'assets/fonts/silkscreen_regular.ttf',
  'assets/generated/fm1-emu-LICENSE.txt',
  'assets/generated/fm1-web.json',
  'assets/generated/fm1-web.wasm',
  'assets/generated/os-bringup.bin',
  'assets/js/app.js',
  'assets/js/blockgui-core.js',
  'assets/js/blockgui-ui.js',
  'assets/js/cloud-sync.js',
  'assets/js/emulator-core.js',
  'assets/js/emulator-view.js',
  'assets/js/emulator-worker.js',
  'assets/js/hardware-guide.js',
  'assets/js/markdown.js',
  'assets/js/store.js',
  'assets/vendor/Markdown-LICENSES.txt',
  'assets/vendor/markdown-it.mjs',
  'emulator/index.html',
  'index.html',
  'projects/index.html',
  'workspace/manifest.json',
  'workspace/schema.json',
].sort();

const hash = (b) => createHash('sha256').update(b).digest('hex');

async function verify(root) {
  const found = [];
  async function walk(dir, prefix = '') {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      assert.ok(!e.isSymbolicLink(), 'No symlinks allowed');
      if (e.isDirectory()) await walk(`${dir}/${e.name}`, `${prefix}${e.name}/`);
      else {
        assert.ok(e.isFile());
        found.push(prefix + e.name);
      }
    }
  }
  await walk(root);
  assert.deepEqual(
    found.sort(),
    allowed,
    `${root} must contain only the reviewed ${allowed.length}-file BlockGUI FM-1 workbench artifact`
  );

  const records = (await readFile(`${root}/SHA256SUMS`, 'utf8')).trim().split('\n');
  const seen = [];
  for (const line of records) {
    const m = /^([a-f0-9]{64})  (.+)$/.exec(line);
    assert.ok(m, `Invalid SHA256SUMS line: ${line}`);
    const [, h, n] = m;
    assert.ok(allowed.includes(n) && n !== 'SHA256SUMS', `Unexpected digest target: ${n}`);
    assert.equal(hash(await readFile(`${root}/${n}`)), h, `Digest mismatch: ${n}`);
    seen.push(n);
  }
  assert.deepEqual(seen.sort(), allowed.filter((n) => n !== 'SHA256SUMS'));

  const indexHtml = await readFile(`${root}/index.html`, 'utf8');
  for (const m of indexHtml.matchAll(/<(?:script|link)[^>]+(?:src|href)="([^"]+)"/g)) {
    assert.ok(/^\.\.?\//.test(m[1]), `Relative asset path required: ${m[1]}`);
    assert.ok(allowed.includes(posix.normalize(m[1])), `Asset missing from allowlist: ${m[1]}`);
  }

  const manifest = JSON.parse(await readFile(`${root}/workspace/manifest.json`, 'utf8'));
  assert.equal(manifest.schema, 'ZX-FM1-MANIFEST-1');
  assert.equal(manifest.workbench?.defaultTarget, 'fm1');
  assert.ok(Array.isArray(manifest.projects));

  const wasm = await readFile(`${root}/assets/generated/fm1-web.wasm`);
  const info = JSON.parse(await readFile(`${root}/assets/generated/fm1-web.json`, 'utf8'));
  assert.equal(hash(wasm), info.sha256);
  assert.equal(wasm.length, info.bytes);
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(wasm)), [
    { module: 'env', name: 'fm1_jit_compile', kind: 'function' },
  ]);

  assert.equal(
    hash(await readFile(`${root}/assets/generated/os-bringup.bin`)),
    '14f1fad9337d36a88b89c7b077d6e76ba87bc821056ae76f949565535318e181',
    'Verified original PI32 bring-up fixture only'
  );

  assert.ok((await readFile(`${root}/assets/fonts/Silkscreen-OFL.txt`, 'utf8')).includes('SIL OPEN FONT LICENSE'));
  assert.ok((await readFile(`${root}/assets/fonts/PressStart2P-OFL.txt`, 'utf8')).includes('SIL OPEN FONT LICENSE'));
  assert.ok((await readFile(`${root}/assets/vendor/Markdown-LICENSES.txt`, 'utf8')).includes('markdown-it 15.0.3'));

  return records;
}

const source = resolve('public/zxfirmwares');
const built = resolve('dist/zxfirmwares');
assert.deepEqual(await verify(source), await verify(built), 'Vite must preserve all published bytes');
for (const n of allowed) {
  assert.deepEqual(await readFile(`${source}/${n}`), await readFile(`${built}/${n}`), n);
}

const entries = JSON.parse(await readFile('dist/pages.json', 'utf8'));
const lab = entries.filter((p) => p.title === 'ZXFirmwares Lab');
assert.equal(lab.length, 1);
assert.equal(lab[0].url, '/zxfirmwares/');

console.log(
  `ZXFirmwares: ${allowed.length}-file BlockGUI FM-1 workbench, ${allowed.length - 1} SHA-256 digests, verified fm1-web.wasm, BlockGUI fonts, and exact Vite pass-through verified.`
);
