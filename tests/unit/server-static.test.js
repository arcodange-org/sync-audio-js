import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resolveStaticPath } = require('../../server.js');

const ROOT = path.resolve(new URL('../..', import.meta.url).pathname);

test('the site root maps to the example landing page', () => {
  const resolved = resolveStaticPath('/');
  assert.equal(resolved, path.join(ROOT, 'example', 'index.html'));
});

test('a bare filename resolves inside the example directory', () => {
  assert.equal(resolveStaticPath('/simple.html'), path.join(ROOT, 'example', 'simple.html'));
});

test('explicitly served directories are reachable', () => {
  assert.equal(resolveStaticPath('/dist/index.js'), path.join(ROOT, 'dist', 'index.js'));
  assert.equal(resolveStaticPath('/src/index.js'), path.join(ROOT, 'src', 'index.js'));
});

test('a query string does not become part of the path', () => {
  assert.equal(resolveStaticPath('/simple.html?v=2'), path.join(ROOT, 'example', 'simple.html'));
});

/** The security property: a resolved path never escapes a served directory. */
const SERVED_DIRS = ['example', 'dist', 'src', 'docs'].map(dir => path.join(ROOT, dir));

function assertContained(requestUrl) {
  const resolved = resolveStaticPath(requestUrl);
  if (resolved === null) return; // refused outright, also fine
  const contained = SERVED_DIRS.some(dir => resolved.startsWith(dir + path.sep));
  assert.ok(contained, `escaped the served tree: ${requestUrl} -> ${resolved}`);
}

test('directory traversal cannot escape the served tree', () => {
  // Joining an unsanitised req.url onto the served directory let any client
  // read arbitrary files off the host. These now either resolve to a
  // harmless path inside the tree (404) or are refused (403) — never both
  // outside the tree and readable.
  const attacks = [
    '/../../../../etc/passwd',
    '/../package.json',
    '/example/../../etc/passwd',
    '/dist/../../../etc/shadow',
    '/....//....//etc/passwd',
    '/src/../../server.js'
  ];

  for (const attack of attacks) assertContained(attack);
});

test('percent-encoded traversal cannot escape the served tree', () => {
  // Decoding happens before the containment check, so an encoded `../`
  // cannot slip past it.
  const attacks = [
    '/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
    '/..%2f..%2fpackage.json',
    '/%2e%2e/%2e%2e/etc/passwd',
    '/dist/..%2f..%2fpackage.json',
    '/%252e%252e/package.json'
  ];

  for (const attack of attacks) assertContained(attack);
});

test('a separator-encoded traversal out of a served dir is refused', () => {
  // %2f is not treated as a path separator by the URL parser, so this one
  // only collapses after decoding — and must then be rejected.
  assert.equal(resolveStaticPath('/dist/..%2f..%2fetc/passwd'), null);
});

test('repository root files are not served', () => {
  // package.json sits at the repository root, which is not a served
  // directory; the request lands inside example/ instead.
  assert.equal(resolveStaticPath('/package.json'), path.join(ROOT, 'example', 'package.json'));
  assert.notEqual(resolveStaticPath('/package.json'), path.join(ROOT, 'package.json'));
});

test('malformed URLs are refused rather than throwing', () => {
  // A lone `%` is invalid percent-encoding and makes decodeURIComponent throw.
  assert.doesNotThrow(() => resolveStaticPath('/%'));
  assert.equal(resolveStaticPath('/%'), null);
});
