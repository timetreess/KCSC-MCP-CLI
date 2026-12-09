import { describe, expect, it } from "vitest";
import { KcscClient, type FetchLike } from "../../src/api/kcsc-client.js";
import { ClauseFinder, expandTerms, rankDocumentSections } from "../../src/core/clauses.js";
import { StandardsService } from "../../src/core/standards.js";
import { codeListFixture, kdsViewerFixture } from "../fixtures/kcsc-fixtures.js";

function finderWithViewer(): ClauseFinder {
  const fetchFn: FetchLike = async () => ({ ok: true, status: 200, statusText: "OK", json: async () => kdsViewerFixture });
  return new ClauseFinder(new StandardsService(new KcscClient({ apiKey: "test-secret", fetchFn })));
}

function finderWithFailures(allFailed = false): ClauseFinder {
  const fetchFn: FetchLike = async (url) => {
    const ok = url.includes("CodeList") || (!allFailed && url.includes("/KDS/"));
    return { ok, status: ok ? 200 : 503, statusText: ok ? "OK" : "Service Unavailable", json: async () => url.includes("CodeList") ? codeListFixture : kdsViewerFixture };
  };
  return new ClauseFinder(new StandardsService(new KcscClient({ apiKey: "test-secret", fetchFn })));
}

it("stops candidate retrieval at the total search budget instead of waiting per candidate", async () => {
  // Six candidates with four read at a time: the last two start at 400 ms and run past the 500 ms budget.
  const metadata = Array.from({ length: 6 }, (_, index) => ({
    codeType: "KDS",
    code: `11100${index}`,
    name: `기준 ${index} 되메우기`,
    version: "2025",
    listParentCodes: [{ codeType: "KDS", fullCode: "1011", name: "지반 설계기준" }]
  }));
  const finder = new ClauseFinder(
    new StandardsService(new KcscClient({
      apiKey: "test-secret",
      requestTimeoutMs: 10_000,
      fetchFn: async (url) => {
        if (url.includes("CodeList")) {
          return { ok: true, status: 200, statusText: "OK", json: async () => metadata };
        }
        await new Promise((done) => setTimeout(done, 400));
        const apiCode = /CodeViewer\/KDS\/(\d{6})/.exec(url)?.[1] ?? "";
        return { ok: true, status: 200, statusText: "OK", json: async () => [{ codeType: "KDS", code: apiCode, name: "기준", version: "2025", list: [{ sort: 1, title: "조항", label: "본문", contents: "<p>되메우기 다짐 기준</p>" }] }] };
      }
    })),
    { totalTimeoutMs: 500 }
  );

  const started = Date.now();
  const result = await finder.findClauseWithDiagnostics({ query: "되메우기", limit: 5, candidateLimit: 6 });
  const elapsed = Date.now() - started;

  expect(elapsed).toBeLessThan(2_500);
  expect(result.searchedCodes).toHaveLength(4);
  expect(result.failures.length).toBeGreaterThan(0);
  expect(result.failures.every((failure) => failure.message.includes("budget"))).toBe(true);
  expect(result.searchScope).toBe("candidates");
});

it("reads candidates concurrently so slow documents fit within the budget", async () => {
  const metadata = Array.from({ length: 4 }, (_, index) => ({ codeType: "KDS", code: `11100${index}`, name: `기준 ${index} 되메우기`, version: "2025" }));
  let inFlight = 0;
  let peak = 0;
  const finder = new ClauseFinder(
    new StandardsService(new KcscClient({
      apiKey: "test-secret",
      fetchFn: async (url) => {
        if (url.includes("CodeList")) {
          return { ok: true, status: 200, statusText: "OK", json: async () => metadata };
        }
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((done) => setTimeout(done, 300));
        inFlight -= 1;
        const apiCode = /CodeViewer\/KDS\/(\d{6})/.exec(url)?.[1] ?? "";
        return { ok: true, status: 200, statusText: "OK", json: async () => [{ codeType: "KDS", code: apiCode, name: "기준", version: "2025", list: [{ sort: 1, title: "조항", label: "본문", contents: "<p>되메우기 다짐 기준</p>" }] }] };
      }
    })),
    { totalTimeoutMs: 1_000 }
  );

  const result = await finder.findClauseWithDiagnostics({ query: "되메우기", limit: 5 });

  expect(peak).toBe(4);
  expect(result.failures).toHaveLength(0);
  expect(result.searchedCodes).toHaveLength(4);
});

it("fails fast when the budget expires before any candidate is read", async () => {
  const metadata = [{ codeType: "KDS", code: "111000", name: "되메우기", version: "2025" }];
  const finder = new ClauseFinder(
    new StandardsService(new KcscClient({
      apiKey: "test-secret",
      requestTimeoutMs: 10_000,
      fetchFn: async (url) => url.includes("CodeList")
        ? { ok: true, status: 200, statusText: "OK", json: async () => metadata }
        : new Promise(() => undefined)
    })),
    { totalTimeoutMs: 150 }
  );

  const started = Date.now();
  await expect(finder.findClauseWithDiagnostics({ query: "되메우기" })).rejects.toThrow(/budget/i);
  expect(Date.now() - started).toBeLessThan(2_500);
});

  it("does not change behaviour when the budget is generous", async () => {
    const clauses = await finderWithViewer().findClause({ query: "되메우기 다짐", standardCode: "KDS111005" });
    expect(clauses[0]?.text).toContain("되메우기");
  });

  it("keeps candidate document count independent from clause result count", async () => {
    const metadata = [
      { codeType: "KDS", code: "111001", name: "말뚝공사 일반" },
      { codeType: "KDS", code: "111002", name: "말뚝기초 설계" }
    ];
    const viewedCodes: string[] = [];
    const fetchFn: FetchLike = async (url) => {
      if (url.includes("CodeList")) {
        return { ok: true, status: 200, statusText: "OK", json: async () => metadata };
      }
      const code = /CodeViewer\/KDS\/(\d{6})/.exec(url)?.[1] ?? "";
      viewedCodes.push(code);
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        json: async () => [{
          codeType: "KDS",
          code,
          name: `말뚝 기준 ${code}`,
          version: "2025",
          list: [{ sort: 1, title: "말뚝", label: "본문", contents: "<p>말뚝 지지력을 확인한다.</p>" }]
        }]
      };
    };
    const finder = new ClauseFinder(new StandardsService(new KcscClient({ apiKey: "test-secret", fetchFn })));
    const result = await finder.findClauseWithDiagnostics({ query: "말뚝", limit: 1 });
    expect(result.clauses).toHaveLength(1);
    expect(result.searchedCodes).toHaveLength(2);
    expect(viewedCodes).toHaveLength(2);
  });

describe("ClauseFinder", () => {
  it("expands civil engineering synonyms", () => {
    expect(expandTerms("되메우기")).toContain("backfill");
    expect(expandTerms("다짐")).toContain("compaction");
  });

  it("finds direct clause evidence inside a specific standard", async () => {
    const clauses = await finderWithViewer().findClause({ query: "되메우기 다짐", standardCode: "KDS 11 10 05" });
    expect(clauses[0]?.text).toContain("되메우기");
    expect(clauses[0]?.confidence).toBe("원문 직접 근거");
    expect(clauses[0]?.sectionPath.join(" > ")).toContain("되메우기");
  });

  it("reports normal empty searches separately from retrieval failures", async () => {
    const finder = finderWithFailures(true);
    const result = await finder.findClauseWithDiagnostics({ query: "unmatched-topic" });
    expect(result.clauses).toEqual([]);
    expect(result.failures).toEqual([]);
    expect(result.searchScope).toBe("unresolved");
    await expect(finder.findClause({ query: "unmatched-topic" })).resolves.toEqual([]);
  });

  it("searches the resolved candidate bodies even when no clause matches", async () => {
    const result = await finderWithViewer().findClauseWithDiagnostics({ query: "지반 설계기준 일반사항" });
    expect(result.searchScope).toBe("candidates");
    expect(result.searchedCodes).toEqual(["KDS 11 10 05"]);
    expect(result.scopeNote).toBeUndefined();
  });

  it("fails when every candidate document retrieval fails", async () => {
    const finder = finderWithFailures(true);
    await expect(finder.findClause({ query: "지반" })).rejects.toThrow("all candidate");
    await expect(finder.findClauseWithDiagnostics({ query: "지반" })).rejects.toThrow("all candidate");
  });

  it("returns partial evidence with failed document diagnostics", async () => {
    const result = await finderWithFailures().findClauseWithDiagnostics({ query: "공통 지반" });
    expect(result.clauses[0]?.text).toContain("지반설계");
    expect(result.failures).toEqual([{ code: "KCS 57 10 05", message: "KCSC OpenAPI request failed: HTTP 503" }]);
    await expect(finderWithFailures().findClause({ query: "공통 지반" })).rejects.toThrow("incomplete");
  });

  it("keeps partial failure diagnostics even when successful documents contain no matching clauses", async () => {
    const result = await finderWithFailures().findClauseWithDiagnostics({ query: "공통" });
    expect(result.clauses).toEqual([]);
    expect(result.failures).toHaveLength(1);
  });

  it("reports an unresolved scope instead of implying the body was searched", async () => {
    const result = await finderWithViewer().findClauseWithDiagnostics({ query: "되메우기 다짐" });
    expect(result.searchScope).toBe("unresolved");
    expect(result.clauses).toEqual([]);
    expect(result.searchedCodes).toEqual([]);
    expect(result.scopeNote).toContain("근거가 없다는 뜻이 아닙니다");
  });

  it("reports a resolved search scope when a code is supplied", async () => {
    const result = await finderWithViewer().findClauseWithDiagnostics({ query: "되메우기 다짐", standardCode: "KDS111005" });
    expect(result.searchScope).toBe("standard");
    expect(result.scopeNote).toBeUndefined();
    expect(result.clauses[0]?.text).toContain("되메우기");
  });

  it("resolves candidates and searches their bodies when metadata matches", async () => {
    const result = await finderWithViewer().findClauseWithDiagnostics({ query: "지반 설계" });
    expect(result.searchScope).toBe("candidates");
    expect(result.clauses[0]?.text).toContain("지반설계");
  });

  it("uses expanded terms to discover candidates with translated titles", async () => {
    const metadata = [{ codeType: "KCS", code: "213010", name: "Backfill and compaction works", listParentCodes: [{ codeType: "KCS", fullCode: "2021", name: "Earth works" }] }];
    const viewer = [{ codeType: "KCS", code: "213010", name: "Backfill and compaction works", version: "2022", list: [{ sort: 1, title: "Compaction", label: "본문", contents: "<p>되메우기 다짐은 층별로 수행한다.</p>" }] }];
    const finder = new ClauseFinder(new StandardsService(new KcscClient({
      apiKey: "test-secret",
      fetchFn: async (url) => ({ ok: true, status: 200, statusText: "OK", json: async () => url.includes("CodeList") ? metadata : viewer })
    })));
    const result = await finder.findClauseWithDiagnostics({ query: "되메우기 다짐" });
    expect(result.searchScope).toBe("candidates");
    expect(result.clauses[0]?.code).toBe("KCS 21 30 10");
    expect(result.clauses[0]?.text).toContain("되메우기 다짐");
  });

  it("never emits empty or undefined breadcrumbs in the section path", async () => {
    const clauses = await finderWithViewer().findClause({ query: "되메우기 다짐", standardCode: "KDS111005" });
    for (const clause of clauses) {
      expect(clause.sectionPath.every((entry) => typeof entry === "string" && entry.trim().length > 0)).toBe(true);
      expect(clause.sectionPath[0]).toBeDefined();
    }
    expect(clauses[0]?.sectionPath.at(-1)).toBe("4.5 되메우기 및 다짐");
  });

  it("treats title-only matches as related evidence rather than direct evidence", () => {
    const clauses = rankDocumentSections(
      {
        standardType: "KDS",
        codeType: "KDS",
        code: "KDS 11 10 05",
        apiCode: "111005",
        name: "지반 설계 일반",
        sourceUrl: "https://kcsc.re.kr/OpenApi/CodeViewer/KDS/111005",
        parentPath: [],
        confidence: "근거 미확인",
        evidenceGaps: [],
        sections: [{ sort: 1, title: "4.5 되메우기", level: 2, label: "4.5", html: "<p>재료 기준</p>", text: "재료 기준" }]
      },
      ["되메우기"]
    );
    expect(clauses[0]?.confidence).toBe("관련 조항 추론");
  });

  it("does not claim direct evidence when the source document lacks provenance", () => {
    const clauses = rankDocumentSections(
      {
        standardType: "KDS",
        codeType: "KDS",
        code: "KDS 11 10 05",
        apiCode: "111005",
        name: "KDS 11 10 05",
        sourceUrl: "https://kcsc.re.kr/OpenApi/CodeViewer/KDS/111005",
        parentPath: [],
        confidence: "관련 조항 추론",
        evidenceGaps: ["기준명", "개정일/update date"],
        sections: [{ sort: 1, title: "4.5 되메우기", level: 2, label: "4.5", html: "<p>재료 기준</p>", text: "재료 기준" }]
      },
      ["되메우기"]
    );
    expect(clauses[0]?.confidence).toBe("관련 조항 추론");
  });
});
