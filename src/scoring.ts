/**
 * Risk scoring engine for ExtensionGuard.
 *
 * Each signal contributes weighted points. Total score is capped at 100.
 * The scoring is deterministic and pure: same inputs -> same output.
 */

import type {
  InstalledExtension,
  MarketplaceInfo,
  RiskReport,
  RiskSignal,
  RiskSignalKey,
} from './types.js';
import { RISK_LEVEL_THRESHOLDS } from './types.js';
import { compareVersions } from './discovery.js';
import type { GitHubRepoInfo } from './marketplace.js';

export const SIGNAL_WEIGHTS: Record<RiskSignalKey, number> = {
  publisher_age: 15,
  publisher_verification: 10,
  install_count: 10,
  recent_burst_update: 5,
  version_anomaly: 15,
  activation_events: 15,
  install_scripts: 15,
  suspicious_files: 10,
  repo_mismatch: 10,
  permission_escalation: 10,
  sideloaded: 10,
  unparseable: 80, // strong signal: extension can't even be parsed
};

const SUSPICIOUS_FILE_EXTS = new Set([
  '.exe', '.dll', '.so', '.dylib', '.py', '.sh', '.ps1', '.bat', '.cmd', '.scr',
]);

const SAFE_ROOT_FILE_EXTS = new Set([
  '.js', '.ts', '.json', '.md', '.txt', '.cjs', '.mjs', '.map', '.html', '.css',
  '.svg', '.png', '.jpg', '.jpeg', '.gif', '.ico', '.webp', '.woff', '.woff2',
]);

function getFileExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx === -1 ? '' : name.slice(idx).toLowerCase();
}

function daysSince(iso: string | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return (Date.now() - t) / (1000 * 60 * 60 * 24);
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export interface ScoreContext {
  extension: InstalledExtension;
  marketplace: MarketplaceInfo | null;
  github: GitHubRepoInfo | null;
  noNetwork: boolean;
  /** Optional allowlist of extension ids to cap risk at */
  allowlist?: string[];
}

/**
 * Compute the full risk report for an extension.
 */
export function scoreExtension(ctx: ScoreContext): RiskReport {
  const { extension: ext, marketplace, github, noNetwork } = ctx;
  const signals: RiskSignal[] = [];

  // Unparseable extensions are inherently high-risk
  if (ext.unparseable) {
    signals.push({
      key: 'unparseable',
      points: SIGNAL_WEIGHTS.unparseable,
      weight: SIGNAL_WEIGHTS.unparseable,
      reason: 'Extension package.json could not be parsed - cannot validate contents.',
    });
  }

  const manifest = ext.manifest;

  // --- Local-only signals ---

  // Activation events
  const activation = manifest?.activationEvents ?? [];
  if (activation.includes('*')) {
    signals.push({
      key: 'activation_events',
      points: SIGNAL_WEIGHTS.activation_events,
      weight: SIGNAL_WEIGHTS.activation_events,
      reason: 'Activates on "*" (every event) - can run code at any time.',
    });
  } else if (activation.includes('onStartupFinished')) {
    signals.push({
      key: 'activation_events',
      points: 10,
      weight: SIGNAL_WEIGHTS.activation_events,
      reason: 'Activates on startup - runs immediately when the editor opens.',
    });
  } else {
    signals.push({
      key: 'activation_events',
      points: 0,
      weight: SIGNAL_WEIGHTS.activation_events,
      reason: 'Activation events are scoped to specific user actions.',
    });
  }

  // Install scripts
  const scripts = manifest?.scripts ?? {};
  const hasPostInstall = Boolean(scripts.postinstall || scripts.preinstall);
  signals.push({
    key: 'install_scripts',
    points: hasPostInstall ? SIGNAL_WEIGHTS.install_scripts : 0,
    weight: SIGNAL_WEIGHTS.install_scripts,
    reason: hasPostInstall
      ? 'Extension has preinstall/postinstall scripts - they run with full user privileges.'
      : 'No install lifecycle scripts.',
  });

  // Suspicious files in extension root
  const suspiciousFound = ext.rootFiles.filter((f) => SUSPICIOUS_FILE_EXTS.has(getFileExt(f)));
  const safeOnly = ext.rootFiles.every((f) => SAFE_ROOT_FILE_EXTS.has(getFileExt(f)) || !getFileExt(f));
  if (suspiciousFound.length > 0) {
    signals.push({
      key: 'suspicious_files',
      points: SIGNAL_WEIGHTS.suspicious_files,
      weight: SIGNAL_WEIGHTS.suspicious_files,
      reason: `Contains executable/script files in root: ${suspiciousFound.slice(0, 3).join(', ')}${suspiciousFound.length > 3 ? '...' : ''}`,
    });
  } else if (safeOnly) {
    signals.push({
      key: 'suspicious_files',
      points: 0,
      weight: SIGNAL_WEIGHTS.suspicious_files,
      reason: 'No executable or script files in extension root.',
    });
  } else {
    signals.push({
      key: 'suspicious_files',
      points: 0,
      weight: SIGNAL_WEIGHTS.suspicious_files,
      reason: 'No clearly suspicious file types in extension root.',
    });
  }

  // --- Network-dependent signals ---

  if (noNetwork) {
    // Add degraded signals for transparency
    addDegradedSignal(signals, 'publisher_age', 'Publisher age unknown (offline mode).');
    addDegradedSignal(signals, 'publisher_verification', 'Publisher verification unknown (offline mode).');
    addDegradedSignal(signals, 'install_count', 'Install count unknown (offline mode).');
    addDegradedSignal(signals, 'recent_burst_update', 'Update history unknown (offline mode).');
    addDegradedSignal(signals, 'version_anomaly', 'Version history unknown (offline mode).');
    addDegradedSignal(signals, 'repo_mismatch', 'Source repo verification unavailable (offline mode).');
  } else if (marketplace) {
    // Publisher verification
    signals.push({
      key: 'publisher_verification',
      points: marketplace.isDomainVerified ? 0 : SIGNAL_WEIGHTS.publisher_verification,
      weight: SIGNAL_WEIGHTS.publisher_verification,
      reason: marketplace.isDomainVerified
        ? 'Publisher domain is verified.'
        : 'Publisher domain is NOT verified.',
    });

    // Install count (proxy for trust / network effect)
    const ic = marketplace.installCount;
    let installPoints = 0;
    let installReason = '';
    if (ic < 100) { installPoints = 10; installReason = `Very low install count (${ic}).`; }
    else if (ic < 1_000) { installPoints = 7; installReason = `Low install count (${ic}).`; }
    else if (ic < 10_000) { installPoints = 4; installReason = `Modest install count (${ic.toLocaleString()}).`; }
    else if (ic < 100_000) { installPoints = 2; installReason = `Moderate install count (${ic.toLocaleString()}).`; }
    else { installPoints = 0; installReason = `Widely installed (${ic.toLocaleString()}+).`; }
    signals.push({
      key: 'install_count',
      points: installPoints,
      weight: SIGNAL_WEIGHTS.install_count,
      reason: installReason,
    });

    // Recent burst update: latest update <24h after a long gap
    if (marketplace.versions.length >= 2) {
      const latest = marketplace.versions[0]!;
      const prior = marketplace.versions[1]!;
      const daysSinceLatest = daysSince(latest.lastUpdated);
      const daysBetween = daysSince(prior.lastUpdated)! - (daysSinceLatest ?? 0);
      if (daysSinceLatest !== null && daysSinceLatest < 1 && daysBetween > 60) {
        signals.push({
          key: 'recent_burst_update',
          points: SIGNAL_WEIGHTS.recent_burst_update,
          weight: SIGNAL_WEIGHTS.recent_burst_update,
          reason: `New version published <24h ago after ${daysBetween.toFixed(0)} days of no updates.`,
        });
      } else {
        signals.push({
          key: 'recent_burst_update',
          points: 0,
          weight: SIGNAL_WEIGHTS.recent_burst_update,
          reason: 'Update cadence appears normal.',
        });
      }
    }

    // Version anomaly: installed version newer than marketplace latest, or major jump
    const installedVsLatest = compareVersions(ext.version, marketplace.latestVersion || '0.0.0');
    if (installedVsLatest > 0) {
      signals.push({
        key: 'version_anomaly',
        points: SIGNAL_WEIGHTS.version_anomaly,
        weight: SIGNAL_WEIGHTS.version_anomaly,
        reason: `Installed version ${ext.version} is NEWER than marketplace latest ${marketplace.latestVersion} - possible sideload.`,
      });
    } else {
      signals.push({
        key: 'version_anomaly',
        points: 0,
        weight: SIGNAL_WEIGHTS.version_anomaly,
        reason: 'Installed version aligns with marketplace history.',
      });
    }

    // Publisher age (best-effort: oldest version date as a proxy)
    const oldestVersion = marketplace.versions[marketplace.versions.length - 1];
    const ageDays = daysSince(oldestVersion?.lastUpdated);
    if (ageDays === null) {
      addDegradedSignal(signals, 'publisher_age', 'Publisher age could not be determined.');
    } else if (ageDays < 7) {
      signals.push({
        key: 'publisher_age',
        points: SIGNAL_WEIGHTS.publisher_age,
        weight: SIGNAL_WEIGHTS.publisher_age,
        reason: `Publisher's first published version is only ${ageDays.toFixed(0)} days old.`,
      });
    } else if (ageDays < 30) {
      signals.push({
        key: 'publisher_age',
        points: 10,
        weight: SIGNAL_WEIGHTS.publisher_age,
        reason: `Publisher activity is recent (${ageDays.toFixed(0)} days since first version).`,
      });
    } else if (ageDays < 90) {
      signals.push({
        key: 'publisher_age',
        points: 5,
        weight: SIGNAL_WEIGHTS.publisher_age,
        reason: `Publisher relatively new (${ageDays.toFixed(0)} days).`,
      });
    } else {
      signals.push({
        key: 'publisher_age',
        points: 0,
        weight: SIGNAL_WEIGHTS.publisher_age,
        reason: `Publisher established (${ageDays.toFixed(0)} days).`,
      });
    }
  } else {
    // No marketplace match found = sideloaded
    signals.push({
      key: 'sideloaded',
      points: SIGNAL_WEIGHTS.sideloaded,
      weight: SIGNAL_WEIGHTS.sideloaded,
      reason: 'Extension not found on Marketplace - likely sideloaded VSIX.',
    });
  }

  // Repo mismatch (only checked if we have github info)
  if (!noNetwork) {
    const hasRepo = manifest?.repository !== undefined;
    if (!hasRepo) {
      signals.push({
        key: 'repo_mismatch',
        points: 5,
        weight: SIGNAL_WEIGHTS.repo_mismatch,
        reason: 'No source repository declared in package.json.',
      });
    } else if (github) {
      if (github.hasTagForVersion === false) {
        signals.push({
          key: 'repo_mismatch',
          points: SIGNAL_WEIGHTS.repo_mismatch,
          weight: SIGNAL_WEIGHTS.repo_mismatch,
          reason: `Source repo (${github.fullName}) has no tag for v${ext.version}.`,
        });
      } else if (github.hasTagForVersion === true) {
        signals.push({
          key: 'repo_mismatch',
          points: 0,
          weight: SIGNAL_WEIGHTS.repo_mismatch,
          reason: `Source repo (${github.fullName}) has matching v${ext.version} tag.`,
        });
      }
    }
  }

  // --- Aggregate ---
  const rawTotal = signals.reduce((s, sig) => s + sig.points, 0);
  let score = clamp(Math.round(rawTotal), 0, 100);

  // Allowlist override: cap at 20.
  if (ctx.allowlist?.includes(ext.id)) {
    score = Math.min(score, 20);
  }

  const level = computeLevel(score);
  const recommendations = buildRecommendations(ext, signals, level);

  return {
    extension: ext,
    marketplace,
    signals,
    score,
    level,
    recommendations,
  };
}

function addDegradedSignal(signals: RiskSignal[], key: RiskSignalKey, reason: string): void {
  signals.push({
    key,
    points: Math.floor(SIGNAL_WEIGHTS[key] * 0.5),
    weight: SIGNAL_WEIGHTS[key],
    reason,
    degraded: true,
  });
}

export function computeLevel(score: number): RiskReport['level'] {
  if (score >= RISK_LEVEL_THRESHOLDS.severe) return 'severe';
  if (score >= RISK_LEVEL_THRESHOLDS.critical) return 'critical';
  if (score >= RISK_LEVEL_THRESHOLDS.high) return 'high';
  if (score >= RISK_LEVEL_THRESHOLDS.moderate) return 'moderate';
  return 'low';
}

function buildRecommendations(
  ext: InstalledExtension,
  signals: RiskSignal[],
  level: RiskReport['level'],
): string[] {
  const recs: string[] = [];
  if (level === 'severe' || level === 'critical') {
    recs.push(`Disable or uninstall "${ext.id}" until you can verify it.`);
    recs.push('Review the extension repository and recent commits before re-enabling.');
  }
  for (const s of signals) {
    if (s.points <= 0) continue;
    switch (s.key) {
      case 'install_scripts':
        recs.push('Inspect package.json scripts.preinstall / scripts.postinstall.');
        break;
      case 'suspicious_files':
        recs.push('Review the executable/script files in the extension directory.');
        break;
      case 'sideloaded':
        recs.push('Verify the source of the VSIX before trusting this extension.');
        break;
      case 'version_anomaly':
        recs.push('Confirm the installed version matches an expected marketplace release.');
        break;
      case 'unparseable':
        recs.push('Reinstall the extension or remove it - the manifest is corrupt.');
        break;
    }
  }
  return [...new Set(recs)];
}
