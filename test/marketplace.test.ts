/**
 * Tests for the marketplace response parser.
 *
 * We don't hit the live marketplace in tests - we test the parser against
 * known-shape JSON fixtures.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarketplaceResponse, parseGitHubRepoSlug } from '../src/marketplace.ts';

const MARKETPLACE_FIXTURE = {
  results: [
    {
      extensions: [
        {
          publisher: {
            publisherName: 'nrwl',
            displayName: 'Nrwl',
            isDomainVerified: true,
          },
          extensionName: 'angular-console',
          versions: [
            { version: '18.95.0', lastUpdated: '2026-05-18T00:00:00Z' },
            { version: '18.94.2', lastUpdated: '2026-04-15T00:00:00Z' },
          ],
          statistics: [
            { statisticName: 'install', value: 2_200_000 },
            { statisticName: 'averagerating', value: 4.5 },
          ],
        },
      ],
    },
  ],
};

test('parseMarketplaceResponse extracts publisher info', () => {
  const info = parseMarketplaceResponse(MARKETPLACE_FIXTURE, 'nrwl.angular-console');
  assert.ok(info);
  assert.equal(info.publisherName, 'nrwl');
  assert.equal(info.isDomainVerified, true);
  assert.equal(info.installCount, 2_200_000);
  assert.equal(info.latestVersion, '18.95.0');
  assert.equal(info.versions.length, 2);
});

test('parseMarketplaceResponse returns null for empty results', () => {
  assert.equal(parseMarketplaceResponse({ results: [] }, 'foo.bar'), null);
  assert.equal(parseMarketplaceResponse({}, 'foo.bar'), null);
  assert.equal(parseMarketplaceResponse(null, 'foo.bar'), null);
});

test('parseMarketplaceResponse handles missing statistics gracefully', () => {
  const info = parseMarketplaceResponse(
    { results: [{ extensions: [{ publisher: { publisherName: 'x' }, versions: [{ version: '1.0.0', lastUpdated: '2024-01-01T00:00:00Z' }] }] }] },
    'x.y',
  );
  assert.ok(info);
  assert.equal(info.installCount, 0);
});

test('parseGitHubRepoSlug extracts owner/repo from various URL formats', () => {
  assert.equal(parseGitHubRepoSlug('https://github.com/nrwl/nx'), 'nrwl/nx');
  assert.equal(parseGitHubRepoSlug('https://github.com/nrwl/nx.git'), 'nrwl/nx');
  assert.equal(parseGitHubRepoSlug('git+https://github.com/nrwl/nx.git'), 'nrwl/nx');
  assert.equal(parseGitHubRepoSlug({ url: 'https://github.com/foo/bar' }), 'foo/bar');
  assert.equal(parseGitHubRepoSlug('git@github.com:foo/bar.git'), 'foo/bar');
});

test('parseGitHubRepoSlug returns null for non-github urls', () => {
  assert.equal(parseGitHubRepoSlug('https://gitlab.com/foo/bar'), null);
  assert.equal(parseGitHubRepoSlug(''), null);
  assert.equal(parseGitHubRepoSlug(undefined), null);
});
