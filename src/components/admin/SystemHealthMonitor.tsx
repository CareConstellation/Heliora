'use client';

import { useEffect, useState } from 'react';
import { Activity } from 'lucide-react';

export type HealthStatus = 'operational' | 'degraded' | 'offline';

export interface HealthTarget {
  id: string;
  label: string;
  url: string;
}

export interface HealthReading {
  id: string;
  status: HealthStatus;
  latencyMs: number | null;
}

export const DEGRADED_LATENCY_MS = 1500;
export const PING_TIMEOUT_MS = 5000;
export const PING_INTERVAL_MS = 30000;

export const HEALTH_TARGETS: HealthTarget[] = [
  {
    id: 'soroban-rpc',
    label: 'Soroban RPC',
    url: process.env.NEXT_PUBLIC_SOROBAN_RPC_URL ?? 'https://soroban-testnet.stellar.org',
  },
  {
    id: 'horizon',
    label: 'Horizon',
    url: process.env.NEXT_PUBLIC_HORIZON_URL ?? 'https://horizon-testnet.stellar.org',
  },
  { id: 'ipfs', label: 'IPFS gateway', url: 'https://ipfs.io/ipfs/' },
];

/** Maps a ping outcome to a status indicator. */
export function classifyHealth(ok: boolean, latencyMs: number | null): HealthStatus {
  if (!ok || latencyMs === null) return 'offline';
  return latencyMs > DEGRADED_LATENCY_MS ? 'degraded' : 'operational';
}

const STATUS_LABEL: Record<HealthStatus, string> = {
  operational: 'Operational',
  degraded: 'Degraded',
  offline: 'Offline',
};

const STATUS_COLOR: Record<HealthStatus, string> = {
  operational: '#00C896',
  degraded: '#FCD34D',
  offline: '#F87171',
};

async function pingTarget(target: HealthTarget): Promise<HealthReading> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PING_TIMEOUT_MS);
  const started = performance.now();
  try {
    const res = await fetch(target.url, { method: 'GET', cache: 'no-store', signal: controller.signal });
    const latencyMs = Math.round(performance.now() - started);
    return { id: target.id, status: classifyHealth(res.ok, latencyMs), latencyMs };
  } catch {
    return { id: target.id, status: 'offline', latencyMs: null };
  } finally {
    clearTimeout(timer);
  }
}

export default function SystemHealthMonitor() {
  const [readings, setReadings] = useState<Record<string, HealthReading>>({});
  const [activeCalls, setActiveCalls] = useState(0);

  useEffect(() => {
    let cancelled = false;

    const runPings = async () => {
      setActiveCalls((n) => n + HEALTH_TARGETS.length);
      const results = await Promise.all(
        HEALTH_TARGETS.map(async (target) => {
          const reading = await pingTarget(target);
          if (!cancelled) setActiveCalls((n) => n - 1);
          return reading;
        }),
      );
      if (!cancelled) {
        setReadings(Object.fromEntries(results.map((r) => [r.id, r])));
      }
    };

    runPings();
    const interval = setInterval(runPings, PING_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  return (
    <section
      className="mt-6 rounded-[14px] p-5"
      style={{ background: 'var(--bg-card)', border: '1px solid rgba(255,255,255,.07)' }}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-text-1 flex items-center gap-2">
          <Activity className="w-4 h-4 text-brand" />
          System health
        </h2>
        <span className="text-xs text-text-3" aria-live="polite">
          Active calls: {activeCalls}
        </span>
      </div>
      <ul className="mt-4 grid gap-2 sm:grid-cols-3">
        {HEALTH_TARGETS.map((target) => {
          const reading = readings[target.id];
          const status: HealthStatus | 'pending' = reading ? reading.status : 'pending';
          return (
            <li
              key={target.id}
              className="flex items-center justify-between rounded-[9px] px-3 py-2.5"
              style={{ background: 'var(--bg-inset)' }}
            >
              <span className="text-xs text-text-2">{target.label}</span>
              <span className="text-xs font-medium" style={{ color: status === 'pending' ? '#8E9E99' : STATUS_COLOR[status] }}>
                {status === 'pending' ? 'Checking' : STATUS_LABEL[status]}
                {reading?.latencyMs != null ? ` · ${reading.latencyMs} ms` : ''}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
