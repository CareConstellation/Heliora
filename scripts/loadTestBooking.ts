/**
 * Concurrency smoke test for appointment booking (#423).
 * Fires N concurrent POST /appointments requests at the same slot and reports
 * p50/p95/p99 latency plus how many succeeded vs. were rejected as conflicts.
 * NOT yet run against a live server/benchmarked — see PR notes.
 * Usage: npx tsx scripts/loadTestBooking.ts [concurrency]
 */
const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';
const CONCURRENCY = Number(process.argv[2] ?? 50);

async function bookOnce(slotId: string): Promise<{ ms: number; status: number }> {
  const start = performance.now();
  const res = await fetch(`${BASE_URL}/appointments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ doctorId: 'load-test-doctor', slotId, patientId: `load-test-${Math.random()}` }),
  }).catch(() => ({ status: 0 }) as Response);
  return { ms: performance.now() - start, status: res.status };
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
}

async function main() {
  const slotId = 'load-test-slot-1';
  const results = await Promise.all(Array.from({ length: CONCURRENCY }, () => bookOnce(slotId)));
  const latencies = results.map((r) => r.ms).sort((a, b) => a - b);
  const booked = results.filter((r) => r.status === 201 || r.status === 200);
  const conflicts = results.filter((r) => r.status === 409);
  const errors = results.filter((r) => r.status === 0 || r.status >= 500);

  console.log(`Concurrency: ${CONCURRENCY}`);
  console.log(`Booked: ${booked.length}, Conflicts (409): ${conflicts.length}, Errors: ${errors.length}`);
  console.log(`p50: ${percentile(latencies, 50).toFixed(1)}ms, p95: ${percentile(latencies, 95).toFixed(1)}ms, p99: ${percentile(latencies, 99).toFixed(1)}ms`);
  if (booked.length > 1) {
    console.error(`DOUBLE-BOOKED: ${booked.length} requests succeeded for the same slot, expected at most 1`);
    process.exitCode = 1;
  }
}

main();
