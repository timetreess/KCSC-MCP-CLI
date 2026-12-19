#!/usr/bin/env node
// Checks that replaying the snapshot through the built CLI gives the same verification
// result the live MCP server returned when the snapshot was captured (snapshot.recorded).
//   npm run build && node demo/check-snapshot.mjs
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const snapshot = JSON.parse(await readFile(new URL("./snapshot/kcsc-2026-12-18.json", import.meta.url), "utf8"));
const { runCli } = await import(pathToFileURL(resolve(process.env.KCSC_DEMO_CLI ?? "dist/src/cli/index.js")).href);

let output = "";
const io = { stdout: { write: (chunk) => { output += chunk; return true; } }, stderr: process.stderr };
const code = await runCli(["verify", "--text", snapshot.verify.text, "--json"], io, {
  createService: () => ({ getStandard: async (c) => snapshot.documents[c] }),
  fetchMetadata: async () => snapshot.metadata
});
if (code !== 0) {
  process.exit(code);
}

const actual = JSON.parse(output).citations.map((c) => ({
  normalized: c.normalized,
  exists: c.exists,
  verificationLevel: c.verificationLevel,
  ...(c.clauseCheck?.title ? { clauseTitle: c.clauseCheck.title } : {}),
  ...(c.clauseCheck?.excerpt ? { excerpt: c.clauseCheck.excerpt } : {})
}));
const expected = snapshot.recorded.verify_citation;
if (JSON.stringify(actual) !== JSON.stringify(expected)) {
  process.stderr.write(`Mismatch.\nexpected: ${JSON.stringify(expected, null, 2)}\nactual: ${JSON.stringify(actual, null, 2)}\n`);
  process.exit(1);
}
process.stdout.write(`Snapshot replay matches the recorded live result (${actual.length} citations).\n`);
