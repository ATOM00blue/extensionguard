/**
 * Output formatters: table, JSON, markdown.
 */

import type { RiskReport } from './types.js';

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  magenta: '\x1b[35m',
};

function colorize(text: string, color: keyof typeof ANSI, useColor: boolean): string {
  if (!useColor) return text;
  return `${ANSI[color]}${text}${ANSI.reset}`;
}

export function levelColor(level: RiskReport['level']): keyof typeof ANSI {
  switch (level) {
    case 'severe': return 'red';
    case 'critical': return 'red';
    case 'high': return 'yellow';
    case 'moderate': return 'yellow';
    case 'low': return 'green';
  }
}

export interface FormatOptions {
  useColor?: boolean;
  verbose?: boolean;
}

export function formatTable(reports: RiskReport[], opts: FormatOptions = {}): string {
  const useColor = opts.useColor !== false;
  if (reports.length === 0) {
    return colorize('No extensions matched your scan filters.', 'dim', useColor);
  }

  const rows = reports.map((r) => ({
    id: r.extension.id,
    version: r.extension.version,
    score: r.score,
    level: r.level,
    editor: r.extension.editor,
    topReason: r.signals.filter((s) => s.points > 0).sort((a, b) => b.points - a.points)[0]?.reason ?? '-',
  }));

  const widths = {
    id: Math.max(3, ...rows.map((r) => r.id.length)),
    version: Math.max(7, ...rows.map((r) => r.version.length)),
    score: 5,
    level: 8,
    editor: 6,
  };

  const header = [
    'ID'.padEnd(widths.id),
    'VERSION'.padEnd(widths.version),
    'RISK'.padEnd(widths.score),
    'LEVEL'.padEnd(widths.level),
    'EDITOR'.padEnd(widths.editor),
    'TOP SIGNAL',
  ].join('  ');

  const sep = '-'.repeat(header.length);

  const body = rows.map((r) => {
    const lvlText = r.level.toUpperCase().padEnd(widths.level);
    const lvlColored = colorize(lvlText, levelColor(r.level), useColor);
    const scoreColored = colorize(String(r.score).padEnd(widths.score), levelColor(r.level), useColor);
    return [
      r.id.padEnd(widths.id),
      r.version.padEnd(widths.version),
      scoreColored,
      lvlColored,
      r.editor.padEnd(widths.editor),
      r.topReason,
    ].join('  ');
  });

  const out = [colorize(header, 'bold', useColor), sep, ...body].join('\n');

  if (opts.verbose) {
    const detail = reports.map((r) => formatVerbose(r, useColor)).join('\n');
    return `${out}\n\n${detail}`;
  }
  return out;
}

function formatVerbose(report: RiskReport, useColor: boolean): string {
  const header = colorize(`[${report.score}] ${report.extension.id}@${report.extension.version} (${report.level})`, 'bold', useColor);
  const sigLines = report.signals
    .filter((s) => s.points > 0 || s.degraded)
    .map((s) => `  - ${s.reason} (+${s.points} / ${s.weight}${s.degraded ? ', degraded' : ''})`);
  const recs = report.recommendations.length
    ? ['  Recommendations:', ...report.recommendations.map((r) => `    * ${r}`)]
    : [];
  return [header, ...sigLines, ...recs].join('\n');
}

export function formatJson(reports: RiskReport[]): string {
  return JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      tool: 'extensionguard',
      version: '0.1.0',
      reports: reports.map((r) => ({
        id: r.extension.id,
        version: r.extension.version,
        editor: r.extension.editor,
        path: r.extension.path,
        score: r.score,
        level: r.level,
        signals: r.signals,
        recommendations: r.recommendations,
        marketplace: r.marketplace
          ? {
              isDomainVerified: r.marketplace.isDomainVerified,
              installCount: r.marketplace.installCount,
              latestVersion: r.marketplace.latestVersion,
            }
          : null,
      })),
    },
    null,
    2,
  );
}

export function formatMarkdown(reports: RiskReport[]): string {
  const lines: string[] = [];
  lines.push('# ExtensionGuard Report');
  lines.push('');
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push('');
  lines.push(`Total extensions scanned: **${reports.length}**`);
  if (reports.length === 0) return lines.join('\n');

  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push('| ID | Version | Score | Level |');
  lines.push('|---|---|---|---|');
  for (const r of reports) {
    lines.push(`| \`${r.extension.id}\` | ${r.extension.version} | ${r.score} | ${r.level.toUpperCase()} |`);
  }

  lines.push('');
  lines.push('## Details');
  lines.push('');
  for (const r of reports) {
    lines.push(`### \`${r.extension.id}\`@${r.extension.version}`);
    lines.push('');
    lines.push(`**Risk score: ${r.score} (${r.level.toUpperCase()})**`);
    lines.push('');
    if (r.signals.some((s) => s.points > 0 || s.degraded)) {
      lines.push('**Signals:**');
      lines.push('');
      for (const s of r.signals.filter((x) => x.points > 0 || x.degraded)) {
        lines.push(`- \`${s.key}\`: +${s.points}/${s.weight}${s.degraded ? ' _(degraded)_' : ''} - ${s.reason}`);
      }
      lines.push('');
    }
    if (r.recommendations.length) {
      lines.push('**Recommendations:**');
      lines.push('');
      for (const rec of r.recommendations) lines.push(`- ${rec}`);
      lines.push('');
    }
  }
  return lines.join('\n');
}
