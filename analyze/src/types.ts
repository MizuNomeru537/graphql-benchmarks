export interface WrkMetrics {
  readonly requestsPerSec: number;
  readonly latencyMs: number;
}

export interface ParsedBenchmarkFileMeta {
  readonly benchNumber: number;
  readonly runNumber: number;
  readonly serverKey: string;
}

export interface BenchmarkSample {
  readonly filePath: string;
  readonly meta: ParsedBenchmarkFileMeta;
  readonly metrics: WrkMetrics;
}

export interface MarkdownLinkReference {
  readonly label: string;
  readonly url: string;
}

export interface AggregatedServerMetrics {
  readonly serverKey: string;
  readonly displayName: string;
  readonly avgRequestsPerSec: number;
  readonly avgLatencyMs: number;
  readonly relativePerformance: number;
}

export interface BenchmarkGroupResult {
  readonly benchNumber: number;
  readonly query: string;
  readonly servers: readonly AggregatedServerMetrics[];
}
