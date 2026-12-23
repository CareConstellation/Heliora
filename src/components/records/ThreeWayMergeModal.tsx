'use client';

import { useId, useMemo, useState } from 'react';
import { GitMerge, X } from 'lucide-react';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import {
  COMBINABLE_SECTIONS,
  SECTION_LABELS,
  analyzeThreeWayMerge,
  buildMergedSections,
  effectiveChoice,
  resolveSectionValue,
  unresolvedSections,
  type RecordSections,
  type SectionChoice,
  type SectionChoices,
  type SectionMergeState,
} from '@/lib/threeWayMerge';

interface Props {
  /** Common ancestor, or `null` when the offline edit has none. */
  base: RecordSections | null;
  offline: RecordSections;
  server: RecordSections;
  /** Shown in the header, e.g. the patient or record being merged. */
  subtitle?: string;
  onResolve: (merged: RecordSections) => Promise<void> | void;
  onCancel: () => void;
}

const STATE_BADGES: Record<SectionMergeState, { label: string; className: string }> = {
  conflict: { label: 'Conflict: choose a version', className: 'bg-red-100 text-red-800' },
  offline_only: { label: 'Changed offline', className: 'bg-amber-100 text-amber-800' },
  server_only: { label: 'Changed on server', className: 'bg-sky-100 text-sky-800' },
  identical: { label: 'Same change on both sides', className: 'bg-emerald-100 text-emerald-800' },
  unchanged: { label: 'Unchanged', className: 'bg-slate-100 text-slate-600' },
};

const CHOICE_LABELS: Record<SectionChoice, string> = {
  offline: 'Use offline edits',
  server: 'Use server version',
  both: 'Combine both',
};

function SectionText({ value, testId }: { value: string; testId?: string }) {
  return (
    <pre
      data-testid={testId}
      className="min-h-[2.5rem] whitespace-pre-wrap break-words rounded border border-border bg-surface-inset px-2 py-1.5 font-sans text-xs text-text-1"
    >
      {value.trim() ? value : <span className="italic text-text-3">(empty)</span>}
    </pre>
  );
}

/**
 * Three-way merge dialog for an offline clinical edit that collided with a newer
 * server version (#353). Every section shows the offline edit, the server
 * version and the merged result side by side; sections changed on only one side
 * are pre-resolved, and true conflicts must be chosen before saving.
 */
export default function ThreeWayMergeModal({
  base,
  offline,
  server,
  subtitle,
  onResolve,
  onCancel,
}: Props) {
  const titleId = useId();
  const statusId = useId();
  const containerRef = useFocusTrap<HTMLDivElement>(true, onCancel);
  const analysis = useMemo(
    () => analyzeThreeWayMerge(base, offline, server),
    [base, offline, server],
  );
  const [choices, setChoices] = useState<SectionChoices>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const unresolved = unresolvedSections(analysis, choices);
  const conflictCount = analysis.filter((merge) => merge.state === 'conflict').length;
  const merged = useMemo(() => {
    try {
      return buildMergedSections(analysis, choices);
    } catch {
      return null;
    }
  }, [analysis, choices]);

  async function handleSave() {
    if (!merged) {
      setError(`Choose a version for: ${unresolved.map((s) => SECTION_LABELS[s]).join(', ')}.`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onResolve(merged);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the merged record.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4">
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={statusId}
        tabIndex={-1}
        className="flex max-h-[90vh] w-full max-w-5xl flex-col rounded-lg bg-surface-card shadow-2xl"
      >
        <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div>
            <h2
              id={titleId}
              className="flex items-center gap-2 text-base font-semibold text-text-1"
            >
              <GitMerge className="h-4 w-4 text-amber-500" aria-hidden="true" />
              Resolve offline edit conflict
            </h2>
            {subtitle && <p className="mt-0.5 text-xs text-text-2">{subtitle}</p>}
            <p id={statusId} className="mt-1 text-xs text-text-2" aria-live="polite">
              {conflictCount === 0
                ? 'No sections conflict. Review the merged result and save.'
                : unresolved.length === 0
                  ? 'All conflicts resolved. Review the merged result and save.'
                  : `${unresolved.length} of ${conflictCount} conflicting section${conflictCount === 1 ? '' : 's'} still need a choice.`}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close merge dialog"
            className="rounded p-1 text-text-2 hover:bg-surface-hover"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="overflow-y-auto px-5 py-4">
          <div
            aria-hidden="true"
            className="mb-2 hidden grid-cols-3 gap-3 text-2xs font-semibold uppercase tracking-wide text-text-3 md:grid"
          >
            <span>Offline Edits</span>
            <span>Server Version</span>
            <span>Merged Result</span>
          </div>

          <div className="space-y-4">
            {analysis.map((merge) => {
              const badge = STATE_BADGES[merge.state];
              const options: SectionChoice[] = COMBINABLE_SECTIONS.has(merge.section)
                ? ['offline', 'server', 'both']
                : ['offline', 'server'];
              const choice = effectiveChoice(merge, choices);
              return (
                <fieldset
                  key={merge.section}
                  data-testid={`merge-section-${merge.section}`}
                  className={`rounded-lg border p-3 ${
                    merge.state === 'conflict' && choice === null
                      ? 'border-red-300'
                      : 'border-border'
                  }`}
                >
                  <legend className="flex flex-wrap items-center gap-2 px-1 text-xs font-semibold text-text-1">
                    {SECTION_LABELS[merge.section]}
                    <span
                      className={`rounded px-1.5 py-0.5 text-3xs font-medium ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </legend>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    <div>
                      <p className="mb-1 text-2xs font-semibold text-text-3 md:hidden">
                        Offline Edits
                      </p>
                      <SectionText value={merge.offline} testId={`offline-${merge.section}`} />
                    </div>
                    <div>
                      <p className="mb-1 text-2xs font-semibold text-text-3 md:hidden">
                        Server Version
                      </p>
                      <SectionText value={merge.server} testId={`server-${merge.section}`} />
                    </div>
                    <div>
                      <p className="mb-1 text-2xs font-semibold text-text-3 md:hidden">
                        Merged Result
                      </p>
                      {choice !== null ? (
                        <SectionText
                          value={resolveSectionValue(merge, choice)}
                          testId={`merged-${merge.section}`}
                        />
                      ) : (
                        <p
                          data-testid={`merged-${merge.section}`}
                          className="rounded border border-dashed border-red-300 px-2 py-1.5 text-xs text-red-700"
                        >
                          Choose a version below.
                        </p>
                      )}
                    </div>
                  </div>

                  <div
                    role="radiogroup"
                    aria-label={`Version to keep for ${SECTION_LABELS[merge.section]}`}
                    className="mt-2 flex flex-wrap gap-3"
                  >
                    {options.map((option) => (
                      <label
                        key={option}
                        className="flex cursor-pointer items-center gap-1.5 text-xs text-text-1"
                      >
                        <input
                          type="radio"
                          name={`merge-${merge.section}`}
                          value={option}
                          checked={choice === option}
                          onChange={() =>
                            setChoices((current) => ({ ...current, [merge.section]: option }))
                          }
                        />
                        {CHOICE_LABELS[option]}
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            })}
          </div>
        </div>

        <footer className="flex flex-col gap-2 border-t border-border px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-h-[1rem]">
            {error && (
              <p role="alert" className="text-xs font-medium text-red-600">
                {error}
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-md border border-border px-3 py-2 text-sm text-text-1 hover:bg-surface-hover"
            >
              Decide later
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || unresolved.length > 0}
              className="rounded-md bg-green px-3 py-2 text-sm font-semibold text-[#030D09] hover:bg-green-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save merged record'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
