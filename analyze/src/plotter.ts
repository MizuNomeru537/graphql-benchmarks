import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { BenchmarkGroupResult } from "./types.js";

function toPosixGnuplotPath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

export function isGnuplotAvailable(): boolean {
  const probe = spawnSync("gnuplot", ["--version"], { encoding: "utf8" });
  return probe.status === 0;
}

export async function generateHistogramsForBenchmark(
  group: BenchmarkGroupResult,
  assetsDir: string
): Promise<void> {
  await fs.mkdir(assetsDir, { recursive: true });

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "gql-bench-"));
  const reqSecDatPath = path.join(tmpDir, `reqSec_${group.benchNumber}.dat`);
  const latencyDatPath = path.join(tmpDir, `latency_${group.benchNumber}.dat`);

  const reqSecRows = [
    "Server Value",
    ...group.servers.map(
      (s) => `"${s.displayName}" ${s.avgRequestsPerSec.toFixed(4)}`
    ),
  ];
  const latencyRows = [
    "Server Value",
    ...group.servers.map(
      (s) => `"${s.displayName}" ${s.avgLatencyMs.toFixed(4)}`
    ),
  ];

  await fs.writeFile(reqSecDatPath, `${reqSecRows.join("\n")}\n`, "utf8");
  await fs.writeFile(latencyDatPath, `${latencyRows.join("\n")}\n`, "utf8");

  const reqOut = path.join(
    assetsDir,
    `req_sec_histogram${group.benchNumber}.png`
  );
  const latOut = path.join(
    assetsDir,
    `latency_histogram${group.benchNumber}.png`
  );

  const script = [
    'set term pngcairo size 1280,720 enhanced font "Courier,12"',
    `set output "${toPosixGnuplotPath(reqOut)}"`,
    "set style data histograms",
    "set style histogram cluster gap 1",
    "set style fill solid border -1",
    "set xtics rotate by -45",
    "set boxwidth 0.9",
    'set title "Requests/Sec"',
    `stats "${toPosixGnuplotPath(reqSecDatPath)}" using 2 nooutput`,
    "set yrange [0:STATS_max*1.2]",
    "set key outside right top",
    `plot "${toPosixGnuplotPath(reqSecDatPath)}" using 2:xtic(1) title "Req/Sec"`,
    "",
    `set output "${toPosixGnuplotPath(latOut)}"`,
    'set title "Latency (in ms)"',
    `stats "${toPosixGnuplotPath(latencyDatPath)}" using 2 nooutput`,
    "set yrange [0:STATS_max*1.2]",
    `plot "${toPosixGnuplotPath(latencyDatPath)}" using 2:xtic(1) title "Latency"`,
    "",
  ].join("\n");

  try {
    const res = spawnSync("gnuplot", [], {
      input: script,
      encoding: "utf8",
    });
    if (res.status !== 0) {
      const detail = (res.stderr || res.error?.message || "unknown error").trim();
      throw new Error(`gnuplot exited with status ${String(res.status)}: ${detail}`);
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}
