/**
 * High-level scan orchestrator: discover extensions, enrich with marketplace data,
 * score them, and return reports.
 */

import { discoverExtensions } from './discovery.js';
import { MarketplaceClient, getGitHubRepoInfo, parseGitHubRepoSlug } from './marketplace.js';
import { scoreExtension } from './scoring.js';
import type { InstalledExtension, RiskReport, ScanOptions } from './types.js';

export interface ScanResult {
  reports: RiskReport[];
  totalScanned: number;
  highestRisk: number;
  scannedAt: string;
}

export async function scan(options: ScanOptions = {}): Promise<ScanResult> {
  const editor = options.editor ?? 'all';
  const customPaths = options.customPaths ?? [];
  const minRisk = options.minRisk ?? 0;
  const noNetwork = Boolean(options.noNetwork);

  const extensions = await discoverExtensions({ editor, customPaths });

  // Enrich in parallel (with a concurrency cap) when network is allowed
  const reports: RiskReport[] = [];
  const concurrency = noNetwork ? extensions.length : 5;
  const queue = [...extensions];

  async function worker(): Promise<void> {
    const client = new MarketplaceClient();
    while (queue.length) {
      const ext = queue.shift();
      if (!ext) break;
      const report = await scoreOne(ext, client, options, noNetwork);
      reports.push(report);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, extensions.length)) }, worker));

  reports.sort((a, b) => b.score - a.score);

  const filtered = reports.filter((r) => r.score >= minRisk);

  return {
    reports: filtered,
    totalScanned: extensions.length,
    highestRisk: reports.length ? reports[0]!.score : 0,
    scannedAt: new Date().toISOString(),
  };
}

async function scoreOne(
  ext: InstalledExtension,
  client: MarketplaceClient,
  options: ScanOptions,
  noNetwork: boolean,
): Promise<RiskReport> {
  let marketplace = null;
  let github = null;

  if (!noNetwork) {
    marketplace = await client.getExtension(ext.id);
    const slug = ext.manifest?.repository ? parseGitHubRepoSlug(ext.manifest.repository) : null;
    if (slug) {
      github = await getGitHubRepoInfo(`https://github.com/${slug}`, ext.version, options.githubToken);
    }
  }

  return scoreExtension({
    extension: ext,
    marketplace,
    github,
    noNetwork,
    allowlist: options.allowlist,
  });
}

/**
 * Verify a single extension by id (publisher.name) without requiring it to be installed.
 */
export async function verify(extensionId: string, options: { version?: string; githubToken?: string; noNetwork?: boolean } = {}): Promise<RiskReport> {
  const noNetwork = Boolean(options.noNetwork);
  const [publisher, ...nameParts] = extensionId.split('.');
  if (!publisher || nameParts.length === 0) {
    throw new Error(`Invalid extension id "${extensionId}". Expected format: publisher.name`);
  }
  const name = nameParts.join('.');

  const stub: InstalledExtension = {
    id: extensionId,
    publisher,
    name,
    version: options.version ?? '0.0.0',
    path: '',
    editor: 'unknown',
    manifest: null,
    rootFiles: [],
    unparseable: false,
  };

  let marketplace = null;
  let github = null;
  if (!noNetwork) {
    const client = new MarketplaceClient();
    marketplace = await client.getExtension(extensionId);
    if (marketplace && options.version === undefined) {
      stub.version = marketplace.latestVersion || '0.0.0';
    }
  }

  return scoreExtension({
    extension: stub,
    marketplace,
    github,
    noNetwork,
  });
}
