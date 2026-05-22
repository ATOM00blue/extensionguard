/**
 * Type definitions for ExtensionGuard
 */

export interface ExtensionPackageJson {
  name: string;
  publisher: string;
  version: string;
  displayName?: string;
  description?: string;
  engines?: { vscode?: string };
  activationEvents?: string[];
  main?: string;
  browser?: string;
  contributes?: Record<string, unknown>;
  extensionDependencies?: string[];
  repository?: { type?: string; url?: string } | string;
  scripts?: Record<string, string>;
  [key: string]: unknown;
}

export interface InstalledExtension {
  /** Full identifier: publisher.name */
  id: string;
  publisher: string;
  name: string;
  version: string;
  /** Absolute path to the extension directory */
  path: string;
  /** Editor it was found in */
  editor: 'vscode' | 'cursor' | 'unknown';
  /** Parsed package.json (null if unparseable) */
  manifest: ExtensionPackageJson | null;
  /** Files present in extension root (top-level only, names only) */
  rootFiles: string[];
  /** True if package.json could not be parsed */
  unparseable: boolean;
  /** Sideloaded (no marketplace presence) - only set after API enrichment */
  sideloaded?: boolean;
}

export interface MarketplaceInfo {
  publisherName: string;
  publisherDisplayName: string;
  isDomainVerified: boolean;
  publisherCreatedAt?: string;
  installCount: number;
  versions: Array<{ version: string; lastUpdated: string }>;
  latestVersion: string;
  latestUpdated: string;
}

export type RiskSignalKey =
  | 'publisher_age'
  | 'publisher_verification'
  | 'install_count'
  | 'recent_burst_update'
  | 'version_anomaly'
  | 'activation_events'
  | 'install_scripts'
  | 'suspicious_files'
  | 'repo_mismatch'
  | 'permission_escalation'
  | 'sideloaded'
  | 'unparseable';

export interface RiskSignal {
  key: RiskSignalKey;
  /** Points contributed to the score (0..weight) */
  points: number;
  /** Maximum points this signal can contribute */
  weight: number;
  /** Short human-readable explanation */
  reason: string;
  /** Whether this was scored without network data (degraded mode) */
  degraded?: boolean;
}

export interface RiskReport {
  extension: InstalledExtension;
  marketplace: MarketplaceInfo | null;
  signals: RiskSignal[];
  /** 0..100 (capped) */
  score: number;
  level: 'low' | 'moderate' | 'high' | 'critical' | 'severe';
  recommendations: string[];
}

export interface ScanOptions {
  editor?: 'vscode' | 'cursor' | 'all';
  minRisk?: number;
  format?: 'table' | 'json' | 'markdown';
  noNetwork?: boolean;
  customPaths?: string[];
  allowlist?: string[];
  denylist?: string[];
  githubToken?: string;
  verbose?: boolean;
  quiet?: boolean;
  noColor?: boolean;
}

export interface VerifyOptions {
  version?: string;
  format?: 'table' | 'json';
  noColor?: boolean;
  verbose?: boolean;
}

export interface FreezeLockfile {
  generatedAt: string;
  generatedBy: string;
  extensions: Record<string, { version: string; editor: string }>;
}

export const RISK_LEVEL_THRESHOLDS = {
  low: 0,
  moderate: 30,
  high: 50,
  critical: 70,
  severe: 90,
} as const;
