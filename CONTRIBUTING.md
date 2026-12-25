# Contributing

Thank you for helping improve KCSC Standards MCP/CLI.

## Development Setup

```bash
git clone https://github.com/timetreess/KCSC-MCP-CLI.git
cd KCSC-MCP-CLI
npm ci
cp .env.example .env
```

Set `KCSC_API_KEY` in the repository's `.env` for local API usage. Unit tests use fixtures and do not require network access.

## Scripts

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run verify:package
```

Run all five before opening a pull request. `verify:package` packs the tarball, installs it into a
throwaway directory, and runs the shipped `kcsc` CLI and `kcsc-mcp` stdio server. It needs no API key
and sends no request, so it is safe in CI.

When changing MCP tool results, update the output schemas in `src/mcp/schemas.ts` to match. The SDK
rejects any `structuredContent` that fails its tool's declared schema, so a mismatch breaks the tool
at runtime rather than silently shipping.

## Releasing

1. Set the same version in `package.json`, `package-lock.json` and `server.json` (both `version` fields).
   `verify:package` fails when `package.json` and `server.json` disagree.
2. Merge, then create the GitHub release. The Release workflow publishes the package to npm.
3. Once that version is on npm, publish `server.json` to the
   [MCP Registry](https://modelcontextprotocol.io/registry/quickstart) from the repository root:

```bash
mcp-publisher validate
mcp-publisher login github
mcp-publisher publish
```

The registry reads `mcpName` from the published npm version, so npm must come first. A published registry
version cannot be edited; metadata changes need a new version.

## Pull Request Guidelines

1. Keep changes focused and evidence-oriented.
2. Add or update tests for behavior changes.
3. Do not commit `.env`, API keys, credentials, or proprietary project documents.
4. Preserve engineering caveats: this tool provides standards evidence, not final professional approval.

## Code Constraints

- No `as any`, `@ts-ignore`, or `@ts-expect-error`.
- No empty catch blocks.
- Do not fabricate standards, clauses, version history, or source URLs.
- Keep CLI and MCP behavior backed by shared core services.
