'use client';

import { useMemo, useState } from 'react';
import { Target, Trophy } from 'lucide-react';

export type GoalMetric = 'bloodPressure' | 'glucose' | 'bmi';

export interface HealthReadingPoint {
  date: string;
  bloodPressure?: number;
  glucose?: number;
  bmi?: number;
}

export interface HealthGoals {
  bloodPressure: number;
  glucose: number;
  bmi: number;
}

export const DEFAULT_GOALS: HealthGoals = { bloodPressure: 120, glucose: 100, bmi: 24.9 };

const METRIC_LABEL: Record<GoalMetric, string> = {
  bloodPressure: 'Systolic BP (mmHg)',
  glucose: 'Glucose (mg/dL)',
  bmi: 'BMI',
};

/**
 * Progress toward a "lower is better" target, as a percentage of the way from the
 * first recorded value to the target. Returns 100 once the target is met.
 */
export function goalProgress(readings: number[], target: number): number {
  if (readings.length === 0) return 0;
  const first = readings[0];
  const latest = readings[readings.length - 1];
  if (latest <= target) return 100;
  if (first <= target) return 0;
  const pct = ((first - latest) / (first - target)) * 100;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

export function isGoalAchieved(readings: number[], target: number): boolean {
  return readings.length > 0 && readings[readings.length - 1] <= target;
}

function Chart({ values, target, label }: { values: number[]; target: number; label: string }) {
  if (values.length === 0) {
    return <p className="text-xs text-text-3">No readings yet.</p>;
  }
  const width = 240;
  const height = 70;
  const all = [...values, target];
  const min = Math.min(...all);
  const max = Math.max(...all);
  const range = max - min || 1;
  const y = (v: number) => height - 4 - ((v - min) / range) * (height - 8);
  const step = values.length > 1 ? width / (values.length - 1) : 0;
  const line = values.map((v, i) => `${i * step},${y(v)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-24" role="img" aria-label={`${label} readings against target`}>
      <line x1="0" x2={width} y1={y(target)} y2={y(target)} stroke="#60A5FA" strokeDasharray="4 3" strokeWidth="1.5" />
      <polyline points={line} fill="none" stroke="#00C896" strokeWidth="2" />
    </svg>
  );
}

export default function HealthGoalTracker({ readings = [] as HealthReadingPoint[] }: { readings?: HealthReadingPoint[] }) {
  const [goals, setGoals] = useState<HealthGoals>(DEFAULT_GOALS);

  const series = useMemo(
    () => ({
      bloodPressure: readings.map((r) => r.bloodPressure).filter((v): v is number => v != null),
      glucose: readings.map((r) => r.glucose).filter((v): v is number => v != null),
      bmi: readings.map((r) => r.bmi).filter((v): v is number => v != null),
    }),
    [readings],
  );

  const metrics: GoalMetric[] = ['bloodPressure', 'glucose', 'bmi'];

  return (
    <section
      className="mt-6 rounded-[14px] p-5"
      style={{ background: 'var(--bg-card)', border: '1px solid rgba(255,255,255,.07)' }}
    >
      <h2 className="text-sm font-semibold text-text-1 flex items-center gap-2">
        <Target className="w-4 h-4 text-brand" />
        Health goals
      </h2>
      <div className="grid gap-4 md:grid-cols-3 mt-4">
        {metrics.map((metric) => {
          const values = series[metric];
          const achieved = isGoalAchieved(values, goals[metric]);
          return (
            <div key={metric} className="rounded-[10px] p-3" style={{ background: 'var(--bg-inset)' }}>
              <div className="flex items-center justify-between">
                <p className="text-xs text-text-2">{METRIC_LABEL[metric]}</p>
                {achieved && (
                  <span className="badge-green flex items-center gap-1">
                    <Trophy className="w-3 h-3" />
                    Goal met
                  </span>
                )}
              </div>
              <label className="flex items-center gap-2 mt-2 text-2xs text-text-3">
                Target
                <input
                  type="number"
                  step="0.1"
                  className="input text-xs py-1 w-24"
                  value={goals[metric]}
                  onChange={(e) => setGoals((g) => ({ ...g, [metric]: Number(e.target.value) }))}
                />
              </label>
              <p className="text-2xs text-text-3 mt-2">Progress {goalProgress(values, goals[metric])}%</p>
              <Chart values={values} target={goals[metric]} label={METRIC_LABEL[metric]} />
            </div>
          );
        })}
      </div>
    </section>
  );
}
