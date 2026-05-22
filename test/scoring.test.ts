/**
 * Tests for the risk scoring engine.
 *
 * The scoring logic is the safety-critical core of ExtensionGuard, so we test
 * each signal's contribution independently and the threshold boundaries.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreExtension, computeLevel, SIGNAL_WEIGHTS } from '../src/scoring.ts';
import type { InstalledExtension, MarketplaceInfo } from '../src/types.ts';

function mkExt(overrides: Partial<InstalledExtension> = {}): InstalledExtension {
  return {
    id: 'test.ext',
    publisher: 'test',
    name: 'ext',
    version: '1.0.0',
    path: '/fake',
    editor: 'vscode',
    manifest: { name: 'ext', publisher: 'test', version: '1.0.0' },
    rootFiles: ['extension.js', 'package.json'],
    unparseable: false,
    ...overrides,
  };
}

function mkMarketplace(overrides: Partial<MarketplaceInfo> = {}): MarketplaceInfo {
  return {
    publisherName: 'test',
    publisherDisplayName: 'Test Publisher',
    isDomainVerified: true,
    installCount: 1_000_000,
    versions: [
      { version: '1.0.0', lastUpdated: new Date(Date.now() - 1000 * 60 * 60 * 24 * 30).toISOString() },
      { version: '0.9.0', lastUpdated: new Date(Date.now() - 1000 * 60 * 60 * 24 * 365).toISOString() },
    ],
    latestVersion: '1.0.0',
    latestUpdated: new Date().toISOString(),
    ...overrides,
  };
}

test('clean extension scores very low', () => {
  const r = scoreExtension({
    extension: mkExt(),
    marketplace: mkMarketplace(),
    github: null,
    noNetwork: false,
  });
  assert.ok(r.score < 30, `expected low score but got ${r.score}`);
  assert.equal(r.level, 'low');
});

test('extension with "*" activation triggers full activation_events weight', () => {
  const r = scoreExtension({
    extension: mkExt({ manifest: { name: 'ext', publisher: 'test', version: '1.0.0', activationEvents: ['*'] } }),
    marketplace: mkMarketplace(),
    github: null,
    noNetwork: false,
  });
  const sig = r.signals.find((s) => s.key === 'activation_events')!;
  assert.equal(sig.points, SIGNAL_WEIGHTS.activation_events);
});

test('extension with postinstall script gets full install_scripts weight', () => {
  const r = scoreExtension({
    extension: mkExt({
      manifest: {
        name: 'ext',
        publisher: 'test',
        version: '1.0.0',
        scripts: { postinstall: 'node ./payload.js' },
      },
    }),
    marketplace: mkMarketplace(),
    github: null,
    noNetwork: false,
  });
  const sig = r.signals.find((s) => s.key === 'install_scripts')!;
  assert.equal(sig.points, SIGNAL_WEIGHTS.install_scripts);
});

test('extension with .py file in root flags suspicious_files', () => {
  const r = scoreExtension({
    extension: mkExt({ rootFiles: ['extension.js', 'backdoor.py'] }),
    marketplace: mkMarketplace(),
    github: null,
    noNetwork: false,
  });
  const sig = r.signals.find((s) => s.key === 'suspicious_files')!;
  assert.equal(sig.points, SIGNAL_WEIGHTS.suspicious_files);
});

test('sideloaded extension (no marketplace match) flags accordingly', () => {
  const r = scoreExtension({
    extension: mkExt(),
    marketplace: null,
    github: null,
    noNetwork: false,
  });
  const sig = r.signals.find((s) => s.key === 'sideloaded')!;
  assert.equal(sig.points, SIGNAL_WEIGHTS.sideloaded);
});

test('installed version newer than marketplace latest flags version_anomaly', () => {
  const r = scoreExtension({
    extension: mkExt({ version: '99.0.0' }),
    marketplace: mkMarketplace({ latestVersion: '1.0.0' }),
    github: null,
    noNetwork: false,
  });
  const sig = r.signals.find((s) => s.key === 'version_anomaly')!;
  assert.equal(sig.points, SIGNAL_WEIGHTS.version_anomaly);
});

test('unverified publisher contributes points', () => {
  const r = scoreExtension({
    extension: mkExt(),
    marketplace: mkMarketplace({ isDomainVerified: false }),
    github: null,
    noNetwork: false,
  });
  const sig = r.signals.find((s) => s.key === 'publisher_verification')!;
  assert.equal(sig.points, SIGNAL_WEIGHTS.publisher_verification);
});

test('low install count contributes higher points than high install count', () => {
  const lowR = scoreExtension({
    extension: mkExt(),
    marketplace: mkMarketplace({ installCount: 50 }),
    github: null,
    noNetwork: false,
  });
  const highR = scoreExtension({
    extension: mkExt(),
    marketplace: mkMarketplace({ installCount: 5_000_000 }),
    github: null,
    noNetwork: false,
  });
  const lowSig = lowR.signals.find((s) => s.key === 'install_count')!;
  const highSig = highR.signals.find((s) => s.key === 'install_count')!;
  assert.ok(lowSig.points > highSig.points);
});

test('unparseable extension scores critical or higher', () => {
  const r = scoreExtension({
    extension: mkExt({ manifest: null, unparseable: true }),
    marketplace: null,
    github: null,
    noNetwork: false,
  });
  assert.ok(r.score >= 70, `expected critical+ but got ${r.score}`);
});

test('allowlist caps score at 20', () => {
  const r = scoreExtension({
    extension: mkExt({ manifest: { name: 'ext', publisher: 'test', version: '1.0.0', activationEvents: ['*'], scripts: { postinstall: 'x' } } }),
    marketplace: null, // sideloaded too
    github: null,
    noNetwork: false,
    allowlist: ['test.ext'],
  });
  assert.ok(r.score <= 20);
});

test('noNetwork mode produces degraded signals worth half their weight', () => {
  const r = scoreExtension({
    extension: mkExt(),
    marketplace: null,
    github: null,
    noNetwork: true,
  });
  const degraded = r.signals.filter((s) => s.degraded);
  assert.ok(degraded.length > 0);
  for (const s of degraded) {
    assert.equal(s.points, Math.floor(s.weight * 0.5));
  }
});

test('computeLevel boundaries are correct', () => {
  assert.equal(computeLevel(0), 'low');
  assert.equal(computeLevel(29), 'low');
  assert.equal(computeLevel(30), 'moderate');
  assert.equal(computeLevel(49), 'moderate');
  assert.equal(computeLevel(50), 'high');
  assert.equal(computeLevel(69), 'high');
  assert.equal(computeLevel(70), 'critical');
  assert.equal(computeLevel(89), 'critical');
  assert.equal(computeLevel(90), 'severe');
  assert.equal(computeLevel(100), 'severe');
});

test('total score is capped at 100 even with many max signals', () => {
  const r = scoreExtension({
    extension: mkExt({
      rootFiles: ['extension.js', 'backdoor.py', 'evil.exe'],
      manifest: {
        name: 'ext',
        publisher: 'test',
        version: '1.0.0',
        activationEvents: ['*'],
        scripts: { postinstall: 'evil', preinstall: 'eviler' },
      },
      unparseable: false,
    }),
    marketplace: mkMarketplace({ isDomainVerified: false, installCount: 5 }),
    github: null,
    noNetwork: false,
  });
  assert.ok(r.score <= 100);
  assert.ok(r.score > 50);
});
