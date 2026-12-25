# Changelog

## 2.0.0 - 2026-12-14

First release published to npm as `kcsc-standards-mcp`. This major version groups the public contract changes made since 1.0.0.

### Breaking

- `get_standard` omits source HTML by default; request `include_html: true` to include it. Its text
  response is now a short status line, while the document is returned once in `structuredContent`.
- `latest_check` no longer returns `latestKnown`, which duplicated `exists` and implied a version
  comparison the API does not provide.
- The package now depends on Zod 4. Consumers using the exported Zod schemas should use Zod 4.

### Added

- MCP Registry metadata: `mcpName` in `package.json` and `server.json` for `io.github.timetreess/kcsc-standards-mcp`.
- `kcsc-standards-mcp` command, the same stdio server as `kcsc-mcp`, so `npx -y kcsc-standards-mcp` starts the server.
  With only differently named commands, npx could not tell which one to run.
- KCSC responses are cached: CodeList and CodeViewer documents for 10 minutes, up to 100 documents (LRU), errors
  never. MCP tool calls now share in-flight requests too. They used to bypass sharing because every MCP call carries
  an abort signal, so each call downloaded the full CodeList and 30 concurrent agents drove KCSC into 15-second
  timeouts. A caller that cancels no longer cancels the request for others; the upstream request is aborted when the
  last waiting caller leaves. The remote endpoint shares one cache across requests while still discarding each
  caller's key. `search_standard`, `search_standard_dual`, `latest_check` and `verify_citation` report
  `metadataFetchedAt`. New `KcscClient` options: `codeListTtlMs`, `documentTtlMs`, `documentCacheSize`, `cache`
  (`KcscResponseCache`), `now`; new `clearCache()` and `codeListFetchedAt`.
- `find_clause` reads candidate documents four at a time instead of one after another, so slow responses fit within
  the 30-second budget.

- `verify_citation` / `kcsc verify` now check clauses, not only codes. A clause, paragraph, table or figure written
  right after the code (`KDS 11 50 15 4.2.3`, `KDS 21 30 00 3.3.8(3)`, `KDS 21 30 00 표 3.2-1`) is looked up in the
  current CodeViewer body. Each citation carries `verificationLevel` (`code-not-found`, `code-only`,
  `clause-unchecked`, `clause-not-found`, `clause-found`), `clauseCheck` (title, matched labels, excerpt),
  the citing `context`, and `contentMatch: "not-evaluated"`. Before this, a made-up clause such as
  `KDS 21 30 00 1.9.99` passed because only the code was checked. New inputs: `check_clauses` (default true) and
  `max_documents` (default 10); CLI flag `--no-clauses`. Numbers followed by a unit or comparison word
  (`1.5배 이상`, `1.2 m`) are not read as clauses.

- Remote Streamable HTTP endpoint (`src/http/handler.ts`, `kcsc-mcp-http`) and Vercel deployment config so the tools can be added to Claude on the web as a custom connector. Each request carries its own KCSC key via `?key=` or the `x-kcsc-api-key` header; keyless requests are rejected with 401.

- `ClauseFinder.findClauseWithDiagnostics()` returns `{ clauses, failures, searchScope, searchedCodes, scopeNote }`.
  `find_clause` reports the same fields, and `kcsc clause` prints the scope note on stderr.
- `StandardDocument.evidenceGaps` lists evidence fields KCSC did not supply (for example a missing
  standard name or revision date).
- `ApplicabilityResult.evidence` reports each matched keyword with where it was found.
- Default 15s per-request deadline (`KcscClient` `requestTimeoutMs`) and caller cancellation via
  `signal`. `KcscClientError.reason` distinguishes http, timeout, cancelled, transport, invalid-json,
  and invalid-response.
- Default 30s total budget for a clause search (`ClauseFinder` `totalTimeoutMs`), so waiting time no
  longer scales with the number of candidates. Candidates left unread are reported in `failures`.
- MCP tools publish real output schemas, so malformed payloads are rejected instead of shipped.
- `get_standard` supports table-of-contents mode and exact section-label filtering.
- `find_clause` has a separate `candidate_limit` so document retrieval is independent from the
  maximum number of returned clauses.
- CLI supports per-command `--help`, `--version`, and `--json`; unknown options return an error.
- `npm run verify:package` verifies the packed artifact's CLI and stdio entry points.

### Changed

- Malformed KCSC responses now raise an error instead of being read as an empty result or a missing document.
- Clause search failure is reported: total retrieval failure errors out, partial failure returns
  `failures` alongside the evidence that did load.
- `원문 직접 근거` is used only when body text, standard name, and revision date are all confirmed;
  otherwise the result is `관련 조항 추론`.
- Superscripts, subscripts, and images survive HTML normalization as `^`, `_`, and `[그림: …]`.
- `kcsc get` prints every clause and reports the clause count instead of silently truncating at 30.
- Candidate discovery expands query synonyms, and single-syllable applicability keywords were removed.
- Concurrent metadata reads share one in-flight `CodeList` request.
- Search ranks standard names above classification paths and ignores generic request words.
- `.env` loading is limited to the package root or a path explicitly selected with `KCSC_ENV_FILE`.
- The CLI and MCP server read their version from `package.json`.

### Fixed

- `sectionPath` could contain empty entries when the first heading had a deep level.
- `check_applicability` responses are shaped correctly in the published schema.
- A clause search could wait indefinitely when several candidate documents each hit the per-request
  deadline.

### Security

- Updated `@modelcontextprotocol/sdk` and Zod, and refreshed transitive dependencies.
- Updated `cross-spawn`, a dependency of the MCP SDK, from 7.0.6 to 7.1.2 to fix Windows command and argument
  injection advisories (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f). `npm audit --omit=dev`
  reports no known vulnerabilities in production dependencies.

## 1.0.0 - 2026-05-05

Initial open-source release under the MIT License.

### Added

- KCSC OpenAPI client for `CodeList` and `CodeViewer`.
- Standard code parsing for KDS, KCS, and specialty standard families.
- CLI commands: `search`, `searchdual`, `get`, `clause`, `applicable`, `latest`, and `verify`.
- MCP stdio server with read-only tools:
  - `search_standard`
  - `search_standard_dual`
  - `get_standard`
  - `find_clause`
  - `check_applicability`
  - `latest_check`
  - `verify_citation`
- Fixture-based unit tests for core logic.
- Advisory applicability caveats for contract documents, special specifications, owner requirements, and professional engineering review.

### Notes

- Historical version comparison is not included because the currently supported KCSC OpenAPI endpoints do not expose previous document bodies.
- `latest_check` confirms presence in current KCSC metadata only; it does not determine project contractual applicability.
