/**
 * Tests for the discovery module.
 * Run with: npm test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseDirName, discoverExtensions, compareVersions } from '../src/discovery.ts';

test('parseDirName parses standard publisher.name-version', () => {
  const result = parseDirName('ms-python.python-2024.8.1');
  assert.deepEqual(result, { publisher: 'ms-python', name: 'python', version: '2024.8.1' });
});

test('parseDirName handles hyphens in extension name', () => {
  const result = parseDirName('nrwl.angular-console-18.95.0');
  assert.deepEqual(result, { publisher: 'nrwl', name: 'angular-console', version: '18.95.0' });
});

test('parseDirName handles prerelease versions', () => {
  const result = parseDirName('foo.bar-1.2.3-beta.1');
  assert.equal(result?.publisher, 'foo');
  assert.equal(result?.name, 'bar');
  assert.equal(result?.version, '1.2.3-beta.1');
});

test('parseDirName returns null on garbage input', () => {
  assert.equal(parseDirName('not-a-real-dir'), null);
  assert.equal(parseDirName(''), null);
});

test('compareVersions orders semver correctly', () => {
  assert.ok(compareVersions('1.2.3', '1.2.2') > 0);
  assert.ok(compareVersions('1.2.3', '1.2.4') < 0);
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
  assert.ok(compareVersions('2.0.0', '1.99.99') > 0);
  assert.ok(compareVersions('1.2.3-beta', '1.2.3-alpha') === 0); // numeric only
});

test('discoverExtensions finds extensions in a custom path', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'eg-test-'));
  try {
    const extDir = path.join(root, 'fake-ext.demo-1.0.0');
    await mkdir(extDir, { recursive: true });
    await writeFile(
      path.join(extDir, 'package.json'),
      JSON.stringify({ name: 'demo', publisher: 'fake-ext', version: '1.0.0', activationEvents: ['*'] }),
    );
    await writeFile(path.join(extDir, 'extension.js'), 'module.exports = {}');

    const exts = await discoverExtensions({ editor: 'vscode', customPaths: [root] });
    const found = exts.find((e) => e.id === 'fake-ext.demo');
    assert.ok(found, 'expected to find fake-ext.demo');
    assert.equal(found.version, '1.0.0');
    assert.equal(found.manifest?.activationEvents?.[0], '*');
    assert.ok(found.rootFiles.includes('extension.js'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('discoverExtensions handles unparseable package.json gracefully', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'eg-test-'));
  try {
    const extDir = path.join(root, 'broken.ext-1.0.0');
    await mkdir(extDir, { recursive: true });
    await writeFile(path.join(extDir, 'package.json'), '{ this is not json');

    const exts = await discoverExtensions({ customPaths: [root] });
    const found = exts.find((e) => e.id === 'broken.ext');
    assert.ok(found);
    assert.equal(found.unparseable, true);
    assert.equal(found.manifest, null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
