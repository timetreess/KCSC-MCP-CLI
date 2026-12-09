#!/usr/bin/env node

import type { KcscListItem, ApplicabilityResult, ClauseEvidence, ClauseSearchScope, CitationVerification, LatestCheckResult, SearchStandardInput, StandardDocument, StandardDualResult, StandardSummary } from "../api/kcsc-types.js";
import { ApplicabilityChecker } from "../core/applicability.js";
import { ClauseFinder } from "../core/clauses.js";
import { verifyCitationsWithClauses } from "../core/citations.js";
import { createKcscClient, createStandardsService } from "../core/service-factory.js";
import { buildSearchInputFromOptions, parseLimit, parseProjectType, parseWorkType } from "../core/validators.js";
import type { StandardsService } from "../core/standards.js";
import { packageInfo } from "../package-info.js";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export interface CliIo {
  readonly stdout: Pick<NodeJS.WriteStream, "write">;
  readonly stderr: Pick<NodeJS.WriteStream, "write">;
}

export interface ParsedCli {
  readonly command: string;
  readonly positional: readonly string[];
  readonly options: Readonly<Record<string, string>>;
}

export interface CliDependencies {
  readonly createService?: () => StandardsService;
  readonly fetchMetadata?: () => Promise<readonly KcscListItem[]>;
  readonly readTextFile?: (path: string) => Promise<string>;
}

const CLI_OPTIONS: Readonly<Record<string, readonly string[]>> = {
  search: ["type", "specialty", "project", "work", "limit", "json", "help", "version"],
  searchdual: ["project", "work", "limit", "json", "help", "version"],
  get: ["json", "help", "version"],
  clause: ["type", "specialty", "project", "work", "limit", "candidate-limit", "code", "json", "help", "version"],
  applicable: ["project", "work", "json", "help", "version"],
  latest: ["json", "help", "version"],
  verify: ["text", "no-clauses", "json", "help", "version"]
};

export async function runCli(args: readonly string[], io: CliIo = { stdout: process.stdout, stderr: process.stderr }, dependencies: CliDependencies = {}): Promise<number> {
  const parsed = parseArgs(args);
  if (parsed.command === "help" || parsed.command === "--help" || parsed.command === "") {
    io.stdout.write(helpText());
    return 0;
  }
  if (parsed.command === "--version" || parsed.options.version === "true") {
    io.stdout.write(`${packageInfo.name} ${packageInfo.version}\n`);
    return 0;
  }
  if (parsed.options.help === "true") {
    const commandOptions = CLI_OPTIONS[parsed.command];
    if (!commandOptions) {
      io.stderr.write(`Unknown command: ${parsed.command}\n`);
      return 1;
    }
    io.stdout.write(helpText(parsed.command));
    return 0;
  }

  const validationError = validateInvocation(parsed);
  if (validationError) {
    io.stderr.write(`${validationError}\n`);
    return 1;
  }

  try {
    const service = (dependencies.createService ?? createStandardsService)();
    const fetchMetadata = dependencies.fetchMetadata ?? (async () => createKcscClient().fetchCodeList());
    const readTextFile = dependencies.readTextFile ?? ((path: string) => readFile(path, "utf8"));

    if (parsed.command === "search") {
      const query = parsed.positional.join(" ").trim();
      const results = await service.searchStandard(toSearchInput(query, parsed.options));
      writeCliOutput(io, { results }, formatSearchResults(results), parsed.options.json === "true");
      return 0;
    }

    if (parsed.command === "get") {
      const code = parsed.positional.join(" ").trim();
      const document = await service.getStandard(code);
      writeCliOutput(io, { document }, formatDocument(document), parsed.options.json === "true");
      return 0;
    }

    if (parsed.command === "searchdual") {
      const query = parsed.positional.join(" ").trim();
      const results = await service.searchStandardDual(toSearchInput(query, parsed.options));
      writeCliOutput(io, { result: results }, formatSearchDualResults(results), parsed.options.json === "true");
      return 0;
    }

    if (parsed.command === "clause") {
      const query = parsed.positional.join(" ").trim();
      const finder = new ClauseFinder(service);
      const candidateLimit = parseLimit(parsed.options["candidate-limit"], 20);
      const result = await finder.findClauseWithDiagnostics({
        ...toSearchInput(query, parsed.options),
        ...(parsed.options.code ? { standardCode: parsed.options.code } : {}),
        ...(candidateLimit ? { candidateLimit } : {})
      });
      if (result.failures.length > 0) {
        const warning = "주의: 일부 후보 기준을 조회하지 못한 불완전한 검색 결과입니다.\n";
        if (parsed.options.json === "true") {
          io.stderr.write(warning);
        } else {
          io.stdout.write(`${warning}\n`);
        }
        io.stderr.write(`${result.failures.map((failure) => `${failure.code}: ${failure.message}`).join("\n")}\n`);
      }
      if (result.searchScope === "unresolved") {
        io.stderr.write(`${result.scopeNote ?? ""}\n`);
      }
      writeCliOutput(io, result, formatClauses(result.clauses, result.searchScope, result.searchedCodes), parsed.options.json === "true");
      return 0;
    }

    if (parsed.command === "latest") {
      const code = parsed.positional.join(" ").trim();
      const result = await service.latestCheck(code);
      writeCliOutput(io, { result }, formatLatestCheck(result), parsed.options.json === "true");
      return 0;
    }

    if (parsed.command === "applicable") {
      const code = parsed.positional.join(" ").trim();
      if (!code) {
        throw new Error("applicable requires a standard code.");
      }
      const checker = new ApplicabilityChecker(service);
      const projectType = parseProjectType(parsed.options.project);
      const workType = parseWorkType(parsed.options.work);
      const result = await checker.check({
        standardCode: code,
        ...(projectType ? { projectType } : {}),
        ...(workType ? { workType } : {})
      });
      writeCliOutput(io, { result }, formatApplicability(result), parsed.options.json === "true");
      return 0;
    }

    if (parsed.command === "verify") {
      const target = parsed.positional.join(" ").trim();
      const text = parsed.options.text ?? (target ? await readTextFile(target) : "");
      if (!text.trim()) {
        throw new Error("verify requires a Markdown/text file path or --text input.");
      }
      const metadata = await fetchMetadata();
      const verifications = await verifyCitationsWithClauses(text, metadata, (code) => service.getStandard(code), {
        ...(parsed.options["no-clauses"] === "true" ? { checkClauses: false } : {})
      });
      writeCliOutput(io, { citations: verifications }, formatCitationVerifications(verifications), parsed.options.json === "true");
      return 0;
    }

    io.stderr.write(`Unknown command: ${parsed.command}\n\n${helpText()}`);
    return 1;
  } catch (error) {
    io.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

export function parseArgs(args: readonly string[]): ParsedCli {
  const [first = "", ...rest] = args;
  const command = first === "-h" ? "--help" : first === "-v" ? "--version" : first;
  const positional: string[] = [];
  const options: Record<string, string> = {};

  for (let index = 0; index < rest.length; index += 1) {
    const value = rest[index];
    if (!value) {
      continue;
    }

    if (value === "-h" || value === "-v") {
      options[value === "-h" ? "help" : "version"] = "true";
      continue;
    }

    if (value.startsWith("--")) {
      const equalsIndex = value.indexOf("=");
      const key = value.slice(2, equalsIndex < 0 ? undefined : equalsIndex);
      if (equalsIndex >= 0) {
        options[key] = value.slice(equalsIndex + 1);
        continue;
      }
      const next = rest[index + 1];
      if (["help", "version", "json", "no-clauses"].includes(key)) {
        options[key] = "true";
      } else if (next && !next.startsWith("--")) {
        options[key] = next;
        index += 1;
      } else {
        options[key] = "true";
      }
      continue;
    }

    positional.push(value);
  }

  return { command, positional, options };
}

function validateInvocation(parsed: ParsedCli): string | undefined {
  const supportedOptions = CLI_OPTIONS[parsed.command];
  if (!supportedOptions) {
    return `Unknown command: ${parsed.command}`;
  }

  for (const option of Object.keys(parsed.options)) {
    if (!supportedOptions.includes(option)) {
      return `Unknown option --${option} for ${parsed.command}.`;
    }
  }

  const argument = parsed.positional.join(" ").trim();
  if (["search", "searchdual", "clause"].includes(parsed.command) && !argument) {
    return `${parsed.command} requires a query.`;
  }
  if (["get", "applicable", "latest"].includes(parsed.command) && !argument) {
    return `${parsed.command} requires a standard code.`;
  }
  if (parsed.command === "verify" && !argument && !parsed.options.text?.trim()) {
    return "verify requires a Markdown/text file path or --text input.";
  }
  return undefined;
}

function writeCliOutput(io: CliIo, jsonValue: unknown, text: string, asJson: boolean): void {
  io.stdout.write(asJson ? `${JSON.stringify(jsonValue, null, 2)}\n` : text);
}

function toSearchInput(query: string, options: Readonly<Record<string, string>>): SearchStandardInput {
  return buildSearchInputFromOptions(query, options);
}

function formatSearchResults(results: readonly StandardSummary[]): string {
  if (results.length === 0) {
    return "현재 검색 범위에서 직접 근거 후보를 확인하지 못했습니다. 계약문서·특기시방서·추가 키워드 확인이 필요합니다.\n";
  }

  return `${results
    .map((result, index) => [
      `## ${index + 1}. ${result.code} ${result.name}`,
      `- 기준유형: ${result.standardType}`,
      `- API codeType: ${result.codeType}`,
      result.specialtyType ? `- 전문시방서 계열: ${result.specialtyType}` : undefined,
      `- 기준코드: ${result.code}`,
      `- 기준명: ${result.name}`,
      `- 개정일: ${result.updateDate ?? result.version ?? "미확인"}`,
      `- 신뢰도: ${result.confidence}`,
      `- 출처 URL: ${result.sourceUrl}`,
      result.parentPath.length > 0 ? `- 분류경로: ${result.parentPath.join(" > ")}` : undefined
    ].filter((line): line is string => typeof line === "string").join("\n"))
    .join("\n\n")}\n`;
}

function formatSearchDualResults(results: StandardDualResult): string {
  return [
    `# KDS/KCS 동시 조회: ${results.query}`,
    "",
    "## KDS 설계기준 후보",
    formatSearchResults(results.kdsResults).trim(),
    "",
    "## KCS 표준시방서 후보",
    formatSearchResults(results.kcsResults).trim(),
    "",
    `- 주의사항: ${results.caveat}`
  ].join("\n") + "\n";
}

function formatDocument(document: StandardDocument): string {
  const sections = document.sections
    .map((section) => `### ${section.title || section.label}\n- 조항번호: ${section.label}\n${section.text || "내용 없음"}`)
    .join("\n\n");

  return [
    `# ${document.code} ${document.name}`,
    "",
    `- 기준유형: ${document.standardType}`,
    `- API codeType: ${document.codeType}`,
    document.specialtyType ? `- 전문시방서 계열: ${document.specialtyType}` : undefined,
    `- 기준코드: ${document.code}`,
    `- 기준명: ${document.name}`,
    `- 개정일: ${document.updateDate ?? document.version ?? "미확인"}`,
    document.evidenceGaps.length > 0 ? `- 미확인 근거 정보: ${document.evidenceGaps.join(", ")}` : undefined,
    `- 신뢰도: ${document.confidence}`,
    `- 조항 수: ${document.sections.length}`,
    `- 출처 URL: ${document.sourceUrl}`,
    "",
    sections
  ].filter((line): line is string => typeof line === "string").join("\n");
}

function formatClauses(clauses: readonly ClauseEvidence[], searchScope: ClauseSearchScope, searchedCodes: readonly string[]): string {
  if (clauses.length === 0) {
    if (searchScope === "unresolved") {
      return "기준번호 없이 후보 기준 본문을 검색하지 못했습니다. 위 안내에 따라 검색어나 기준번호를 지정해 다시 조회하십시오.\n";
    }
    const scope = searchedCodes.length > 0 ? `확인한 기준: ${searchedCodes.join(", ")}.` : "";
    return `확인한 기준 원문 범위에서 직접 조항 근거를 찾지 못했습니다. ${scope} 이는 해당 범위에 근거가 없다는 뜻이며, 기준 전체의 부존재를 의미하지 않습니다.\n`;
  }

  return `${clauses.map((clause, index) => [
    `## ${index + 1}. ${clause.code} ${clause.name}`,
    `- 기준유형: ${clause.standardType}`,
    `- 기준코드: ${clause.code}`,
    `- 기준명: ${clause.name}`,
    `- 조항번호: ${clause.sectionLabel}`,
    `- 개정일: ${clause.updateDate ?? clause.version ?? "미확인"}`,
    `- 원문 일부: ${clause.text}`,
    `- 적용성 판단: 후보 근거입니다. 계약문서·특기시방서·발주처 요구사항 확인이 필요합니다.`,
    `- 신뢰도: ${clause.confidence}`,
    `- 출처 URL: ${clause.sourceUrl}`,
    clause.sectionPath.length > 0 ? `- 목차경로: ${clause.sectionPath.join(" > ")}` : undefined
  ].filter((line): line is string => typeof line === "string").join("\n")).join("\n\n")}\n`;
}

function formatLatestCheck(result: LatestCheckResult): string {
  return [
    `- 기준코드: ${result.standard?.code ?? result.inputCode}`,
    `- 현재 metadata 존재 여부: ${result.exists ? "확인됨" : "확인되지 않음"}`,
    `- 메타데이터 상태: ${result.metadataStatus}`,
    result.standard ? `- 기준명: ${result.standard.name}` : undefined,
    result.standard ? `- 개정일: ${result.standard.updateDate ?? result.standard.version ?? "미확인"}` : undefined,
    result.standard ? `- 출처 URL: ${result.standard.sourceUrl}` : undefined,
    `- 적용성 판단: 최신 metadata 확인은 프로젝트 계약 적용 여부를 의미하지 않습니다.`,
    `- 메시지: ${result.message}`
  ].filter((line): line is string => typeof line === "string").join("\n") + "\n";
}

function formatApplicability(result: ApplicabilityResult): string {
  return [
    `# ${result.standard.code} ${result.standard.name}`,
    `- 기준코드: ${result.standard.code}`,
    `- 기준명: ${result.standard.name}`,
    result.requestedProjectType ? `- 요청 프로젝트: ${result.requestedProjectType}` : undefined,
    result.requestedWorkType ? `- 요청 공종: ${result.requestedWorkType}` : undefined,
    `- 관련 프로젝트 후보: ${result.matchedProjects.length > 0 ? result.matchedProjects.join(", ") : "미확인"}`,
    `- 관련 공종 후보: ${result.matchedWorks.length > 0 ? result.matchedWorks.join(", ") : "미확인"}`,
    `- 적용성 판단: ${result.recommendation}`,
    `- 신뢰도: ${result.confidence}`,
    result.reasoning.length > 0 ? `- 판단 근거: ${result.reasoning.join(" / ")}` : undefined,
    result.evidence.length > 0 ? `- 확인된 키워드 근거: ${result.evidence.map((item) => `${item.category}/${item.keyword} (${item.location}${item.sectionLabel ? ` ${item.sectionLabel}` : ""})`).join(", ")}` : undefined,
    `- 주의사항: ${result.caveat}`,
    `- 출처 URL: ${result.standard.sourceUrl}`
  ].filter((line): line is string => typeof line === "string").join("\n") + "\n";
}

const VERIFICATION_LEVEL_LABELS: Readonly<Record<CitationVerification["verificationLevel"], string>> = {
  "code-not-found": "기준 코드 없음",
  "code-only": "기준 코드만 확인 (조항 번호 미기재)",
  "clause-unchecked": "조항 미확인 (본문 조회 안 함/실패)",
  "clause-not-found": "조항 없음 (현행 본문에 해당 조항 없음)",
  "clause-found": "조항 존재 확인"
};

function formatCitationVerifications(verifications: readonly CitationVerification[]): string {
  if (verifications.length === 0) {
    return "검증 가능한 KDS/KCS/전문시방서 코드 인용을 찾지 못했습니다.\n";
  }

  return `${verifications.map((verification) => [
    `## ${verification.normalized}`,
    `- 원문 인용: ${verification.raw}`,
    `- 존재 여부: ${verification.exists ? "확인됨" : "미확인"}`,
    verification.clause ? `- 인용 조항: ${verification.clause.label}` : undefined,
    `- 검증 수준: ${VERIFICATION_LEVEL_LABELS[verification.verificationLevel]}`,
    verification.standard ? `- 기준명: ${verification.standard.name}` : undefined,
    verification.clauseCheck?.title ? `- 조항 제목: ${verification.clauseCheck.title}` : undefined,
    verification.clauseCheck?.excerpt ? `- 조항 본문(발췌): ${verification.clauseCheck.excerpt}` : undefined,
    `- 인용 문맥: ${verification.context}`,
    "- 내용 일치: 판정하지 않음 (인용 문맥과 조항 본문을 직접 대조)",
    verification.standard ? `- 개정일: ${verification.standard.updateDate ?? verification.standard.version ?? "미확인"}` : undefined,
    verification.standard ? `- 출처 URL: ${verification.standard.sourceUrl}` : undefined,
    `- 메시지: ${verification.message}`
  ].filter((line): line is string => typeof line === "string").join("\n")).join("\n\n")}\n`;
}

function helpText(command?: string): string {
  if (command) {
    const usage: Readonly<Record<string, string>> = {
      search: 'Usage: kcsc search "<query>" [--type KDS|KCS|specialty|all] [--specialty EXCS] [--project road] [--work earthwork] [--limit 10] [--json]',
      searchdual: 'Usage: kcsc searchdual "<query>" [--project tunnel] [--work waterproofing] [--limit 10] [--json]',
      get: 'Usage: kcsc get "<standard-code>" [--json]',
      clause: 'Usage: kcsc clause "<query>" [--code "<standard-code>"] [--limit 10] [--candidate-limit 5] [--json]',
      applicable: 'Usage: kcsc applicable "<standard-code>" [--project road] [--work earthwork] [--json]',
      latest: 'Usage: kcsc latest "<standard-code>" [--json]',
      verify: 'Usage: kcsc verify <file> | kcsc verify --text "<text>" [--no-clauses] [--json]'
    };
    return `${usage[command]}\n`;
  }
  return `KCSC Standards CLI ${packageInfo.version}\n\nUsage:\n  kcsc search "터널 방수" [options]\n  kcsc searchdual "터널 방수" [options]\n  kcsc get "KDS 11 10 05" [--json]\n  kcsc clause "되메우기 다짐" [options]\n  kcsc applicable "KDS 11 10 05" [options]\n  kcsc latest "KDS 11 10 05" [--json]\n  kcsc verify ./report.md [--json]\n  kcsc verify --text "KDS 11 10 05에 따른다" [--json]\n\nUse "kcsc <command> --help" for command options. Global options: --help, --version.\n`;
}

const invokedAsEntrypoint = process.argv[1]
  ? realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
  : false;

if (invokedAsEntrypoint) {
  const exitCode = await runCli(process.argv.slice(2));
  process.exit(exitCode);
}
