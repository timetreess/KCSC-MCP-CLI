import type { KcscListItem, KcscViewerItem, StandardCodeType } from "./kcsc-types.js";

export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  readonly statusText: string;
  json(): Promise<unknown>;
}

export interface FetchLikeOptions {
  readonly signal?: AbortSignal;
}

export type FetchLike = (url: string, options?: FetchLikeOptions) => Promise<FetchResponseLike>;

export class KcscClientError extends Error {
  constructor(message: string, readonly reason: "http" | "timeout" | "cancelled" | "transport" | "invalid-json" | "invalid-response" = "transport") {
    super(message);
    this.name = "KcscClientError";
  }
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
/** CodeList changes when KCSC publishes a revision, which happens on a scale of days, not minutes. */
export const DEFAULT_CODE_LIST_TTL_MS = 10 * 60_000;
export const DEFAULT_DOCUMENT_TTL_MS = 10 * 60_000;
export const DEFAULT_DOCUMENT_CACHE_SIZE = 100;

export interface KcscClientOptions {
  readonly apiKey: string;
  readonly fetchFn?: FetchLike;
  readonly baseUrl?: string;
  /** Deadline applied to a single KCSC request. Set to 0 to wait indefinitely. */
  readonly requestTimeoutMs?: number;
  /** How long a fetched CodeList is reused. Set to 0 to always refetch (concurrent callers still share one request). */
  readonly codeListTtlMs?: number;
  /** How long a fetched CodeViewer document is reused. Set to 0 to always refetch. */
  readonly documentTtlMs?: number;
  /** Maximum number of cached CodeViewer documents; the least recently used one is evicted first. */
  readonly documentCacheSize?: number;
  /** Response cache to use. Defaults to a cache owned by this client alone. */
  readonly cache?: KcscResponseCache;
  /** Clock used for cache expiry. Tests inject a fake clock. */
  readonly now?: () => number;
}

export interface SharedRequest<T> {
  readonly promise: Promise<T>;
  readonly controller: AbortController;
  /** Callers still waiting. Callers without a signal can never leave, so they keep the request alive. */
  waiters: number;
}

export interface CacheEntry<T> {
  readonly value: T;
  readonly fetchedAt: number;
}

/**
 * Cached KCSC responses and in-flight requests. Each client owns one by default. Pass the same
 * instance to several clients (the remote endpoint builds a client per request) so they share
 * responses. It stores standard data only, never an API key.
 */
export class KcscResponseCache {
  codeListRequest: SharedRequest<readonly KcscListItem[]> | undefined;
  codeList: CacheEntry<readonly KcscListItem[]> | undefined;
  readonly documentRequests = new Map<string, SharedRequest<KcscViewerItem | null>>();
  readonly documents = new Map<string, CacheEntry<KcscViewerItem | null>>();

  clear(): void {
    this.codeList = undefined;
    this.documents.clear();
  }
}

export interface KcscRequestOptions {
  readonly signal?: AbortSignal;
}

export class KcscClient {
  /**
   * Every MCP tool call carries an abort signal, so sharing only unsignalled requests meant no MCP call
   * ever shared or reused the CodeList: each call downloaded the full list again, and concurrent agents
   * pushed KCSC into 15 s timeouts. Now every caller joins the shared request. A caller that aborts
   * stops waiting at once; the upstream request is aborted only when the last waiting caller has left.
   */
  private readonly cache: KcscResponseCache;

  private readonly apiKey: string;
  private readonly fetchFn: FetchLike;
  private readonly baseUrl: string;
  private readonly requestTimeoutMs: number;
  private readonly codeListTtlMs: number;
  private readonly documentTtlMs: number;
  private readonly documentCacheSize: number;
  private readonly now: () => number;

  constructor(options: KcscClientOptions) {
    if (!options.apiKey.trim()) {
      throw new KcscClientError("KCSC_API_KEY is required to call KCSC OpenAPI.");
    }

    this.apiKey = options.apiKey;
    this.fetchFn = options.fetchFn ?? fetch;
    this.baseUrl = options.baseUrl ?? "https://kcsc.re.kr/OpenApi";
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.codeListTtlMs = Math.max(0, options.codeListTtlMs ?? DEFAULT_CODE_LIST_TTL_MS);
    this.documentTtlMs = Math.max(0, options.documentTtlMs ?? DEFAULT_DOCUMENT_TTL_MS);
    this.documentCacheSize = Math.max(0, options.documentCacheSize ?? DEFAULT_DOCUMENT_CACHE_SIZE);
    this.now = options.now ?? Date.now;
    this.cache = options.cache ?? new KcscResponseCache();
  }

  buildCodeListUrl(redactKey = false): string {
    return `${this.baseUrl}/CodeList?key=${redactKey ? "REDACTED" : encodeURIComponent(this.apiKey)}`;
  }

  buildCodeViewerUrl(type: StandardCodeType | string, code: string, redactKey = false): string {
    return `${this.baseUrl}/CodeViewer/${encodeURIComponent(type)}/${encodeURIComponent(code)}?key=${redactKey ? "REDACTED" : encodeURIComponent(this.apiKey)}`;
  }

  /** When the CodeList currently served from cache was fetched from KCSC, or undefined if none is cached. */
  get codeListFetchedAt(): string | undefined {
    return this.cache.codeList ? new Date(this.cache.codeList.fetchedAt).toISOString() : undefined;
  }

  /** Drops every cached CodeList and document. In-flight requests are left to finish. */
  clearCache(): void {
    this.cache.clear();
  }

  async fetchCodeList(options: KcscRequestOptions = {}): Promise<readonly KcscListItem[]> {
    throwIfCancelled(options.signal);
    if (this.cache.codeList && this.isFresh(this.cache.codeList, this.codeListTtlMs)) {
      return this.cache.codeList.value;
    }
    let shared = this.cache.codeListRequest;
    if (!shared) {
      const created = this.startShared((signal) => this.getJson(this.buildCodeListUrl(), { signal }).then((data) => {
        const items = parseCodeListResponse(data);
        if (this.codeListTtlMs > 0) {
          this.cache.codeList = { value: items, fetchedAt: this.now() };
        }
        return items;
      }), () => {
        if (this.cache.codeListRequest === created) {
          this.cache.codeListRequest = undefined;
        }
      });
      this.cache.codeListRequest = created;
      shared = created;
    }
    return joinShared(shared, options.signal, () => {
      if (this.cache.codeListRequest === shared) {
        this.cache.codeListRequest = undefined;
      }
    });
  }

  async fetchCodeViewer(type: StandardCodeType | string, code: string, options: KcscRequestOptions = {}): Promise<KcscViewerItem | null> {
    throwIfCancelled(options.signal);
    const key = `${type.toUpperCase()}/${code}`;
    const cached = this.cache.documents.get(key);
    if (cached && this.isFresh(cached, this.documentTtlMs)) {
      // Re-insert so Map order tracks recency for LRU eviction.
      this.cache.documents.delete(key);
      this.cache.documents.set(key, cached);
      return cached.value;
    }

    let shared = this.cache.documentRequests.get(key);
    if (!shared) {
      const created = this.startShared((signal) => this.getJson(this.buildCodeViewerUrl(type, code), { signal }).then((data) => {
        const item = parseCodeViewerResponse(data);
        if (item && (item.codeType?.toUpperCase() !== type.toUpperCase() || item.code !== code)) {
          throw new KcscClientError("KCSC OpenAPI returned a document that does not match the requested standard code.", "invalid-response");
        }
        this.storeDocument(key, item);
        return item;
      }), () => {
        if (this.cache.documentRequests.get(key) === created) {
          this.cache.documentRequests.delete(key);
        }
      });
      this.cache.documentRequests.set(key, created);
      shared = created;
    }
    return joinShared(shared, options.signal, () => {
      if (this.cache.documentRequests.get(key) === shared) {
        this.cache.documentRequests.delete(key);
      }
    });
  }

  private startShared<T>(run: (signal: AbortSignal) => Promise<T>, settle: () => void): SharedRequest<T> {
    const controller = new AbortController();
    const promise = run(controller.signal).finally(settle);
    promise.catch(() => undefined);
    return { promise, controller, waiters: 0 };
  }

  private storeDocument(key: string, item: KcscViewerItem | null): void {
    if (this.documentTtlMs === 0 || this.documentCacheSize === 0) {
      return;
    }
    this.cache.documents.delete(key);
    this.cache.documents.set(key, { value: item, fetchedAt: this.now() });
    while (this.cache.documents.size > this.documentCacheSize) {
      const oldest = this.cache.documents.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.cache.documents.delete(oldest);
    }
  }

  private isFresh(entry: CacheEntry<unknown>, ttlMs: number): boolean {
    return ttlMs > 0 && this.now() - entry.fetchedAt < ttlMs;
  }

  toString(): string {
    return `KcscClient(${this.buildCodeListUrl(true)})`;
  }

  private async getJson(url: string, options: KcscRequestOptions): Promise<unknown> {
    if (options.signal?.aborted) {
      throw new KcscClientError("KCSC OpenAPI request was cancelled before it started.", "cancelled");
    }

    const controller = new AbortController();
    let rejectCancelled: ((reason: KcscClientError) => void) | undefined;
    const cancellation = new Promise<never>((_resolve, reject) => {
      rejectCancelled = reject;
    });
    const onCallerAbort = () => {
      controller.abort();
      rejectCancelled?.(new KcscClientError("KCSC OpenAPI request was cancelled by the caller.", "cancelled"));
    };
    options.signal?.addEventListener("abort", onCallerAbort, { once: true });

    const losers: Promise<never>[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (this.requestTimeoutMs > 0) {
      losers.push(new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new KcscClientError(`KCSC OpenAPI request timed out after ${this.requestTimeoutMs} ms.`, "timeout"));
        }, this.requestTimeoutMs);
      }));
    }
    if (options.signal) {
      losers.push(cancellation);
    }
    losers.forEach((loser) => loser.catch(() => undefined));

    const request = (async () => {
      const response = await this.fetchFn(url, { signal: controller.signal });
      if (!response.ok) {
        throw new KcscClientError(`KCSC OpenAPI request failed: HTTP ${response.status}`, "http");
      }
      try {
        return await response.json();
      } catch {
        throw new KcscClientError("KCSC OpenAPI returned invalid JSON.", "invalid-json");
      }
    })();
    request.catch(() => undefined);

    try {
      return await (losers.length > 0 ? Promise.race([request, ...losers]) : request);
    } catch (error) {
      throw this.requestError(options.signal, error);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      options.signal?.removeEventListener("abort", onCallerAbort);
    }
  }

  private requestError(callerSignal: AbortSignal | undefined, cause: unknown): KcscClientError {
    if (cause instanceof KcscClientError) {
      return cause;
    }
    if (callerSignal?.aborted) {
      return new KcscClientError("KCSC OpenAPI request was cancelled by the caller.", "cancelled");
    }
    return new KcscClientError("KCSC OpenAPI request failed before receiving a response.", "transport");
  }
}

function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new KcscClientError("KCSC OpenAPI request was cancelled before it started.", "cancelled");
  }
}

/**
 * Lets one caller stop waiting for a shared request. When the last waiting caller leaves, the upstream
 * request is aborted and `abandon` detaches it so a later caller starts a fresh one.
 */
function joinShared<T>(shared: SharedRequest<T>, signal: AbortSignal | undefined, abandon: () => void): Promise<T> {
  shared.waiters += 1;
  if (!signal) {
    return shared.promise;
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      shared.waiters -= 1;
      if (shared.waiters === 0) {
        abandon();
        shared.controller.abort();
      }
      reject(new KcscClientError("KCSC OpenAPI request was cancelled by the caller.", "cancelled"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    shared.promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

export function parseCodeListResponse(data: unknown): readonly KcscListItem[] {
  const items = responseItems(data, "CodeList");
  if (!items.every(isKcscListItem)) {
    throw new KcscClientError("Invalid KCSC CodeList response: malformed metadata item.", "invalid-response");
  }
  return items;
}

export function parseCodeViewerResponse(data: unknown): KcscViewerItem | null {
  const items = responseItems(data, "CodeViewer");
  if (!items.every(isKcscViewerItem)) {
    throw new KcscClientError("Invalid KCSC CodeViewer response: malformed document item.", "invalid-response");
  }
  return items[0] ?? null;
}

function responseItems(data: unknown, endpoint: "CodeList" | "CodeViewer"): readonly unknown[] {
  if (Array.isArray(data)) {
    return data;
  }
  if (isObject(data) && Array.isArray(data.list)) {
    return data.list;
  }
  throw new KcscClientError(`Invalid KCSC ${endpoint} response: expected an array or an object with a list array.`, "invalid-response");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isKcscListItem(value: unknown): value is KcscListItem {
  if (!isObject(value)) {
    return false;
  }

  return isNonEmptyString(value.codeType) && isNonEmptyString(value.code) && isNonEmptyString(value.name) && isOptionalNumberOrString(value.no) && isOptionalString(value.fullCode) && isOptionalString(value.version) && isOptionalString(value.updateDate) && isOptionalString(value.message) && isOptionalParentCodes(value.listParentCodes);
}

function isKcscViewerItem(value: unknown): value is KcscViewerItem {
  if (!isObject(value)) {
    return false;
  }

  return isNonEmptyString(value.codeType) && isNonEmptyString(value.code) && isOptionalNumberOrString(value.no) && isOptionalString(value.fullCode) && isOptionalString(value.name) && isOptionalString(value.version) && isOptionalString(value.updateDate) && isOptionalParentCodes(value.listParentCodes) && isOptionalString(value.message) && (value.list === undefined || value.list === null || (Array.isArray(value.list) && value.list.every(isKcscViewerSection)));
}

function isKcscViewerSection(value: unknown): value is NonNullable<KcscViewerItem["list"]>[number] {
  if (!isObject(value)) {
    return false;
  }

  return isOptionalNumberOrString(value.no) && isOptionalNumberOrString(value.sort) && isOptionalString(value.title) && isOptionalNumberOrString(value.level) && isOptionalString(value.label) && isOptionalString(value.contents);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isOptionalString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === "string";
}

function isOptionalNumberOrString(value: unknown): value is number | string | null | undefined {
  return value === undefined || value === null || typeof value === "number" || typeof value === "string";
}

function isOptionalParentCodes(value: unknown): value is KcscListItem["listParentCodes"] {
  if (value === undefined || value === null || typeof value === "string") {
    return true;
  }

  return Array.isArray(value) && value.every((parent) => isObject(parent) && isOptionalString(parent.codeType) && isOptionalString(parent.fullCode) && isOptionalString(parent.name));
}
