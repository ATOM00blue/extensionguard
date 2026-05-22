/**
 * Marketplace and GitHub API clients for ExtensionGuard.
 *
 * These are best-effort: failure to reach a network should NOT break a scan.
 * Callers can pass `noNetwork: true` to skip everything.
 */

import type { MarketplaceInfo } from './types.js';

const MARKETPLACE_URL = 'https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery';
const OPENVSX_API_BASE = 'https://open-vsx.org/api';
const GITHUB_API_BASE = 'https://api.github.com';

const DEFAULT_TIMEOUT_MS = 10_000;

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

export interface MarketplaceClientOptions {
  userAgent?: string;
  timeoutMs?: number;
}

export class MarketplaceClient {
  private ua: string;
  private timeoutMs: number;

  constructor(opts: MarketplaceClientOptions = {}) {
    this.ua = opts.userAgent ?? 'ExtensionGuard/0.1';
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /**
   * Fetch metadata for a `publisher.extensionName` from the VS Code Marketplace.
   * Returns null if the extension is not found or the request fails.
   */
  async getExtension(extensionId: string): Promise<MarketplaceInfo | null> {
    const body = {
      filters: [
        {
          criteria: [
            { filterType: 7, value: extensionId },
            { filterType: 8, value: 'Microsoft.VisualStudio.Code' },
          ],
          pageNumber: 1,
          pageSize: 1,
          sortBy: 0,
          sortOrder: 0,
        },
      ],
      // IncludeVersions(1) + IncludeFiles(2) + IncludeVersionProperties(16) + IncludeStatistics(256) = 275
      // We want versions + statistics for risk scoring.
      flags: 275,
    };

    let res: Response;
    try {
      res = await fetchWithTimeout(
        MARKETPLACE_URL,
        {
          method: 'POST',
          headers: {
            'Accept': 'application/json;api-version=3.0-preview.1',
            'Content-Type': 'application/json',
            'User-Agent': this.ua,
          },
          body: JSON.stringify(body),
        },
        this.timeoutMs,
      );
    } catch {
      return null;
    }

    if (!res.ok) return null;

    let json: unknown;
    try {
      json = await res.json();
    } catch {
      return null;
    }

    return parseMarketplaceResponse(json, extensionId);
  }
}

interface MarketplaceRawExtension {
  publisher?: {
    publisherName?: string;
    displayName?: string;
    isDomainVerified?: boolean;
    domain?: string | null;
  };
  versions?: Array<{ version?: string; lastUpdated?: string }>;
  statistics?: Array<{ statisticName?: string; value?: number }>;
  lastUpdated?: string;
  publishedDate?: string;
}

interface MarketplaceRawResponse {
  results?: Array<{ extensions?: MarketplaceRawExtension[] }>;
}

export function parseMarketplaceResponse(raw: unknown, extensionId: string): MarketplaceInfo | null {
  const r = raw as MarketplaceRawResponse;
  const ext = r?.results?.[0]?.extensions?.[0];
  if (!ext) return null;

  const stats = ext.statistics ?? [];
  const installStat = stats.find((s) => s.statisticName === 'install' || s.statisticName === 'install_count');
  const installCount = installStat?.value ?? 0;

  const versions = (ext.versions ?? [])
    .filter((v): v is { version: string; lastUpdated: string } => Boolean(v.version) && Boolean(v.lastUpdated))
    .map((v) => ({ version: v.version, lastUpdated: v.lastUpdated }));

  const latest = versions[0];
  return {
    publisherName: ext.publisher?.publisherName ?? extensionId.split('.')[0] ?? 'unknown',
    publisherDisplayName: ext.publisher?.displayName ?? '',
    isDomainVerified: Boolean(ext.publisher?.isDomainVerified),
    installCount,
    versions,
    latestVersion: latest?.version ?? '',
    latestUpdated: latest?.lastUpdated ?? ext.lastUpdated ?? '',
  };
}

export interface GitHubRepoInfo {
  fullName: string;
  createdAt: string;
  pushedAt: string;
  archived: boolean;
  hasTagForVersion?: boolean;
}

/**
 * Best-effort GitHub repo lookup. Returns null on any failure or rate-limit.
 */
export async function getGitHubRepoInfo(
  repoUrl: string,
  version: string,
  token?: string,
): Promise<GitHubRepoInfo | null> {
  const slug = parseGitHubRepoSlug(repoUrl);
  if (!slug) return null;

  const headers: Record<string, string> = {
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'ExtensionGuard/0.1',
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  let repoRes: Response;
  try {
    repoRes = await fetchWithTimeout(`${GITHUB_API_BASE}/repos/${slug}`, { headers });
  } catch {
    return null;
  }
  if (!repoRes.ok) return null;

  const repo = (await repoRes.json().catch(() => null)) as
    | { full_name?: string; created_at?: string; pushed_at?: string; archived?: boolean }
    | null;
  if (!repo?.full_name) return null;

  // Tag check is optional and rate-limit sensitive.
  let hasTagForVersion: boolean | undefined;
  try {
    const tagRes = await fetchWithTimeout(`${GITHUB_API_BASE}/repos/${slug}/git/refs/tags/v${version}`, { headers });
    if (tagRes.ok) hasTagForVersion = true;
    else if (tagRes.status === 404) hasTagForVersion = false;
    else hasTagForVersion = undefined;
  } catch {
    hasTagForVersion = undefined;
  }

  return {
    fullName: repo.full_name,
    createdAt: repo.created_at ?? '',
    pushedAt: repo.pushed_at ?? '',
    archived: Boolean(repo.archived),
    hasTagForVersion,
  };
}

const GITHUB_URL_RE = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i;

export function parseGitHubRepoSlug(repoUrl: string | { url?: string } | undefined): string | null {
  if (!repoUrl) return null;
  const raw = typeof repoUrl === 'string' ? repoUrl : repoUrl.url ?? '';
  const m = GITHUB_URL_RE.exec(raw);
  if (!m) return null;
  return `${m[1]}/${m[2]}`;
}
