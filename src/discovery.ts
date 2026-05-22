/**
 * Discover installed VS Code / Cursor extensions on the local filesystem.
 *
 * Cross-platform paths:
 *   Windows: %USERPROFILE%\.vscode\extensions, %USERPROFILE%\.cursor\extensions
 *   macOS:   ~/.vscode/extensions, ~/.cursor/extensions
 *   Linux:   ~/.vscode/extensions, ~/.cursor/extensions
 */

import { readdir, readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { ExtensionPackageJson, InstalledExtension } from './types.js';

const DIR_NAME_RE = /^([^.]+)\.(.+?)-(\d+\.\d+\.\d+(?:[-+][^/]+)?)$/;

export interface DiscoverOptions {
  editor?: 'vscode' | 'cursor' | 'all';
  customPaths?: string[];
}

/**
 * Resolve the default extensions directories for the requested editor(s).
 */
export function getExtensionDirs(editor: 'vscode' | 'cursor' | 'all' = 'all'): Array<{ editor: 'vscode' | 'cursor'; dir: string }> {
  const home = homedir();
  const dirs: Array<{ editor: 'vscode' | 'cursor'; dir: string }> = [];
  if (editor === 'vscode' || editor === 'all') {
    dirs.push({ editor: 'vscode', dir: path.join(home, '.vscode', 'extensions') });
  }
  if (editor === 'cursor' || editor === 'all') {
    dirs.push({ editor: 'cursor', dir: path.join(home, '.cursor', 'extensions') });
  }
  return dirs;
}

/**
 * Parse a directory name like "publisher.name-1.2.3" into its components.
 * Returns null if the name does not match the expected pattern.
 */
export function parseDirName(dirname: string): { publisher: string; name: string; version: string } | null {
  const m = DIR_NAME_RE.exec(dirname);
  if (!m) return null;
  return { publisher: m[1]!, name: m[2]!, version: m[3]! };
}

async function safeReadJson<T = unknown>(p: string): Promise<T | null> {
  try {
    const raw = await readFile(p, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function safeReaddir(p: string): Promise<string[]> {
  try {
    return await readdir(p);
  } catch {
    return [];
  }
}

/**
 * Discover all installed extensions across the requested editor directories.
 */
export async function discoverExtensions(opts: DiscoverOptions = {}): Promise<InstalledExtension[]> {
  const editor = opts.editor ?? 'all';
  const baseDirs = getExtensionDirs(editor);
  const customDirs = (opts.customPaths ?? []).map((d) => ({ editor: 'unknown' as const, dir: d }));
  const allDirs = [...baseDirs.filter((d) => existsSync(d.dir)), ...customDirs.filter((d) => existsSync(d.dir))];

  const results: InstalledExtension[] = [];

  for (const { editor: ed, dir } of allDirs) {
    const entries = await safeReaddir(dir);
    for (const entry of entries) {
      // Skip hidden files and the extensions.json index
      if (entry.startsWith('.') || entry === 'extensions.json') continue;

      const fullPath = path.join(dir, entry);
      let isDir = false;
      try {
        const s = await stat(fullPath);
        isDir = s.isDirectory();
      } catch {
        continue;
      }
      if (!isDir) continue;

      const pkgJsonPath = path.join(fullPath, 'package.json');
      const manifest = await safeReadJson<ExtensionPackageJson>(pkgJsonPath);
      const parsedDirName = parseDirName(entry);

      // Identify publisher / name / version, preferring manifest values where present.
      const publisher = (manifest?.publisher ?? parsedDirName?.publisher ?? 'unknown').toString();
      const name = (manifest?.name ?? parsedDirName?.name ?? entry).toString();
      const version = (manifest?.version ?? parsedDirName?.version ?? '0.0.0').toString();

      // Top-level files for suspicious-file detection.
      let rootFiles: string[] = [];
      try {
        const items = await readdir(fullPath, { withFileTypes: true });
        rootFiles = items.filter((d) => d.isFile()).map((d) => d.name);
      } catch {
        rootFiles = [];
      }

      results.push({
        id: `${publisher}.${name}`,
        publisher,
        name,
        version,
        path: fullPath,
        editor: ed === 'unknown' ? 'unknown' : ed,
        manifest,
        rootFiles,
        unparseable: manifest === null,
      });
    }
  }

  // De-duplicate by extension id, preferring vscode over cursor (arbitrary but stable).
  const seen = new Map<string, InstalledExtension>();
  for (const ext of results) {
    const existing = seen.get(ext.id);
    if (!existing) {
      seen.set(ext.id, ext);
      continue;
    }
    // Prefer the higher version if both editors have it.
    if (compareVersions(ext.version, existing.version) > 0) seen.set(ext.id, ext);
  }
  return [...seen.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Naive semver-ish comparison. Returns >0 if a is greater, <0 if less, 0 if equal.
 * Handles only numeric major.minor.patch; ignores prerelease/build metadata for ordering.
 */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[-+]/)[0]!.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split(/[-+]/)[0]!.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da - db;
  }
  return 0;
}
