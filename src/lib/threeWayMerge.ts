/**
 * Section-level three-way merge for clinical records edited offline (#353).
 *
 * A record is split into independently mergeable sections. Each section is
 * compared across three versions:
 *
 * - `base`    — the version the offline edit started from (common ancestor),
 *               or `null` when the offline item has no known ancestor (e.g. a
 *               record created offline that collided with one on the server).
 * - `offline` — the clinician's queued offline edit.
 * - `server`  — the version the backend returned with its 409 Conflict.
 *
 * Sections changed on only one side merge automatically; sections changed on
 * both sides to different values are conflicts that need a clinician's choice.
 * Nothing here touches storage or the network, so it is safe to unit test and
 * reuse from any conflict UI.
 */

export const MERGEABLE_RECORD_SECTIONS = ['diagnosis', 'prescription', 'notes'] as const;

export type MergeableRecordSection = (typeof MERGEABLE_RECORD_SECTIONS)[number];

/** Plain-text contents of every mergeable section; absent values are `''`. */
export type RecordSections = Record<MergeableRecordSection, string>;

/** Which version a section takes in the merged result. */
export type SectionChoice = 'offline' | 'server' | 'both';

export type SectionMergeState =
  /** Same on all sides. */
  | 'unchanged'
  /** Only the offline edit changed it; the offline value is taken. */
  | 'offline_only'
  /** Only the server changed it; the server value is taken. */
  | 'server_only'
  /** Both sides changed it to the same value. */
  | 'identical'
  /** Both sides changed it to different values; the clinician must choose. */
  | 'conflict';

export interface SectionMerge {
  section: MergeableRecordSection;
  base: string | null;
  offline: string;
  server: string;
  state: SectionMergeState;
  /** The automatic choice, or `null` for a conflict that needs a decision. */
  suggested: Exclude<SectionChoice, 'both'> | null;
}

export type SectionChoices = Partial<Record<MergeableRecordSection, SectionChoice>>;

export const SECTION_LABELS: Record<MergeableRecordSection, string> = {
  diagnosis: 'Diagnosis',
  prescription: 'Prescription',
  notes: 'Notes & Clinical Observations',
};

/**
 * Sections whose values can be meaningfully combined. A diagnosis is a single
 * clinical conclusion, so it is never concatenated; the clinician picks one.
 */
export const COMBINABLE_SECTIONS: ReadonlySet<MergeableRecordSection> = new Set([
  'prescription',
  'notes',
]);

/** Builds a complete {@link RecordSections} from any record-like object. */
export function toRecordSections(
  value: Partial<Record<MergeableRecordSection, string | null | undefined>>,
): RecordSections {
  return {
    diagnosis: value.diagnosis ?? '',
    prescription: value.prescription ?? '',
    notes: value.notes ?? '',
  };
}

/** Whitespace-only differences (trailing newlines, indentation) are not edits. */
function same(a: string, b: string): boolean {
  return a.trim() === b.trim();
}

/** Classifies every section of a three-way comparison. */
export function analyzeThreeWayMerge(
  base: RecordSections | null,
  offline: RecordSections,
  server: RecordSections,
): SectionMerge[] {
  return MERGEABLE_RECORD_SECTIONS.map((section) => {
    const baseValue = base ? base[section] : null;
    const offlineValue = offline[section];
    const serverValue = server[section];

    let state: SectionMergeState;
    let suggested: SectionMerge['suggested'];

    if (same(offlineValue, serverValue)) {
      const changed = baseValue !== null && !same(baseValue, offlineValue);
      state = changed ? 'identical' : 'unchanged';
      suggested = 'server';
    } else if (baseValue !== null && same(baseValue, offlineValue)) {
      state = 'server_only';
      suggested = 'server';
    } else if (baseValue !== null && same(baseValue, serverValue)) {
      state = 'offline_only';
      suggested = 'offline';
    } else {
      // Both sides diverged, or there is no ancestor to tell which side moved.
      state = 'conflict';
      suggested = null;
    }

    return {
      section,
      base: baseValue,
      offline: offlineValue,
      server: serverValue,
      state,
      suggested,
    };
  });
}

function splitPrescription(value: string): string[] {
  return value
    .split(/[,;\n]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Combines both versions of a section without duplicating content: the server
 * text comes first (it is what other clinicians already saw), followed by the
 * offline additions. Prescriptions are merged as a de-duplicated medication list.
 */
export function combineSectionValues(
  section: MergeableRecordSection,
  offline: string,
  server: string,
): string {
  const offlineTrimmed = offline.trim();
  const serverTrimmed = server.trim();
  if (!offlineTrimmed) return serverTrimmed;
  if (!serverTrimmed) return offlineTrimmed;

  if (section === 'prescription') {
    const seen = new Set<string>();
    const merged: string[] = [];
    for (const medication of [...splitPrescription(server), ...splitPrescription(offline)]) {
      const key = medication.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(medication);
    }
    return merged.join('; ');
  }

  if (serverTrimmed.includes(offlineTrimmed)) return serverTrimmed;
  if (offlineTrimmed.includes(serverTrimmed)) return offlineTrimmed;
  return `${serverTrimmed}\n\n${offlineTrimmed}`;
}

/** The choice in effect for a section: the clinician's pick, else the suggestion. */
export function effectiveChoice(
  merge: SectionMerge,
  choices: SectionChoices,
): SectionChoice | null {
  const chosen = choices[merge.section];
  if (chosen === 'both' && !COMBINABLE_SECTIONS.has(merge.section)) return merge.suggested;
  return chosen ?? merge.suggested;
}

/** Sections that are still conflicts without a choice. */
export function unresolvedSections(
  analysis: SectionMerge[],
  choices: SectionChoices,
): MergeableRecordSection[] {
  return analysis
    .filter((merge) => effectiveChoice(merge, choices) === null)
    .map((merge) => merge.section);
}

/** The merged value of one section under a given choice. */
export function resolveSectionValue(merge: SectionMerge, choice: SectionChoice): string {
  if (choice === 'offline') return merge.offline;
  if (choice === 'server') return merge.server;
  return combineSectionValues(merge.section, merge.offline, merge.server);
}

/**
 * Applies the choices to the analysis.
 * @throws {Error} If any conflict section has no choice.
 */
export function buildMergedSections(
  analysis: SectionMerge[],
  choices: SectionChoices,
): RecordSections {
  const result = toRecordSections({});
  for (const merge of analysis) {
    const choice = effectiveChoice(merge, choices);
    if (choice === null) {
      throw new Error(`Choose a version for ${SECTION_LABELS[merge.section]} before saving.`);
    }
    result[merge.section] = resolveSectionValue(merge, choice);
  }
  return result;
}

/** True when `a` and `b` hold the same content in every section. */
export function sectionsEqual(a: RecordSections, b: RecordSections): boolean {
  return MERGEABLE_RECORD_SECTIONS.every((section) => same(a[section], b[section]));
}
