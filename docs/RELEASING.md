# Releasing

Steps for a release of `@akrodyn/wise-mcp-server`, using 1.0.0 as the example. Run them from the
repository root on the maintainer's machine.

## 1. Version and changelog

The version lives in four places and `src/version.test.ts` fails if they disagree:
`src/package.json`, `src/package-lock.json`, `manifest.json`, `src/version.ts`.
Move `## [Unreleased]` in `CHANGELOG.md` to `## [x.y.z] - date`.

## 2. Check

```bash
cd src
npm ci
npx tsc --noEmit
npx vitest run
# A/B against the Python reference (recommended before every release):
WISE_AB_PYTHON=/path/to/venv/bin/python npx vitest run
```

## 3. Build the Claude Desktop extension

```bash
cd src
npm run build && npm run bundle:mcpb && npm run copy:bundle   # also writes ../THIRD_PARTY_NOTICES.txt
cd ..
npx @anthropic-ai/mcpb validate manifest.json
npx @anthropic-ai/mcpb pack . wise-mcp-server-1.0.0.mcpb
shasum -a 256 wise-mcp-server-1.0.0.mcpb > SHA256SUMS.txt
```

`unzip -l wise-mcp-server-1.0.0.mcpb` must list only `manifest.json`, `README.md`, `LICENSE`,
`THIRD_PARTY_NOTICES.txt`, `dist/index.js`, `dist/index.mjs` and `dist/package.json`.
No `.env`, no keys, no audit log.

## 4. Tag and publish

```bash
git tag -a v1.0.0 -m "v1.0.0"
git push origin main --follow-tags
gh release create v1.0.0 -R AkroBJ/wise-mcp-server --title "v1.0.0" \
  --notes-file CHANGELOG.md wise-mcp-server-1.0.0.mcpb SHA256SUMS.txt
```
