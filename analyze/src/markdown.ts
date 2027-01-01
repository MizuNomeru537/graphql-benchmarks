import type {
  AggregatedServerMetrics,
  BenchmarkGroupResult,
  BenchmarkSample,
  MarkdownLinkReference,
} from "./types.js";
import { resolveServerDisplayName } from "./parser.js";

export const RESULTS_START_MARKER = "<!-- PERFORMANCE_RESULTS_START -->";
export const RESULTS_END_MARKER = "<!-- PERFORMANCE_RESULTS_END -->";

export function average(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sum = values.reduce((acc, cur) => acc + cur, 0);
  return sum / values.length;
}

export function formatMetricNumber(value: number): string {
  const fixed = value.toFixed(2);
  const [intPart = "0", decPart = "00"] = fixed.split(".");
  const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${withCommas}.${decPart}`;
}

export function aggregateBenchmarkSamples(
  samples: readonly BenchmarkSample[],
  queriesByBench: ReadonlyMap<number, string>,
  references: readonly MarkdownLinkReference[]
): readonly BenchmarkGroupResult[] {
  const byBench = new Map<number, Map<string, BenchmarkSample[]>>();

  for (const sample of samples) {
    let serverMap = byBench.get(sample.meta.benchNumber);
    if (!serverMap) {
      serverMap = new Map<string, BenchmarkSample[]>();
      byBench.set(sample.meta.benchNumber, serverMap);
    }
    const bucket = serverMap.get(sample.meta.serverKey);
    if (bucket) {
      bucket.push(sample);
    } else {
      serverMap.set(sample.meta.serverKey, [sample]);
    }
  }

  const sortedBenchNumbers = [...byBench.keys()].sort((a, b) => a - b);
  const results: BenchmarkGroupResult[] = [];

  for (const benchNumber of sortedBenchNumbers) {
    const serverMap = byBench.get(benchNumber);
    if (!serverMap || serverMap.size === 0) {
      continue;
    }

    const rawAggregates: Array<{
      serverKey: string;
      displayName: string;
      avgRequestsPerSec: number;
      avgLatencyMs: number;
    }> = [];

    for (const [serverKey, runs] of serverMap.entries()) {
      const avgRequestsPerSec = average(
        runs.map((r) => r.metrics.requestsPerSec)
      );
      const avgLatencyMs = average(runs.map((r) => r.metrics.latencyMs));
      rawAggregates.push({
        serverKey,
        displayName: resolveServerDisplayName(serverKey, references),
        avgRequestsPerSec,
        avgLatencyMs,
      });
    }

    rawAggregates.sort((a, b) => b.avgRequestsPerSec - a.avgRequestsPerSec);
    const slowest = rawAggregates[rawAggregates.length - 1];
    const baselineRps =
      slowest && slowest.avgRequestsPerSec > 0 ? slowest.avgRequestsPerSec : 1;

    const servers: AggregatedServerMetrics[] = rawAggregates.map((entry) => ({
      ...entry,
      relativePerformance: entry.avgRequestsPerSec / baselineRps,
    }));

    results.push({
      benchNumber,
      query: queriesByBench.get(benchNumber) ?? `Query ${benchNumber}`,
      servers,
    });
  }

  return results;
}

export function buildResultsTable(
  groups: readonly BenchmarkGroupResult[]
): string {
  const lines: string[] = [
    "| Query | Server | Requests/sec | Latency (ms) | Relative |",
    "|-------:|--------:|--------------:|--------------:|---------:|",
  ];

  for (const group of groups) {
    lines.push(`| ${group.benchNumber} | \`${group.query}\` |`);
    for (const srv of group.servers) {
      const rpsFormatted = formatMetricNumber(srv.avgRequestsPerSec);
      const latFormatted = formatMetricNumber(srv.avgLatencyMs);
      const relFormatted = srv.relativePerformance.toFixed(2);
      lines.push(
        `|| [${srv.displayName}] | \`${rpsFormatted}\` | \`${latFormatted}\` | \`${relFormatted}x\` |`
      );
    }
  }

  return lines.join("\n");
}

export function buildResultsMarkdown(
  groups: readonly BenchmarkGroupResult[]
): string {
  const table = buildResultsTable(groups);
  return `${RESULTS_START_MARKER}\n\n${table}\n\n${RESULTS_END_MARKER}\n`;
}

export function injectResultsIntoReadme(
  readmeContent: string,
  resultsMarkdown: string
): string {
  const trimmedBlock = resultsMarkdown.trim();
  const startIdx = readmeContent.indexOf(RESULTS_START_MARKER);
  const endIdx = readmeContent.indexOf(RESULTS_END_MARKER);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = readmeContent.slice(0, startIdx);
    const after = readmeContent.slice(endIdx + RESULTS_END_MARKER.length);
    return `${before}${trimmedBlock}${after}`;
  }

  const suffix = readmeContent.endsWith("\n") ? "\n" : "\n\n";
  return `${readmeContent}${suffix}${trimmedBlock}\n`;
}
