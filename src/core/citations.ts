import type {
  CitationClauseCheck,
  CitationClauseRef,
  CitationMatch,
  CitationVerification,
  CitationVerificationLevel,
  KcscListItem,
  StandardCodeType,
  StandardDocument,
  StandardSection,
  StandardSummary
} from "../api/kcsc-types.js";
import { formatStandardCode, isSupportedCodeType, parseStandardCode } from "./code-parser.js";
import { toSummary } from "./standards.js";

const CODE_PATTERN = String.raw`\b(KDS|KCS|EXCS|KRACS|KRCCS|KWCS|LHCS|NHCS|SMCS)\s*[-_]?\s*(\d{2})\s*[-_]?\s*(\d{2})\s*[-_]?\s*(\d{2})\b`;

/*
 * Optional clause reference written right after the code: "KDS 11 50 15 4.2.3", "KDS 11 50 15의 4.2.3(2)",
 * "KDS 21 30 00 (3.3.8)", "KDS 21 30 00 표 3.2-1". A dotted number is read as a clause only when it is not
 * followed by a unit or a comparison word, so "KDS 21 30 00 1.5배 이상" or "... 1.2 m" is not taken as a clause.
 * The leading component is limited to two digits so a date such as "2024.09" is not read as a clause.
 */
const NOT_A_QUANTITY = String.raw`(?![\d.]*\s*(?:배|이상|이하|미만|초과|kN|kPa|MPa|mm|cm|m\b|%|°))(?!\d)`;
const CLAUSE_PATTERN = String.raw`(?:\s*(?:의|,|:)?\s*(?:조항|항목)?\s*\(?\s*(?:(표|그림)\s*(\d{1,2}(?:\.\d{1,2})*-\d{1,2})|(\d{1,2}(?:\.\d{1,2})+)(?:\s*\((\d{1,2})\))?${NOT_A_QUANTITY}))?`;
const CITATION_PATTERN = new RegExp(`${CODE_PATTERN}${CLAUSE_PATTERN}`, "gi");

const CONTEXT_RADIUS = 60;
const DEFAULT_MAX_DOCUMENTS = 10;
const DEFAULT_EXCERPT_LENGTH = 600;

const CONTENT_MATCH_NOTE = "Whether the citing sentence agrees with the clause body is NOT evaluated: compare context with clauseCheck.excerpt before relying on it.";

export function extractCitations(text: string): readonly CitationMatch[] {
  const seen = new Set<string>();
  const matches: CitationMatch[] = [];

  for (const match of text.matchAll(CITATION_PATTERN)) {
    const raw = match[0].trim().replace(/\($/, "").trim();
    const rawCodeType = match[1]?.toUpperCase();
    if (!rawCodeType || !isSupportedCodeType(rawCodeType)) {
      continue;
    }
    const codeType = rawCodeType as StandardCodeType;
    const apiCode = `${match[2] ?? ""}${match[3] ?? ""}${match[4] ?? ""}`;
    if (!parseStandardCode(`${codeType} ${apiCode}`)) {
      continue;
    }

    const clause = toClauseRef(match);
    const key = `${codeType}:${apiCode}:${clause?.label ?? ""}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);

    matches.push({
      raw,
      code: formatStandardCode(codeType, apiCode),
      apiCode,
      codeType,
      normalized: formatStandardCode(codeType, apiCode),
      ...(clause ? { clause } : {}),
      context: contextAround(text, match.index ?? 0, match[0].length)
    });
  }

  return matches;
}

/**
 * Synchronous check against CodeList metadata only. A cited clause is reported as "clause-unchecked";
 * use verifyCitationsWithClauses to confirm clauses against the document body.
 */
export function verifyCitations(text: string, metadata: readonly KcscListItem[]): readonly CitationVerification[] {
  const summaries = summaryIndex(metadata);
  return extractCitations(text).map((citation) => {
    const standard = summaries.get(`${citation.codeType}:${citation.apiCode}`);
    return buildVerification(citation, standard, citation.clause && standard ? unchecked("Clause body was not fetched (metadata-only check).") : undefined);
  });
}

export type CitationDocumentFetcher = (code: string) => Promise<StandardDocument>;

export interface ClauseVerificationOptions {
  /** Set false to skip fetching document bodies. Defaults to true. */
  readonly checkClauses?: boolean;
  /** Maximum number of distinct standard documents fetched for clause checks. Defaults to 10. */
  readonly maxDocuments?: number;
  readonly excerptLength?: number;
  readonly signal?: AbortSignal;
}

/**
 * Two-stage verification: (1) the code exists in current CodeList metadata, (2) for citations that name a
 * clause, paragraph, table or figure, that label exists in the current CodeViewer document. Content agreement
 * between the citing sentence and the clause is never judged here; the excerpt is returned for that comparison.
 */
export async function verifyCitationsWithClauses(
  text: string,
  metadata: readonly KcscListItem[],
  fetchDocument: CitationDocumentFetcher,
  options: ClauseVerificationOptions = {}
): Promise<readonly CitationVerification[]> {
  const summaries = summaryIndex(metadata);
  const citations = extractCitations(text);
  const checkClauses = options.checkClauses ?? true;
  const maxDocuments = options.maxDocuments ?? DEFAULT_MAX_DOCUMENTS;
  const excerptLength = options.excerptLength ?? DEFAULT_EXCERPT_LENGTH;

  const codesToFetch: string[] = [];
  if (checkClauses) {
    for (const citation of citations) {
      if (citation.clause && summaries.has(`${citation.codeType}:${citation.apiCode}`) && !codesToFetch.includes(citation.code)) {
        codesToFetch.push(citation.code);
      }
    }
  }
  const fetched = codesToFetch.slice(0, maxDocuments);

  const documents = new Map<string, StandardDocument | Error>();
  await Promise.all(fetched.map(async (code) => {
    try {
      documents.set(code, await fetchDocument(code));
    } catch (error) {
      if (options.signal?.aborted) {
        throw error;
      }
      documents.set(code, error instanceof Error ? error : new Error(String(error)));
    }
  }));

  return citations.map((citation) => {
    const standard = summaries.get(`${citation.codeType}:${citation.apiCode}`);
    if (!citation.clause || !standard) {
      return buildVerification(citation, standard, undefined);
    }
    if (!checkClauses) {
      return buildVerification(citation, standard, unchecked("Clause check disabled (check_clauses=false)."));
    }
    const document = documents.get(citation.code);
    if (document === undefined) {
      return buildVerification(citation, standard, unchecked(`Document limit reached (max ${maxDocuments} documents per call).`));
    }
    if (document instanceof Error) {
      return buildVerification(citation, standard, unchecked(`Document fetch failed: ${document.message}`));
    }
    return buildVerification(citation, standard, resolveClause(document, citation.clause, excerptLength));
  });
}

export function resolveClause(document: StandardDocument, clause: CitationClauseRef, excerptLength = DEFAULT_EXCERPT_LENGTH): CitationClauseCheck {
  const sections = document.sections;

  if (clause.kind !== "clause") {
    const wanted = compact(clause.label);
    const hits = sections.filter((section) => compact(section.label) === wanted);
    if (hits.length === 0) {
      return { status: "not-found", reason: `${clause.label} is not a label in the current ${document.code} document.` };
    }
    return found(hits, hits[0]?.title, excerptLength);
  }

  const direct = sections.filter((section) => section.label === clause.number || titleNumber(section.title) === clause.number);
  const children = direct.length > 0 ? [] : sections.filter((section) => titleNumber(section.title)?.startsWith(`${clause.number}.`) === true);
  const scope = direct.length > 0 ? direct : children;
  if (scope.length === 0) {
    return { status: "not-found", reason: `Clause ${clause.number} does not exist in the current ${document.code} document.` };
  }

  if (!clause.paragraph) {
    return found(scope, scope[0]?.title, excerptLength);
  }

  const paragraphLabel = `(${clause.paragraph})`;
  const start = sections.findIndex((section) => section.label === paragraphLabel && titleNumber(section.title) === clause.number);
  if (start < 0) {
    return { status: "not-found", reason: `Clause ${clause.number} exists but paragraph ${paragraphLabel} does not.`, title: scope[0]?.title ?? "" };
  }
  const head = sections[start] as StandardSection;
  const block: StandardSection[] = [head];
  for (const section of sections.slice(start + 1)) {
    if (section.title !== head.title || (section.level ?? 0) <= (head.level ?? 0)) {
      break;
    }
    block.push(section);
  }
  return found(block, head.title, excerptLength);
}

function buildVerification(citation: CitationMatch, standard: StandardSummary | undefined, clauseCheck: CitationClauseCheck | undefined): CitationVerification {
  const level = verificationLevel(standard !== undefined, citation, clauseCheck);
  return {
    ...citation,
    exists: standard !== undefined,
    ...(standard ? { standard } : {}),
    verificationLevel: level,
    ...(clauseCheck ? { clauseCheck } : {}),
    contentMatch: "not-evaluated",
    message: messageFor(citation, level, clauseCheck)
  };
}

function verificationLevel(exists: boolean, citation: CitationMatch, clauseCheck: CitationClauseCheck | undefined): CitationVerificationLevel {
  if (!exists) {
    return "code-not-found";
  }
  if (!citation.clause) {
    return "code-only";
  }
  if (!clauseCheck || clauseCheck.status === "unchecked") {
    return "clause-unchecked";
  }
  return clauseCheck.status === "found" ? "clause-found" : "clause-not-found";
}

function messageFor(citation: CitationMatch, level: CitationVerificationLevel, clauseCheck: CitationClauseCheck | undefined): string {
  const label = citation.clause ? `${citation.normalized} ${citation.clause.label}` : citation.normalized;
  switch (level) {
    case "code-not-found":
      return `${citation.normalized} was not found in current KCSC metadata. Check formatting, contract documents, and expanded search scope.`;
    case "code-only":
      return `${citation.normalized} exists in current KCSC metadata. No clause number was cited, so only the code was verified. ${CONTENT_MATCH_NOTE}`;
    case "clause-unchecked":
      return `${citation.normalized} exists, but clause ${citation.clause?.label ?? ""} was not checked: ${clauseCheck?.reason ?? "unknown reason"}`;
    case "clause-not-found":
      return `${citation.normalized} exists, but ${clauseCheck?.reason ?? `clause ${citation.clause?.label ?? ""} was not found.`} Treat this citation as unverified.`;
    case "clause-found":
      return `${label} exists in the current document. ${CONTENT_MATCH_NOTE}`;
  }
}

function unchecked(reason: string): CitationClauseCheck {
  return { status: "unchecked", reason };
}

function found(sections: readonly StandardSection[], title: string | undefined, excerptLength: number): CitationClauseCheck {
  const body = sections
    .map((section) => section.text)
    .filter((sectionText) => sectionText.length > 0 && sectionText !== "내용 없음")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const truncated = body.length > excerptLength;
  return {
    status: "found",
    title: title ?? "",
    matchedLabels: [...new Set(sections.map((section) => section.label))],
    excerpt: truncated ? `${body.slice(0, excerptLength)}…` : body,
    truncated
  };
}

function toClauseRef(match: RegExpMatchArray): CitationClauseRef | undefined {
  const tableKind = match[5];
  const tableNumber = match[6];
  if (tableKind && tableNumber) {
    const label = `${tableKind} ${tableNumber}`;
    return { raw: label, kind: tableKind === "표" ? "table" : "figure", number: tableNumber, label };
  }
  const number = match[7];
  if (!number) {
    return undefined;
  }
  const paragraph = match[8];
  const label = paragraph ? `${number} (${paragraph})` : number;
  return { raw: paragraph ? `${number}(${paragraph})` : number, kind: "clause", number, ...(paragraph ? { paragraph } : {}), label };
}

function summaryIndex(metadata: readonly KcscListItem[]): Map<string, StandardSummary> {
  const summaries = new Map<string, StandardSummary>();
  for (const item of metadata) {
    const summary = toSummary(item);
    if (summary) {
      summaries.set(`${summary.codeType}:${summary.apiCode}`, summary);
    }
  }
  return summaries;
}

function titleNumber(title: string): string | undefined {
  const match = /^(\d+(?:\.\d+)*)\.?(?:\s|$)/.exec(title.trim());
  return match?.[1];
}

function compact(value: string): string {
  return value.replace(/\s+/g, "");
}

function contextAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - CONTEXT_RADIUS);
  const end = Math.min(text.length, index + length + CONTEXT_RADIUS);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ").trim()}${end < text.length ? "…" : ""}`;
}
