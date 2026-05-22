# 🛡️ ExtensionGuard

> **Audit your VS Code / Cursor extensions for supply-chain risk before they run.**

[![CI](https://github.com/ATOM00blue/extensionguard/actions/workflows/ci.yml/badge.svg)](https://github.com/ATOM00blue/extensionguard/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/extensionguard.svg)](https://www.npmjs.com/package/extensionguard)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](package.json)

```bash
npx extensionguard scan
```

No account. No cloud. No data leaves your machine.

---

## Why this exists

On **May 18, 2026**, the threat group TeamPCP published a [poisoned Nx Console VS Code extension](https://thehackernews.com/2026/05/github-internal-repositories-breached.html) (v18.95.0) to the Microsoft Visual Studio Marketplace. It was live for **18 minutes**. A single GitHub employee whose machine auto-updated was enough to exfiltrate **~3,800 internal GitHub repositories** — including credentials, npm tokens, AWS keys, and SSH keys.

The marketplace ran a virus scan. It missed it. So did every other tool on that machine.

**ExtensionGuard is a local-first CLI** that scores your installed extensions against the exact attack patterns this attack used: poisoned updates after long quiet periods, suspicious activation events, post-install scripts, embedded executables, sideloaded VSIX, source-repo mismatches, and unverified publishers.

It is **not** a sandbox. It is **not** a SAST. It is the missing pre-flight check before you trust an update.

---

## Quick start

### Run without installing

```bash
npx extensionguard scan
```

### Install globally

```bash
npm install -g extensionguard
extensionguard scan
```

### Use in CI

```bash
# Exits 1 if any extension scores >= 70
extensionguard scan --min-risk 70 --format json --output report.json
```

---

## What it detects

| Signal | Why it matters |
|---|---|
| **`*` activation** | Extension can run on every event the editor fires |
| **`onStartupFinished` activation** | Extension runs immediately at editor launch |
| **`postinstall` / `preinstall` scripts** | Run with your user privileges, often without notice |
| **Recent burst update after long quiet period** | The exact pattern used by the Nx Console attack |
| **Installed version > marketplace latest** | Likely a sideloaded or poisoned VSIX |
| **Sideloaded extension** | No marketplace presence; harder to verify provenance |
| **Suspicious files in extension root** | `.exe`, `.dll`, `.so`, `.dylib`, `.py`, `.sh`, `.ps1`, `.bat`, etc. |
| **Unverified publisher** | Domain not verified by Microsoft |
| **Low install count + new publisher** | Common typosquatting indicator |
| **Source repo mismatch** | Repo has no matching tag for installed version |
| **Unparseable manifest** | Cannot validate contents — assume hostile |

Scores are 0–100, capped, and broken down per signal so you can audit the score yourself with `--verbose`.

---

## Commands

```text
extensionguard scan            Score all installed extensions
extensionguard verify <id>     Check a single extension before install
extensionguard list            List discovered extensions only
extensionguard freeze          Snapshot installed versions to a lockfile
extensionguard freeze --check  Detect any drift from a saved lockfile
extensionguard report          Markdown report of full scan
```

### Common options

```text
--editor <vscode|cursor|all>    Default: all
--min-risk <0-100>              Filter results by minimum risk score
--format <table|json|markdown>  Default: table for stdout
--no-network                    Skip Marketplace and GitHub API calls
--output <path>                 Write to a file instead of stdout
--allowlist <ids>               Comma-separated trusted ids (capped at risk 20)
--verbose                       Per-signal breakdown for every extension
--no-color                      Disable ANSI colors
```

### Examples

```bash
# JSON output for piping into another tool
extensionguard scan --format json | jq '.reports[] | select(.score >= 50)'

# Lock current versions
extensionguard freeze --output extensionguard.lock

# Fail CI if any extension changed since the lockfile was made
extensionguard freeze --check

# Verify nrwl.angular-console before installing
extensionguard verify nrwl.angular-console
```

---

## Risk levels

| Score | Level | Meaning |
|---|---|---|
| 0–29 | LOW | No action needed |
| 30–49 | MODERATE | Informational |
| 50–69 | HIGH | Review recommended |
| 70–89 | CRITICAL | Disable until verified |
| 90–100 | SEVERE | Likely malicious — remove |

**Exit codes:** `0` if no extension scores ≥ 70, `1` if any extension scores ≥ 70, `2` on tool error. Use `--min-risk 70` in CI.

---

## How it compares

| Tool | Approach | Open Source | Pricing | Key limitation |
|---|---|---|---|---|
| **ExtensionGuard** (this) | **Local CLI** | **MIT** | **Free** | No dynamic / sandbox analysis (yet) |
| Snyk Code | IDE extension | No | Freemium | Scans *your* code, not extensions |
| Aikido | SaaS platform | No | Paid | No dedicated extension auditing |
| Microsoft Marketplace | Virus scan on publish | No | N/A | Missed Nx Console (18 min window) |
| Manual review | You read the source | — | Your time | Doesn't scale past a few extensions |

ExtensionGuard is intentionally narrow: it does **one thing well** — score the trust of your installed extensions in seconds, with zero infrastructure.

---

## Limitations (be skeptical of any tool that doesn't list these)

- **No dynamic / runtime analysis.** A payload that only activates on a specific user action may evade us.
- **No JavaScript AST analysis.** We use signal-based heuristics, not semantic code review.
- **Not a sandbox.** ExtensionGuard reports — *you* uninstall.
- **Marketplace API is undocumented.** The query format may change without notice. We degrade gracefully.
- **GitHub unauthenticated rate limit is 60/hour.** Pass `--github-token` or set `GITHUB_TOKEN` for full repo verification at scale.
- **Allowlists are honor-system.** If you allowlist a malicious extension, that's on you.

---

## Roadmap

- [x] v0.1: scan, verify, list, freeze, report (local heuristics + Marketplace API)
- [ ] v0.2: GitHub Action wrapper
- [ ] v0.2: `watch` command (live filesystem monitoring)
- [ ] v0.3: Extension diff between versions (highlight new permissions in updates)
- [ ] v0.3: Optional Open VSX support
- [ ] v0.4: YARA-style community detection rules in `rules/*.yml`
- [ ] v0.5: Companion VS Code extension (scan-on-install)
- [ ] v1.0: Lightweight extension-host sandbox profiling

---

## Programmatic API

```ts
import { scan, verify } from 'extensionguard';

const result = await scan({ minRisk: 50 });
for (const r of result.reports) {
  console.log(r.extension.id, r.score, r.level);
}

const single = await verify('nrwl.angular-console');
console.log(single.score);
```

Full type definitions are exported from the package root.

---

## Contributing

Contributions welcome — especially new detection rules and false-positive reports.

```bash
git clone https://github.com/ATOM00blue/extensionguard.git
cd extensionguard
npm install
npm test
npm run build
node bin/extensionguard.js scan
```

If you find a poisoned extension in the wild, please open an issue with the extension id and the version you observed. We'll add an integration test.

---

## License

[MIT](LICENSE) — use it, fork it, ship it in your enterprise toolchain.

---

*Built in response to the May 2026 GitHub / TeamPCP / Nx Console supply-chain attack. The internet would be safer if marketplaces did this for us, but they don't, so here we are.*
