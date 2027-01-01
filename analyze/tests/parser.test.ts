import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runAnalyze } from "../src/index.js";
import {
  aggregateBenchmarkSamples,
  buildResultsMarkdown,
  injectResultsIntoReadme,
} from "../src/markdown.js";
import {
  formatGraphqlQuery,
  parseBenchmarkFilename,
  parseMarkdownReferenceLabels,
  parseQueryFromWrkLua,
  parseWrkOutput,
  resolveServerDisplayName,
} from "../src/parser.js";
import type { BenchmarkSample } from "../src/types.js";

test("parseWrkOutput extracts Requests/sec and normalizes Latency units to ms", () => {
  const sampleMs = `
Running 10s test @ http://localhost:8000/graphql
  4 threads and 100 connections
  Thread Stats   Avg      Stdev     Max   +/- Stdev
    Latency     4.30ms    1.12ms  18.40ms   79.10%
    Req/Sec     5.72k   310.12     6.40k    71.00%
  228050 requests in 10.00s, 45.12MB read
Requests/sec:  22805.00
Transfer/sec:      4.51MB
`;
  const parsedMs = parseWrkOutput(sampleMs);
  assert.equal(parsedMs.requestsPerSec, 22805);
  assert.equal(parsedMs.latencyMs, 4.3);

  const sampleUsAndS = `
    Latency   850.00us  120.00us   2.00ms   80.00%
Requests/sec:   1.5k
`;
  const parsedUs = parseWrkOutput(sampleUsAndS);
  assert.equal(parsedUs.requestsPerSec, 1500);
  assert.ok(Math.abs(parsedUs.latencyMs - 0.85) < 1e-9);
});

test("parseBenchmarkFilename handles multi-segment underscore service names generically", () => {
  const meta1 = parseBenchmarkFilename(
    "bench1_result3_graphql_async_graphql_run.sh.txt"
  );
  assert.deepEqual(meta1, {
    benchNumber: 1,
    runNumber: 3,
    serverKey: "async_graphql",
  });

  const meta2 = parseBenchmarkFilename(
    "/tmp/bench2_result1_graphql_apollo_server_run.sh.txt"
  );
  assert.deepEqual(meta2, {
    benchNumber: 2,
    runNumber: 1,
    serverKey: "apollo_server",
  });
});

test("resolveServerDisplayName resolves labels dynamically from README references without hardcoded servers", () => {
  const readmeSnippet = `
[Tailcall]: https://github.com/tailcallhq/tailcall
[Gqlgen]: https://github.com/99designs/gqlgen
[Apollo GraphQL]: https://github.com/apollographql/apollo-server
[Netflix DGS]: https://github.com/netflix/dgs-framework
[Caliban]: https://github.com/ghostdogpr/caliban
[async-graphql]: https://github.com/async-graphql/async-graphql
[Hasura]: https://github.com/hasura/graphql-engine
[GraphQL JIT]: https://github.com/zalando-incubator/graphql-jit
`;
  const refs = parseMarkdownReferenceLabels(readmeSnippet);
  assert.equal(resolveServerDisplayName("apollo_server", refs), "Apollo GraphQL");
  assert.equal(resolveServerDisplayName("netflix_dgs", refs), "Netflix DGS");
  assert.equal(resolveServerDisplayName("async_graphql", refs), "async-graphql");
  assert.equal(resolveServerDisplayName("graphql_jit", refs), "GraphQL JIT");
  assert.equal(resolveServerDisplayName("brand_new_engine", refs), "Brand New Engine");
});

test("parseQueryFromWrkLua & formatGraphqlQuery format all benchmark queries accurately", () => {
  assert.equal(
    parseQueryFromWrkLua(
      `wrk.body = '{"operationName":null,"variables":{},"query":"{posts{id,userId,title,user{id,name,email}}}"}'`
    ),
    "{ posts { id userId title user { id name email }}}"
  );
  assert.equal(formatGraphqlQuery("{posts{title}}"), "{ posts { title }}");
  assert.equal(formatGraphqlQuery("{greet}"), "{ greet }");
});

test("aggregateBenchmarkSamples & buildResultsMarkdown reproduce exact benchmark Markdown table format", () => {
  const refs = parseMarkdownReferenceLabels(
    "[Tailcall]: https://github.com/tailcallhq/tailcall\n[Hasura]: https://github.com/hasura/graphql-engine"
  );
  const samples: BenchmarkSample[] = [
    {
      filePath: "bench1_result1_graphql_tailcall_run.sh.txt",
      meta: { benchNumber: 1, runNumber: 1, serverKey: "tailcall" },
      metrics: { requestsPerSec: 22800, latencyMs: 4.2 },
    },
    {
      filePath: "bench1_result2_graphql_tailcall_run.sh.txt",
      meta: { benchNumber: 1, runNumber: 2, serverKey: "tailcall" },
      metrics: { requestsPerSec: 22810, latencyMs: 4.4 },
    },
    {
      filePath: "bench1_result1_graphql_hasura_run.sh.txt",
      meta: { benchNumber: 1, runNumber: 1, serverKey: "hasura" },
      metrics: { requestsPerSec: 106.4, latencyMs: 824.18 },
    },
  ];
  const queries = new Map<number, string>([
    [1, "{ posts { id userId title user { id name email }}}"],
  ]);
  const groups = aggregateBenchmarkSamples(samples, queries, refs);
  const md = buildResultsMarkdown(groups);

  const expected = [
    "<!-- PERFORMANCE_RESULTS_START -->",
    "",
    "| Query | Server | Requests/sec | Latency (ms) | Relative |",
    "|-------:|--------:|--------------:|--------------:|---------:|",
    "| 1 | `{ posts { id userId title user { id name email }}}` |",
    "|| [Tailcall] | `22,805.00` | `4.30` | `214.33x` |",
    "|| [Hasura] | `106.40` | `824.18` | `1.00x` |",
    "",
    "<!-- PERFORMANCE_RESULTS_END -->",
    "",
  ].join("\n");

  assert.equal(md, expected);

  const updatedReadme = injectResultsIntoReadme(
    "# Demo\n\n<!-- PERFORMANCE_RESULTS_START -->\nOLD\n<!-- PERFORMANCE_RESULTS_END -->\n\nFooter\n",
    md
  );
  assert.ok(!updatedReadme.includes("OLD"));
  assert.ok(updatedReadme.includes("|| [Tailcall] | `22,805.00`"));
  assert.ok(updatedReadme.endsWith("\n\nFooter\n"));
});

test("runAnalyze end-to-end discovers files, writes results.md & README.md, and cleans up txt artifacts", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "gql-e2e-"));
  try {
    await fs.mkdir(path.join(tmpDir, "wrk"), { recursive: true });
    await fs.writeFile(
      path.join(tmpDir, "wrk", "wrk1.lua"),
      `wrk.body = '{"query":"{greet}"}'\n`,
      "utf8"
    );
    await fs.writeFile(
      path.join(tmpDir, "README.md"),
      "[Tailcall]: https://github.com/tailcallhq/tailcall\n\n<!-- PERFORMANCE_RESULTS_START -->\nplaceholder\n<!-- PERFORMANCE_RESULTS_END -->\n",
      "utf8"
    );
    const txtPath = path.join(
      tmpDir,
      "bench1_result1_graphql_tailcall_run.sh.txt"
    );
    await fs.writeFile(
      txtPath,
      "  Latency     2.09ms   0.50ms  10.00ms  80%\nRequests/sec: 46811.10\n",
      "utf8"
    );

    await runAnalyze({ rootDir: tmpDir, skipPlots: true });

    const resultsContent = await fs.readFile(
      path.join(tmpDir, "results.md"),
      "utf8"
    );
    const readmeContent = await fs.readFile(
      path.join(tmpDir, "README.md"),
      "utf8"
    );
    assert.ok(
      resultsContent.includes(
        "|| [Tailcall] | `46,811.10` | `2.09` | `1.00x` |"
      )
    );
    assert.ok(readmeContent.includes("`46,811.10`"));

    await assert.rejects(fs.access(txtPath));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
