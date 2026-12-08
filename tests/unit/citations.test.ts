import { describe, expect, it } from "vitest";
import type { KcscViewerItem } from "../../src/api/kcsc-types.js";
import { extractCitations, resolveClause, verifyCitations, verifyCitationsWithClauses } from "../../src/core/citations.js";
import { toDocument } from "../../src/core/standards.js";
import { codeListFixture, kdsViewerFixture } from "../fixtures/kcsc-fixtures.js";

describe("citations", () => {
  it("extracts and deduplicates KDS/KCS citations", () => {
    const citations = extractCitations("KDS 11 10 05 및 KDS-11-10-05, KCS 57 10 05를 따른다.");
    expect(citations.map((citation) => citation.normalized)).toEqual(["KDS 11 10 05", "KCS 57 10 05"]);
  });

  it("extracts specialty family citations", () => {
    expect(extractCitations("EXCS 44 50 10")[0]?.codeType).toBe("EXCS");
  });

  it("verifies citation existence against CodeList metadata", () => {
    const verifications = verifyCitations("KDS 11 10 05 및 KCS 99 99 99", codeListFixture);
    expect(verifications[0]?.exists).toBe(true);
    expect(verifications[1]?.exists).toBe(false);
    expect(verifications[1]?.message).toContain("not found");
  });
});

describe("clause-level citation verification", () => {
  const document = toDocument(kdsViewerFixture[0] as KcscViewerItem, "KDS", "111005");
  const fetchDocument = async () => document;

  it("parses clause, paragraph, table and figure references written after the code", () => {
    const citations = extractCitations("KDS 11 10 05 1.1에 따르고 KDS 11 10 05의 4.5(1), KDS 21 30 00 표 3.2-1, KDS 21 30 00 (그림 1.3-1)을 본다.");
    expect(citations.map((citation) => citation.clause?.label)).toEqual(["1.1", "4.5 (1)", "표 3.2-1", "그림 1.3-1"]);
    expect(citations[1]?.clause).toMatchObject({ kind: "clause", number: "4.5", paragraph: "1" });
    expect(citations[2]?.clause?.kind).toBe("table");
  });

  it("does not read a quantity or a date after the code as a clause", () => {
    const citations = extractCitations("KDS 21 30 00 1.5배 이상, KDS 11 10 05 1.2 m, KCS 57 10 05 2024.09 개정");
    expect(citations.every((citation) => citation.clause === undefined)).toBe(true);
  });

  it("keeps the same code with different clauses as separate citations", () => {
    const citations = extractCitations("KDS 11 10 05 1.1 및 KDS 11 10 05 4.5, 그리고 KDS 11 10 05 1.1");
    expect(citations.map((citation) => citation.clause?.label)).toEqual(["1.1", "4.5"]);
  });

  it("returns the citing sentence as context so a wrong topic can be spotted", () => {
    const [citation] = extractCitations("얕은기초 지지력은 KDS 11 10 05를 참조한다.");
    expect(citation?.context).toContain("얕은기초 지지력은");
  });

  it("confirms a clause that exists and returns its excerpt", async () => {
    const [result] = await verifyCitationsWithClauses("KDS 11 10 05 4.5(1)", codeListFixture, fetchDocument);
    expect(result?.verificationLevel).toBe("clause-found");
    expect(result?.clauseCheck?.excerpt).toContain("현장 밀도시험");
    expect(result?.contentMatch).toBe("not-evaluated");
  });

  it("finds a clause known only from section titles", async () => {
    const [result] = await verifyCitationsWithClauses("KDS 11 10 05 4.4", codeListFixture, fetchDocument);
    expect(result?.verificationLevel).toBe("clause-found");
    expect(result?.clauseCheck?.title).toBe("4.4 설계지반정수");
  });

  it("rejects a clause number that is not in the document (previously passed on code existence alone)", async () => {
    const [result] = await verifyCitationsWithClauses("KDS 11 10 05 1.9.99 조항을 적용한다.", codeListFixture, fetchDocument);
    expect(result?.exists).toBe(true);
    expect(result?.verificationLevel).toBe("clause-not-found");
    expect(result?.message).toContain("unverified");
  });

  it("rejects a paragraph that is not under an existing clause", async () => {
    const [result] = await verifyCitationsWithClauses("KDS 11 10 05 4.5(7)", codeListFixture, fetchDocument);
    expect(result?.verificationLevel).toBe("clause-not-found");
    expect(result?.clauseCheck?.reason).toContain("(7)");
  });

  it("labels a code-only citation as code-only, not as verified evidence", async () => {
    const [result] = await verifyCitationsWithClauses("KDS 11 10 05를 따른다.", codeListFixture, fetchDocument);
    expect(result?.verificationLevel).toBe("code-only");
  });

  it("reports clause-unchecked when fetching fails, is disabled, or exceeds the document limit", async () => {
    const failing = await verifyCitationsWithClauses("KDS 11 10 05 4.5", codeListFixture, async () => { throw new Error("boom"); });
    expect(failing[0]?.verificationLevel).toBe("clause-unchecked");
    expect(failing[0]?.clauseCheck?.reason).toContain("boom");

    const disabled = await verifyCitationsWithClauses("KDS 11 10 05 4.5", codeListFixture, fetchDocument, { checkClauses: false });
    expect(disabled[0]?.verificationLevel).toBe("clause-unchecked");

    let calls = 0;
    const limited = await verifyCitationsWithClauses("KDS 11 10 05 4.5", codeListFixture, async () => { calls += 1; return document; }, { maxDocuments: 0 });
    expect(calls).toBe(0);
    expect(limited[0]?.clauseCheck?.reason).toContain("limit");
  });

  it("fetches each document once for several clauses of the same code", async () => {
    let calls = 0;
    const results = await verifyCitationsWithClauses("KDS 11 10 05 1.1, KDS 11 10 05 4.4", codeListFixture, async () => { calls += 1; return document; });
    expect(calls).toBe(1);
    expect(results.map((result) => result.verificationLevel)).toEqual(["clause-found", "clause-found"]);
  });

  it("does not fetch documents for codes missing from metadata", async () => {
    let calls = 0;
    const [result] = await verifyCitationsWithClauses("KDS 99 99 99 1.1", codeListFixture, async () => { calls += 1; return document; });
    expect(calls).toBe(0);
    expect(result?.verificationLevel).toBe("code-not-found");
  });

  it("marks clauses as unchecked in the synchronous metadata-only check", () => {
    const [result] = verifyCitations("KDS 11 10 05 4.5", codeListFixture);
    expect(result?.verificationLevel).toBe("clause-unchecked");
  });
});

describe("clause resolution on the real KDS 21 30 00 section layout", () => {
  // Layout copied from the live CodeViewer table of contents of KDS 21 30 00 (2024-09-30): a clause heading,
  // numbered paragraphs, circled sub-items one level deeper, and tables as their own labels.
  const section = (sort: number, title: string, level: number, label: string, text = `${title} ${label} 본문`) =>
    ({ no: 1, sort, title, level, label, contents: `<p>${text}</p>` });
  const document = toDocument({
    codeType: "KDS",
    code: "213000",
    name: "가설흙막이 설계기준",
    version: "2024",
    updateDate: "2024-09-30T08:30:00",
    list: [
      section(78, "3.2.1 일반사항", 3, "3.2.1"),
      section(81, "3.2.1 일반사항", 4, "(3)"),
      section(82, "3.2.1 일반사항", 5, "①", "첫째 하위항목"),
      section(85, "3.2.1 일반사항", 5, "④", "넷째 하위항목"),
      section(86, "3.2.1 일반사항", 4, "(4)", "다음 항"),
      section(89, "3.2.1 일반사항", 5, "표 3.2-1", "안전율 표"),
      section(241, "3.3.8 지반앵커의 설계", 3, "3.3.8")
    ]
  } as KcscViewerItem, "KDS", "213000");

  it("returns a paragraph with its sub-items and stops at the next paragraph", () => {
    const check = resolveClause(document, { raw: "3.2.1(3)", kind: "clause", number: "3.2.1", paragraph: "3", label: "3.2.1 (3)" });
    expect(check.status).toBe("found");
    expect(check.matchedLabels).toEqual(["(3)", "①", "④"]);
    expect(check.excerpt).not.toContain("다음 항");
  });

  it("resolves a table label and a parent clause known only through its children", () => {
    expect(resolveClause(document, { raw: "표 3.2-1", kind: "table", number: "3.2-1", label: "표 3.2-1" }).excerpt).toContain("안전율 표");
    expect(resolveClause(document, { raw: "3.2", kind: "clause", number: "3.2", label: "3.2" }).status).toBe("found");
    expect(resolveClause(document, { raw: "1.9.99", kind: "clause", number: "1.9.99", label: "1.9.99" }).status).toBe("not-found");
  });
});
