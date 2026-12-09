# Design notes

## Metadata freshness and caching

CodeList and CodeViewer responses are cached for 10 minutes; at most 100 documents are kept, least recently used first out. Concurrent calls for the same CodeList or document share one in-flight request. Failures are not cached. Tools that answer from CodeList metadata (`search_standard`, `search_standard_dual`, `latest_check`, `verify_citation`) report `metadataFetchedAt`, the time the list they used was fetched, so a caller can see how old it is. KCSC publishes revisions on a scale of days, so a list up to 10 minutes old is not a practical freshness risk. A client built with `codeListTtlMs: 0` / `documentTtlMs: 0` refetches every time.

This replaces an earlier decision not to cache completed responses. That decision was undone by its own sharing rule: requests carrying an abort signal were kept out of the shared request, and the MCP SDK passes a signal on every tool call, so no MCP call ever shared or reused the CodeList. On 2026-12-08, 30 concurrent agents calling the deployed server hit the 15-second request deadline on almost every KCSC call. A simulated run of the same load against an upstream that serves four requests at a time and takes 1.5 s each made 45 upstream requests with a slowest call of 18 s before the change, and 2 upstream requests with a slowest call of 3 s after it.

Every caller now joins the shared request. A caller that aborts stops waiting at once; the upstream request is aborted only when the last waiting caller has left.

The remote endpoint builds a client per request so that no API key outlives its request. All requests share one process-wide response cache. Standard data is public and does not depend on the key that fetched it. The trade-off: a caller with an invalid key is served whatever is already cached without KCSC checking that key. Anything not cached is fetched with the caller's own key.

## Clause retrieval

Candidate documents are read four at a time. They used to be read one after another, which was fast (156–683 ms for five candidates) while KCSC responded quickly. Under load, five sequential cold reads could outlast the 30-second budget, and the later candidates were reported as budget failures. The cache keeps repeat reads off KCSC, so concurrent cold reads add load only once per document.

The clause search has a 30-second total budget in addition to the per-request timeout. Candidates not read before the budget expires are reported as failures so callers can see that the result is incomplete.

## Search scope

Candidate discovery uses CodeList names and classification paths, not a full-text index. When metadata does not identify a candidate, the service reports `unresolved` instead of interpreting an empty clause list as a negative finding.
