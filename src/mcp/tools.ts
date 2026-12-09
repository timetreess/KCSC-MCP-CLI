import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ApplicabilityChecker } from "../core/applicability.js";
import { ClauseFinder } from "../core/clauses.js";
import { verifyCitationsWithClauses } from "../core/citations.js";
import { getKcscClient, getStandardsService, toSearchInput, toToolError, toToolResult, type KcscToolDependencies } from "./handlers.js";
import {
  applicabilityOutputSchema,
  checkApplicabilityInputSchema,
  citationsOutputSchema,
  clausesOutputSchema,
  documentOutputSchema,
  dualOutputSchema,
  findClauseInputSchema,
  getStandardInputSchema,
  latestCheckInputSchema,
  latestOutputSchema,
  resultsOutputSchema,
  searchStandardDualInputSchema,
  searchStandardInputSchema,
  verifyCitationInputSchema
} from "./schemas.js";

export type KcscToolRegistrar = Pick<McpServer, "registerTool">;

export function registerKcscTools(server: KcscToolRegistrar, dependencies: KcscToolDependencies = {}): void {
  server.registerTool(
    "search_standard",
    {
      title: "Search Korean Construction Standards",
      description: "Search KDS, KCS, and specialty standard metadata from KCSC CodeList by topic, code, project, and work type.",
      inputSchema: searchStandardInputSchema,
      outputSchema: resultsOutputSchema,
      annotations: { readOnlyHint: true }
    },
    async (input, extra) => {
      try {
        const service = getStandardsService(dependencies);
        const results = await service.searchStandard(toSearchInput(input), extra?.signal ? { signal: extra.signal } : {});
        return toToolResult({ results, ...fetchedAt(service.metadataFetchedAt) });
      } catch (error) {
        return toToolError(error);
      }
    }
  );

  server.registerTool(
    "get_standard",
    {
      title: "Get Korean Construction Standard",
      description: "Retrieve a KCSC standard document by code using CodeViewer and return metadata plus normalized sections.",
      inputSchema: getStandardInputSchema,
      outputSchema: documentOutputSchema,
      annotations: { readOnlyHint: true }
    },
    async ({ code, include_text, include_html, section_labels }, extra) => {
      try {
        const service = getStandardsService(dependencies);
        const document = await service.getStandard(code, extra?.signal ? { signal: extra.signal } : {});
        const selectedSections = section_labels
          ? document.sections.filter((section) => section_labels.includes(section.label))
          : document.sections;
        const sections = selectedSections.map((section) => ({
          sort: section.sort,
          title: section.title,
          ...(section.level !== undefined ? { level: section.level } : {}),
          label: section.label,
          ...(include_html === true ? { html: section.html } : {}),
          ...(include_text === false ? {} : { text: section.text })
        }));
        const resultDocument = { ...document, sections };
        const textPayload = [
          `조회 완료: ${document.code} ${document.name}.`,
          `조항: ${sections.length}/${document.sections.length}개.`,
          `본문: ${include_text === false ? "목차만" : "포함"}.`,
          `HTML: ${include_html === true ? "포함" : "제외"}.`
        ].join(" ");
        return toToolResult({ document: resultDocument }, textPayload);
      } catch (error) {
        return toToolError(error);
      }
    }
  );

  server.registerTool(
    "search_standard_dual",
    {
      title: "Search KDS and KCS Together",
      description: "Search KDS design standards and KCS construction specifications in parallel for the same topic and return separate result sets.",
      inputSchema: searchStandardDualInputSchema,
      outputSchema: dualOutputSchema,
      annotations: { readOnlyHint: true }
    },
    async (input, extra) => {
      try {
        const service = getStandardsService(dependencies);
        const result = await service.searchStandardDual(toSearchInput(input), extra?.signal ? { signal: extra.signal } : {});
        const metadata = fetchedAt(service.metadataFetchedAt);
        return toToolResult({ result, ...metadata }, { ...result, ...metadata });
      } catch (error) {
        return toToolError(error);
      }
    }
  );

  server.registerTool(
    "find_clause",
    {
      title: "Find Clause Evidence",
      description: "Find clause-level evidence from KCSC CodeViewer contents for a natural-language query. Read searchScope before reporting: 'unresolved' means no candidate body was searched, and a non-empty failures list means results are partial.",
      inputSchema: findClauseInputSchema,
      outputSchema: clausesOutputSchema,
      annotations: { readOnlyHint: true }
    },
    async (input, extra) => {
      try {
        const service = getStandardsService(dependencies);
        const finder = new ClauseFinder(service);
        const result = await finder.findClauseWithDiagnostics({
          ...toSearchInput(input),
          ...(input.standard_code ? { standardCode: input.standard_code } : {}),
          ...(input.candidate_limit ? { candidateLimit: input.candidate_limit } : {})
        }, extra?.signal ? { signal: extra.signal } : {});
        return toToolResult({
          clauses: result.clauses,
          failures: result.failures,
          searchScope: result.searchScope,
          searchedCodes: result.searchedCodes,
          ...(result.scopeNote ? { scopeNote: result.scopeNote } : {})
        });
      } catch (error) {
        return toToolError(error);
      }
    }
  );

  server.registerTool(
    "latest_check",
    {
      title: "Current Standard Metadata Check",
      description: "Check whether a standard code exists in current KCSC CodeList metadata. This does not determine project contractual applicability.",
      inputSchema: latestCheckInputSchema,
      outputSchema: latestOutputSchema,
      annotations: { readOnlyHint: true }
    },
    async ({ code }, extra) => {
      try {
        const service = getStandardsService(dependencies);
        const result = await service.latestCheck(code, extra?.signal ? { signal: extra.signal } : {});
        const metadata = fetchedAt(service.metadataFetchedAt);
        return toToolResult({ result, ...metadata }, { ...result, ...metadata });
      } catch (error) {
        return toToolError(error);
      }
    }
  );

  server.registerTool(
    "check_applicability",
    {
      title: "Check Standard Applicability",
      description: "Advisory check for whether a standard may apply to a project/work context. This does not determine contractual applicability.",
      inputSchema: checkApplicabilityInputSchema,
      outputSchema: applicabilityOutputSchema,
      annotations: { readOnlyHint: true }
    },
    async ({ code, project_type, work_type, specialty_type }, extra) => {
      try {
        const service = getStandardsService(dependencies);
        const checker = new ApplicabilityChecker(service);
        const result = await checker.check({
          standardCode: code,
          ...(project_type ? { projectType: project_type } : {}),
          ...(work_type ? { workType: work_type } : {}),
          ...(specialty_type ? { specialtyType: specialty_type } : {})
        }, extra?.signal ? { signal: extra.signal } : {});
        return toToolResult({ result }, result);
      } catch (error) {
        return toToolError(error);
      }
    }
  );

  server.registerTool(
    "verify_citation",
    {
      title: "Verify Standard Citations",
      description: "Verify KDS/KCS/specialty citations in two stages: the code exists in current KCSC metadata, and a clause/paragraph/table cited right after the code exists in the current document body. Read verificationLevel: only 'clause-found' confirms a clause; 'code-only' confirms the code alone. contentMatch is always 'not-evaluated': compare each citation's context with clauseCheck.excerpt before relying on it.",
      inputSchema: verifyCitationInputSchema,
      outputSchema: citationsOutputSchema,
      annotations: { readOnlyHint: true }
    },
    async ({ text, check_clauses, max_documents }, extra) => {
      try {
        const requestOptions = extra?.signal ? { signal: extra.signal } : {};
        const client = getKcscClient(dependencies);
        const metadata = await client.fetchCodeList(requestOptions);
        const citations = await verifyCitationsWithClauses(
          text,
          metadata,
          (code) => getStandardsService(dependencies).getStandard(code, requestOptions),
          {
            ...(check_clauses !== undefined ? { checkClauses: check_clauses } : {}),
            ...(max_documents !== undefined ? { maxDocuments: max_documents } : {}),
            ...(extra?.signal ? { signal: extra.signal } : {})
          }
        );
        return toToolResult({ citations, ...fetchedAt(client.codeListFetchedAt) });
      } catch (error) {
        return toToolError(error);
      }
    }
  );
}

function fetchedAt(value: string | undefined): { metadataFetchedAt?: string } {
  return value ? { metadataFetchedAt: value } : {};
}
