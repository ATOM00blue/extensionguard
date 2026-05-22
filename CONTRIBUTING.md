# Contributing to ExtensionGuard

Thanks for considering a contribution! This is a security tool that runs on
developer machines worldwide, so we hold the bar high for correctness and
clarity.

## Development setup

```bash
git clone https://github.com/ATOM00blue/extensionguard.git
cd extensionguard
npm install
npm test
npm run build
node bin/extensionguard.js help
```

## What we want

- **New detection signals** for real-world attack patterns (open an issue
  describing the pattern first; many ideas turn out to overlap with existing
  signals after analysis)
- **False-positive reports** for trusted extensions hitting > 50 risk score
  without good reason
- **Bug reports** with reproducible steps (Windows, macOS, Linux)
- **Doc improvements** — examples, comparisons, real-world usage

## What we will *not* accept (without prior discussion)

- Vendor-specific allowlists in code (the user's `--allowlist` flag is the
  right place)
- Adding heavyweight runtime dependencies (we keep the dep tree minimal as a
  security tool)
- Telemetry, analytics, or any network call that isn't a public API for
  scoring

## Pull request checklist

- [ ] Tests added or updated (`npm test` passes)
- [ ] Type-check passes (`npm run build`)
- [ ] No new runtime dependencies (devDependencies are okay if justified)
- [ ] If adding a signal: documented in `README.md` "What it detects"
- [ ] If touching scoring: explain the weight choice in the PR description

## Reporting a malicious extension

If you discover an actively malicious extension on the marketplace:

1. **Report it to the marketplace first** (Microsoft VS Code Marketplace or
   Open VSX) — they have takedown power.
2. Open an issue here so we can add an integration test fixture.
3. If you have a hash of the malicious VSIX, include it.

We do **not** publish IOC lists in this repository. Use a dedicated
threat-intel feed for that.

## License

By contributing, you agree your contributions will be licensed under the
[MIT License](LICENSE).
