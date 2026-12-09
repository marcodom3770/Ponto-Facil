import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  buildProjectSourceZip,
  collectProjectZipEntries,
  isIncludedInProjectZip,
} from './project-zip.ts';

test('isIncludedInProjectZip includes source/config files and excludes secrets, node_modules, dist, and chat screenshots', () => {
  assert.equal(isIncludedInProjectZip('src/App.tsx'), true);
  assert.equal(isIncludedInProjectZip('public/sw.js'), true);
  assert.equal(isIncludedInProjectZip('package.json'), true);
  assert.equal(isIncludedInProjectZip('.env.example'), true);
  assert.equal(isIncludedInProjectZip('firestore.rules'), true);

  assert.equal(isIncludedInProjectZip('node_modules/react/index.js'), false);
  assert.equal(isIncludedInProjectZip('dist/index.html'), false);
  assert.equal(isIncludedInProjectZip('.git/config'), false);
  assert.equal(isIncludedInProjectZip('.env'), false);
  assert.equal(isIncludedInProjectZip('.env.local'), false);
  assert.equal(isIncludedInProjectZip('.pontofacil-vapid.json'), false);
  assert.equal(isIncludedInProjectZip('.pontofacil-auto-punches.json'), false);
  assert.equal(isIncludedInProjectZip('public/assets/aistudio/shot.jpg'), false);
});

test('collectProjectZipEntries and buildProjectSourceZip generate valid PKZIP containing core app files', () => {
  const rootDir = path.resolve(process.cwd());
  const entries = collectProjectZipEntries(rootDir);
  const names = new Set(entries.map((e) => e.name));

  assert.ok(names.has('package.json'));
  assert.ok(names.has('server.ts'));
  assert.ok(names.has('src/App.tsx'));
  assert.ok(names.has('public/sw.js'));
  assert.ok(!names.has('.pontofacil-vapid.json'));

  const zipBuf = buildProjectSourceZip(rootDir);
  assert.equal(zipBuf.subarray(0, 2).toString('ascii'), 'PK');
  assert.ok(zipBuf.length > 50_000);
});
