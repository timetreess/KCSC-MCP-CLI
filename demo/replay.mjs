#!/usr/bin/env node
// Replays the README demo's `search` and `verify` commands through the real CLI code
// (runCli from the built dist) with KCSC responses recorded in demo/snapshot/.
// Use it only where the KCSC OpenAPI is unreachable. It answers the exact recorded
// commands and nothing else, so it can never print a result that was not recorded.
//
//   node demo/replay.mjs search "가설흙막이" --type KDS --limit 3
//   node demo/replay.mjs verify --text "<recorded text>"
//
// The CLI module comes from ./dist/src/cli/index.js in the current directory
// (the checkout being demoed), or from KCSC_DEMO_CLI if set.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const snapshotUrl = new URL("./snapshot/kcsc-2026-12-18.json", import.meta.url);
const snapshot = JSON.parse(await readFile(snapshotUrl, "utf8"));
const cliPath = resolve(process.env.KCSC_DEMO_CLI ?? "dist/src/cli/index.js");
const { runCli, parseArgs } = await import(pathToFileURL(cliPath).href);

const args = process.argv.slice(2);

function fail(message) {
  process.stderr.write(`replay: ${message}\n`);
  process.exit(2);
}

// Compare the whole invocation as the CLI itself parses it (last value wins for a
// repeated option), so extra terms, extra filters or an overridden option never get
// the recorded answer.
function sameInvocation(recordedArgs) {
  const actual = parseArgs(args);
  const expected = parseArgs(recordedArgs);
  const sameList = (a, b) => a.length === b.length && a.every((value, index) => value === b[index]);
  const actualKeys = Object.keys(actual.options).sort();
  const expectedKeys = Object.keys(expected.options).sort();
  return actual.command === expected.command
    && sameList(actual.positional, expected.positional)
    && sameList(actualKeys, expectedKeys)
    && expectedKeys.every((key) => actual.options[key] === expected.options[key]);
}

const recordedSearch = ["search", snapshot.search.query, ...Object.entries(snapshot.search.options).flatMap(([key, value]) => [`--${key}`, value])];
const recordedVerify = ["verify", "--text", snapshot.verify.text];

if (args[0] === "search") {
  if (!sameInvocation(recordedSearch)) {
    fail(`no recorded response for this search. Recorded: search "${snapshot.search.query}" ${Object.entries(snapshot.search.options).map(([k, v]) => `--${k} ${v}`).join(" ")}`);
  }
} else if (args[0] === "verify") {
  if (!sameInvocation(recordedVerify)) {
    fail(`no recorded response for this text. Recorded: verify --text "${snapshot.verify.text}"`);
  }
} else {
  fail("only the recorded `search` and `verify` commands can be replayed.");
}

const service = {
  async searchStandard() {
    return snapshot.search.results;
  },
  async getStandard(code) {
    const document = snapshot.documents[code];
    if (!document) {
      throw new Error(`replay: ${code} is not in the snapshot.`);
    }
    return document;
  }
};

const exitCode = await runCli(args, undefined, {
  createService: () => service,
  fetchMetadata: async () => snapshot.metadata
});
process.exit(exitCode);
