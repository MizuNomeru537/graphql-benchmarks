import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  aggregateBenchmarkSamples,
  buildResultsMarkdown,
  buildResultsTable,
  injectResultsIntoReadme,
} from "./markdown.js";
import {
  parseBenchmarkFilename,
  parseMarkdownReferenceLabels,
  parseQueryFromWrkLua,
  parseWrkOutput,
} from "./parser.js";
import {
  generateHistogramsForBenchmark,
  isGnuplotAvailable,
} from "./plotter.js";
import type { BenchmarkSample, MarkdownLinkReference } from "./types.js";

async function discoverBenchmarkFiles(rootDir: string): Promise<string[]> {
  const entries = await fs.readdir(rootDir, { withFileTypes: true });
  const matched: string[] = [];
  for (const entry of entries) {
    if (entry.isFile() && parseBenchmarkFilename(entry.name) !== undefined) {
      matched.push(path.join(rootDir, entry.name));
    }
  }
  return matched.sort();
}

async function loadQueriesByBench(
  rootDir: string,
  benchNumbers: readonly number[]
): Promise<Map<number, string>> {
  const queries = new Map<number, string>();
  for (const bench of benchNumbers) {
    const luaPath = path.join(rootDir, "wrk", `wrk${bench}.lua`);
    try {
      const luaContent = await fs.readFile(luaPath, "utf8");
      const query = parseQueryFromWrkLua(luaContent);
      if (query !== undefined) {
        queries.set(bench, query);
      }
    } catch {
      // Optional if custom benchmark numbers do not have a matching wrk lua file
    }
  }
  return queries;
}

export interface RunAnalyzeOptions {
  readonly rootDir: string;
  readonly explicitFiles?: readonly string[];
  readonly deleteConsumedFiles?: boolean;
  readonly skipPlots?: boolean;
}

export async function runAnalyze(options: RunAnalyzeOptions): Promise<string> {
  const {
    rootDir,
    explicitFiles,
    deleteConsumedFiles = true,
    skipPlots = false,
  } = options;

  const targetFiles =
    explicitFiles && explicitFiles.length > 0
      ? explicitFiles.map((f) => path.resolve(rootDir, f))
      : await discoverBenchmarkFiles(rootDir);

  if (targetFiles.length === 0) {
    throw new Error(`No benchmark result files found in ${rootDir}`);
  }

  const samples: BenchmarkSample[] = [];
  const benchSet = new Set<number>();

  for (const filePath of targetFiles) {
    const meta = parseBenchmarkFilename(filePath);
    if (!meta) {
      throw new Error(
        `Unrecognized benchmark result filename format: ${path.basename(filePath)}`
      );
    }
    const content = await fs.readFile(filePath, "utf8");
    const metrics = parseWrkOutput(content);
    benchSet.add(meta.benchNumber);
    samples.push({ filePath, meta, metrics });
  }

  const readmePath = path.join(rootDir, "README.md");
  let readmeContent = "";
  let references: readonly MarkdownLinkReference[] = [];
  try {
    readmeContent = await fs.readFile(readmePath, "utf8");
    references = parseMarkdownReferenceLabels(readmeContent);
  } catch {
    references = [];
  }

  const queriesByBench = await loadQueriesByBench(rootDir, [...benchSet]);
  const groups = aggregateBenchmarkSamples(samples, queriesByBench, references);
  const resultsMarkdown = buildResultsMarkdown(groups);

  const resultsPath = path.join(rootDir, "results.md");
  await fs.writeFile(resultsPath, resultsMarkdown, "utf8");

  if (readmeContent !== "") {
    const updatedReadme = injectResultsIntoReadme(
      readmeContent,
      resultsMarkdown
    );
    await fs.writeFile(readmePath, updatedReadme, "utf8");
  }

  if (!skipPlots) {
    if (isGnuplotAvailable()) {
      const assetsDir = path.join(rootDir, "assets");
      for (const group of groups) {
        await generateHistogramsForBenchmark(group, assetsDir);
      }
    } else {
      console.warn(
        "[analyze] gnuplot not found in PATH; skipping PNG histogram generation."
      );
    }
  }

  console.log(buildResultsTable(groups));

  if (deleteConsumedFiles) {
    for (const filePath of targetFiles) {
      await fs.rm(filePath, { force: true });
    }
  }

  return resultsMarkdown;
}

async function main(): Promise<void> {
  const currentFile = fileURLToPath(import.meta.url);
  const defaultRoot = path.resolve(path.dirname(currentFile), "..", "..");
  const cliArgs = process.argv.slice(2);
  const keepFiles = cliArgs.includes("--keep-files");
  const skipPlots = cliArgs.includes("--skip-plots");
  const fileArgs = cliArgs.filter((arg) => !arg.startsWith("--"));

  await runAnalyze({
    rootDir: defaultRoot,
    ...(fileArgs.length > 0 ? { explicitFiles: fileArgs } : {}),
    deleteConsumedFiles: !keepFiles,
    skipPlots,
  });
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  main().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[analyze] Error: ${message}`);
    process.exit(1);
  });
}
