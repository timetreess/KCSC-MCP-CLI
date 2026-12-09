export const SPECIALTY_CODE_TYPES = ["EXCS", "KRACS", "KRCCS", "KWCS", "LHCS", "NHCS", "SMCS"] as const;

export const STANDARD_CODE_TYPES = ["KDS", "KCS", ...SPECIALTY_CODE_TYPES] as const;

export type StandardCodeType = (typeof STANDARD_CODE_TYPES)[number];

export const STANDARD_TYPE_FILTERS = ["KDS", "KCS", "specialty", "all"] as const;

export type StandardTypeFilter = (typeof STANDARD_TYPE_FILTERS)[number];

export type SpecialtyType = (typeof SPECIALTY_CODE_TYPES)[number];

export const SPECIALTY_TYPE_FILTERS = [...SPECIALTY_CODE_TYPES, "all_specialty"] as const;

export type SpecialtyTypeFilter = (typeof SPECIALTY_TYPE_FILTERS)[number];

export const PROJECT_TYPES = ["road", "railway", "bridge", "tunnel", "river", "dam", "port", "waterworks", "site", "building", "plant", "common"] as const;

export type ProjectType = (typeof PROJECT_TYPES)[number];

export const WORK_TYPES = [
  "earthwork",
  "geotechnical",
  "foundation",
  "concrete",
  "steel",
  "temporary",
  "pavement",
  "drainage",
  "waterproofing",
  "seismic",
  "quality_test",
  "measurement",
  "safety",
  "maintenance"
] as const;

export type WorkType = (typeof WORK_TYPES)[number];

export type ConfidenceLabel = "원문 직접 근거" | "관련 조항 추론" | "근거 미확인";

export interface KcscParentCode {
  readonly codeType?: string | null;
  readonly fullCode?: string | null;
  readonly name?: string | null;
}

export interface KcscListItem {
  readonly no?: number | string | null;
  readonly codeType?: string | null;
  readonly code?: string | null;
  readonly fullCode?: string | null;
  readonly name?: string | null;
  readonly version?: string | null;
  readonly updateDate?: string | null;
  readonly list?: unknown;
  readonly listParentCodes?: readonly KcscParentCode[] | string | null;
  readonly message?: string | null;
}

export interface KcscViewerSection {
  readonly no?: number | string | null;
  readonly sort?: number | string | null;
  readonly title?: string | null;
  readonly level?: number | string | null;
  readonly label?: string | null;
  readonly contents?: string | null;
}

export interface KcscViewerItem {
  readonly no?: number | string | null;
  readonly codeType?: string | null;
  readonly code?: string | null;
  readonly fullCode?: string | null;
  readonly name?: string | null;
  readonly version?: string | null;
  readonly updateDate?: string | null;
  readonly listParentCodes?: readonly KcscParentCode[] | string | null;
  readonly list?: readonly KcscViewerSection[] | null;
  readonly message?: string | null;
}

export interface StandardSummary {
  readonly standardType: StandardTypeFilter;
  readonly codeType: StandardCodeType | string;
  readonly specialtyType?: SpecialtyType;
  readonly code: string;
  readonly apiCode: string;
  readonly fullCode?: string;
  readonly name: string;
  readonly version?: string;
  readonly updateDate?: string;
  readonly sourceUrl: string;
  readonly parentPath: readonly string[];
  readonly confidence: ConfidenceLabel;
  readonly reason: readonly string[];
}

export interface StandardSection {
  readonly sort: number;
  readonly title: string;
  readonly level?: number;
  readonly label: string;
  readonly html: string;
  readonly text: string;
}

export interface StandardDocument extends Omit<StandardSummary, "reason" | "confidence"> {
  readonly sections: readonly StandardSection[];
  readonly confidence: ConfidenceLabel;
  readonly evidenceGaps: readonly string[];
}

export interface SearchStandardInput {
  readonly query: string;
  readonly standardType?: StandardTypeFilter;
  readonly specialtyType?: SpecialtyTypeFilter;
  readonly projectType?: ProjectType;
  readonly workType?: WorkType;
  readonly limit?: number;
}

export interface FindClauseInput extends SearchStandardInput {
  readonly standardCode?: string;
  readonly candidateLimit?: number;
}

export interface ClauseEvidence {
  readonly standardType: StandardTypeFilter;
  readonly codeType: StandardCodeType | string;
  readonly specialtyType?: SpecialtyType;
  readonly code: string;
  readonly apiCode: string;
  readonly name: string;
  readonly updateDate?: string;
  readonly version?: string;
  readonly sourceUrl: string;
  readonly sectionTitle: string;
  readonly sectionLabel: string;
  readonly sectionPath: readonly string[];
  readonly text: string;
  readonly confidence: ConfidenceLabel;
  readonly score: number;
}

export interface ClauseRetrievalFailure {
  readonly code: string;
  readonly message: string;
}

export type ClauseSearchScope = "standard" | "candidates" | "unresolved";

export interface ClauseSearchResult {
  readonly clauses: readonly ClauseEvidence[];
  readonly failures: readonly ClauseRetrievalFailure[];
  /** Which documents were actually searched, so an empty clause list is not read as a negative result. */
  readonly searchScope: ClauseSearchScope;
  readonly searchedCodes: readonly string[];
  readonly scopeNote?: string;
}

export interface LatestCheckResult {
  readonly inputCode: string;
  readonly exists: boolean;
  readonly metadataStatus: "current-metadata-found" | "not-found-in-current-metadata";
  readonly standard?: StandardSummary;
  readonly message: string;
}

export interface StandardDualResult {
  readonly query: string;
  readonly searchedAt: string;
  readonly kdsResults: readonly StandardSummary[];
  readonly kcsResults: readonly StandardSummary[];
  readonly caveat: string;
}

export type CitationClauseKind = "clause" | "table" | "figure";

export interface CitationClauseRef {
  /** Clause text as written after the code, e.g. "4.2.3", "3.3.8(3)", "표 3.2-1". */
  readonly raw: string;
  readonly kind: CitationClauseKind;
  /** Dotted clause number ("4.2.3") or table/figure number ("3.2-1"). */
  readonly number: string;
  /** Paragraph number inside a clause, e.g. "3" for "3.3.8 (3)". */
  readonly paragraph?: string;
  /** Normalized label, e.g. "4.2.3", "3.3.8 (3)", "표 3.2-1". */
  readonly label: string;
}

export interface CitationMatch {
  readonly raw: string;
  readonly code: string;
  readonly apiCode: string;
  readonly codeType: StandardCodeType;
  readonly normalized: string;
  readonly clause?: CitationClauseRef;
  /** The surrounding sentence fragment, so the caller can compare the claim with the clause body. */
  readonly context: string;
}

/**
 * How far a citation was verified.
 * - code-not-found: the standard code is not in current KCSC metadata.
 * - code-only: the code exists; no clause number was cited, so nothing below the code was checked.
 * - clause-unchecked: a clause was cited but its body was not fetched (disabled, limit reached, or fetch failed).
 * - clause-not-found: the code exists but the cited clause/paragraph/table is not in the current document.
 * - clause-found: the cited clause exists in the current document; see clauseCheck.excerpt.
 */
export type CitationVerificationLevel = "code-not-found" | "code-only" | "clause-unchecked" | "clause-not-found" | "clause-found";

export interface CitationClauseCheck {
  readonly status: "found" | "not-found" | "unchecked";
  readonly reason?: string;
  /** Section title that holds the clause, e.g. "3.3.8 지반앵커의 설계". */
  readonly title?: string;
  readonly matchedLabels?: readonly string[];
  readonly excerpt?: string;
  readonly truncated?: boolean;
}

export interface CitationVerification extends CitationMatch {
  readonly exists: boolean;
  readonly standard?: StandardSummary;
  readonly verificationLevel: CitationVerificationLevel;
  readonly clauseCheck?: CitationClauseCheck;
  /** This tool never judges whether the citing sentence agrees with the clause body. */
  readonly contentMatch: "not-evaluated";
  readonly message: string;
}

export interface CheckApplicabilityInput {
  readonly standardCode: string;
  readonly projectType?: ProjectType;
  readonly workType?: WorkType;
  readonly specialtyType?: SpecialtyTypeFilter;
}

export interface ApplicabilityEvidence {
  readonly category: ProjectType | WorkType;
  readonly keyword: string;
  readonly location: "code" | "name" | "parentPath" | "sectionTitle" | "sectionLabel" | "sectionText";
  readonly sectionLabel?: string;
}

export interface ApplicabilityResult {
  readonly standard: StandardSummary;
  readonly requestedProjectType?: ProjectType;
  readonly requestedWorkType?: WorkType;
  readonly projectMatched: boolean;
  readonly workMatched: boolean;
  readonly matchedProjects: readonly ProjectType[];
  readonly matchedWorks: readonly WorkType[];
  readonly evidence: readonly ApplicabilityEvidence[];
  readonly reasoning: readonly string[];
  readonly recommendation: string;
  readonly caveat: string;
  readonly confidence: ConfidenceLabel;
}
