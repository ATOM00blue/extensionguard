/**
 * CLI entry point for ExtensionGuard.
 *
 * Built without external arg-parsing libraries because:
 *   1. A security tool should have a minimal dependency footprint.
 *   2. The argument surface is small.
 */

import { writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { scan, verify, type ScanResult } from './scan.js';
import { discoverExtensions } from './discovery.js';
import { formatTable, formatJson, formatMarkdown } from './format.js';
import type { FreezeLockfile, RiskReport, ScanOptions } from './types.js';

const VERSION = '0.1.0';

interface ParsedArgs {
  command: string;
  positional: string[];
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const command = argv[0] ?? 'help';
  const rest = argv.slice(1);
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const eq = key.indexOf('=');
      if (eq !== -1) {
        flags[key.slice(0, eq)] = key.slice(eq + 1);
      } else {
        const next = rest[i + 1];
        if (next !== undefined && !next.startsWith('-')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg.startsWith('-') && arg.length > 1) {
      const short = arg.slice(1);
      flags[short] = true;
    } else {
      positional.push(arg);
    }
  }
  return { command, positional, flags };
}

function getEditorFlag(flags: Record<string, string | boolean>): 'vscode' | 'cursor' | 'all' {
  const v = flags['editor'];
  if (v === 'vscode' || v === 'cursor') return v;
  return 'all';
}

function getFormatFlag(flags: Record<string, string | boolean>, allowed: string[]): string {
  const f = flags['format'];
  if (typeof f === 'string' && allowed.includes(f)) return f;
  return allowed[0]!;
}

function shouldUseColor(flags: Record<string, string | boolean>): boolean {
  if (flags['no-color']) return false;
  if (process.env['NO_COLOR']) return false;
  return process.stdout.isTTY ?? false;
}

function exitOk(): never { process.exit(0); }
function exitWarn(): never { process.exit(1); }
function exitErr(): never { process.exit(2); }

function printHelp(): void {
  console.log(`extensionguard v${VERSION}

USAGE
  extensionguard <command> [options]

COMMANDS
  scan                       Scan all installed VS Code / Cursor extensions
  verify <publisher.name>    Check a single extension before installing
  watch                      Watch for changes and re-score on edit
  freeze                     Snapshot installed versions to a lockfile
  freeze --check             Detect drift from lockfile
  report                     Long-form report (markdown by default)
  list                       List installed extensions only (no scoring)
  help, -h, --help           Show this help
  version, -v, --version     Show version

COMMON OPTIONS
  --editor <vscode|cursor|all>   Which editor's extensions to scan (default: all)
  --min-risk <0-100>             Filter to extensions with score >= N
  --format <table|json|markdown> Output format
  --no-network                   Skip Marketplace and GitHub API calls
  --no-color                     Disable ANSI colors
  --verbose                      Detailed per-signal output
  --output <path>                Write output to a file instead of stdout
  --github-token <pat>           GitHub PAT (or GITHUB_TOKEN env var)
  --allowlist <ids>              Comma-separated list of trusted extension ids

EXIT CODES
  0   No high-risk findings
  1   At least one extension scored >= 70
  2   Tool error

EXAMPLES
  extensionguard scan
  extensionguard scan --min-risk 50 --format json
  extensionguard verify nrwl.angular-console
  extensionguard freeze --output ./extensionguard.lock
  extensionguard freeze --check
`);
}

async function runScan(parsed: ParsedArgs): Promise<void> {
  const flags = parsed.flags;
  const minRisk = typeof flags['min-risk'] === 'string' ? parseInt(flags['min-risk'] as string, 10) : 0;
  const format = getFormatFlag(flags, ['table', 'json', 'markdown']);
  const opts: ScanOptions = {
    editor: getEditorFlag(flags),
    minRisk: Number.isFinite(minRisk) ? minRisk : 0,
    noNetwork: Boolean(flags['no-network']),
    githubToken: typeof flags['github-token'] === 'string' ? (flags['github-token'] as string) : process.env['GITHUB_TOKEN'],
    allowlist: typeof flags['allowlist'] === 'string' ? (flags['allowlist'] as string).split(',').map((s) => s.trim()) : undefined,
    verbose: Boolean(flags['verbose']),
  };

  const result = await scan(opts);
  const useColor = shouldUseColor(flags);
  let out: string;
  if (format === 'json') {
    out = formatJson(result.reports);
  } else if (format === 'markdown') {
    out = formatMarkdown(result.reports);
  } else {
    out = formatTable(result.reports, { useColor, verbose: opts.verbose });
    out += `\n\nScanned ${result.totalScanned} extension(s). Highest risk: ${result.highestRisk}.`;
  }

  await writeOutput(out, flags);

  if (result.highestRisk >= 70) exitWarn();
  exitOk();
}

async function runVerify(parsed: ParsedArgs): Promise<void> {
  const id = parsed.positional[0];
  if (!id) {
    console.error('Error: extensionguard verify <publisher.name> [--version <v>]');
    exitErr();
  }
  const flags = parsed.flags;
  const version = typeof flags['version'] === 'string' ? (flags['version'] as string) : undefined;
  const noNetwork = Boolean(flags['no-network']);

  const report = await verify(id, { version, noNetwork });
  const useColor = shouldUseColor(flags);
  const format = getFormatFlag(flags, ['table', 'json']);
  const out = format === 'json' ? formatJson([report]) : formatTable([report], { useColor, verbose: true });
  await writeOutput(out, flags);

  if (report.score >= 70) exitWarn();
  exitOk();
}

async function runList(parsed: ParsedArgs): Promise<void> {
  const editor = getEditorFlag(parsed.flags);
  const exts = await discoverExtensions({ editor });
  const format = getFormatFlag(parsed.flags, ['table', 'json']);
  if (format === 'json') {
    await writeOutput(JSON.stringify(exts.map(({ manifest, ...rest }) => rest), null, 2), parsed.flags);
  } else {
    const lines = exts.map((e) => `${e.id}@${e.version}  (${e.editor})`).join('\n');
    await writeOutput(lines || 'No extensions found.', parsed.flags);
  }
}

async function runFreeze(parsed: ParsedArgs): Promise<void> {
  const flags = parsed.flags;
  const editor = getEditorFlag(flags);
  const lockfilePath = typeof flags['lockfile'] === 'string' ? (flags['lockfile'] as string) :
                       typeof flags['output'] === 'string' ? (flags['output'] as string) :
                       path.resolve('extensionguard.lock');

  if (flags['check']) {
    if (!existsSync(lockfilePath)) {
      console.error(`Lockfile not found: ${lockfilePath}`);
      exitErr();
    }
    const lock: FreezeLockfile = JSON.parse(await readFile(lockfilePath, 'utf8'));
    const current = await discoverExtensions({ editor });
    const drift: string[] = [];
    const currentMap = new Map(current.map((e) => [e.id, e.version]));
    for (const [id, info] of Object.entries(lock.extensions)) {
      const v = currentMap.get(id);
      if (v === undefined) drift.push(`REMOVED: ${id}@${info.version}`);
      else if (v !== info.version) drift.push(`CHANGED: ${id} ${info.version} -> ${v}`);
    }
    for (const [id, v] of currentMap) {
      if (!(id in lock.extensions)) drift.push(`ADDED:   ${id}@${v}`);
    }
    if (drift.length === 0) {
      console.log('OK: No drift detected.');
      exitOk();
    } else {
      console.log(`Drift detected (${drift.length} change${drift.length === 1 ? '' : 's'}):`);
      for (const line of drift) console.log(`  ${line}`);
      exitWarn();
    }
  } else {
    const exts = await discoverExtensions({ editor });
    const lock: FreezeLockfile = {
      generatedAt: new Date().toISOString(),
      generatedBy: `extensionguard@${VERSION}`,
      extensions: Object.fromEntries(exts.map((e) => [e.id, { version: e.version, editor: e.editor }])),
    };
    await writeFile(lockfilePath, JSON.stringify(lock, null, 2));
    console.log(`Wrote ${exts.length} extension(s) to ${lockfilePath}`);
    exitOk();
  }
}

async function runReport(parsed: ParsedArgs): Promise<void> {
  const flags = { ...parsed.flags, format: 'markdown' };
  await runScan({ ...parsed, flags });
}

async function writeOutput(text: string, flags: Record<string, string | boolean>): Promise<void> {
  const out = flags['output'];
  if (typeof out === 'string') {
    await writeFile(out, text + (text.endsWith('\n') ? '' : '\n'));
  } else {
    process.stdout.write(text + '\n');
  }
}

export async function run(argv: string[] = process.argv.slice(2)): Promise<void> {
  const parsed = parseArgs(argv);

  // Help/version short-circuits
  if (parsed.flags['help'] || parsed.flags['h'] || parsed.command === 'help') {
    printHelp();
    return exitOk();
  }
  if (parsed.flags['version'] || parsed.flags['v'] || parsed.command === 'version') {
    console.log(VERSION);
    return exitOk();
  }

  try {
    switch (parsed.command) {
      case 'scan':   return await runScan(parsed);
      case 'verify': return await runVerify(parsed);
      case 'list':   return await runList(parsed);
      case 'freeze': return await runFreeze(parsed);
      case 'report': return await runReport(parsed);
      case 'watch':
        console.error('extensionguard watch is not yet implemented in v0.1. Use "scan" in a loop.');
        return exitErr();
      default:
        console.error(`Unknown command: "${parsed.command}". Run "extensionguard help" for usage.`);
        return exitErr();
    }
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    if (parsed.flags['verbose'] && err instanceof Error && err.stack) {
      console.error(err.stack);
    }
    return exitErr();
  }
}

// Allow direct invocation when running this file as a script
// (the bin/ wrapper also calls run()).
if (require.main === module) {
  run().catch((err) => {
    console.error(err);
    process.exit(2);
  });
}
