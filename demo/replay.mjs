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
const { runCli } = await import(pathToFileURL(cliPath).href);

const args = process.argv.slice(2);
const [command, ...rest] = args;

function fail(message) {
  process.stderr.write(`replay: ${message}\n`);
  process.exit(2);
}

function optionValue(name) {
  const index = rest.indexOf(`--${name}`);
  return index >= 0 ? rest[index + 1] : undefined;
}

if (command === "search") {
  const query = rest.find((value, index) => !value.startsWith("--") && !rest[index - 1]?.startsWith("--"));
  const recorded = snapshot.search;
  const sameOptions = Object.entries(recorded.options).every(([key, value]) => optionValue(key) === value);
  if (query !== recorded.query || !sameOptions) {
    fail(`no recorded response for this search. Recorded: search "${recorded.query}" ${Object.entries(recorded.options).map(([k, v]) => `--${k} ${v}`).join(" ")}`);
  }
} else if (command === "verify") {
  if (optionValue("text") !== snapshot.verify.text) {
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
