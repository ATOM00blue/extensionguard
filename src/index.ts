/**
 * Public programmatic API for ExtensionGuard.
 *
 * @example
 *   import { scan, verify } from 'extensionguard';
 *   const result = await scan({ minRisk: 50 });
 */

export { scan, verify } from './scan.js';
export type { ScanResult } from './scan.js';
export { discoverExtensions, getExtensionDirs, parseDirName } from './discovery.js';
export { scoreExtension, computeLevel, SIGNAL_WEIGHTS } from './scoring.js';
export { MarketplaceClient, parseMarketplaceResponse, parseGitHubRepoSlug } from './marketplace.js';
export { formatTable, formatJson, formatMarkdown } from './format.js';
export type {
  ExtensionPackageJson,
  InstalledExtension,
  MarketplaceInfo,
  RiskSignal,
  RiskSignalKey,
  RiskReport,
  ScanOptions,
  VerifyOptions,
  FreezeLockfile,
} from './types.js';
export { RISK_LEVEL_THRESHOLDS } from './types.js';
