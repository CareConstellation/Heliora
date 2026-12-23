import {
  analyzeThreeWayMerge,
  buildMergedSections,
  combineSectionValues,
  effectiveChoice,
  sectionsEqual,
  toRecordSections,
  unresolvedSections,
  type RecordSections,
} from '@/lib/threeWayMerge';

const base: RecordSections = {
  diagnosis: 'Hypertension',
  prescription: 'Lisinopril 10mg',
  notes: 'BP 150/95.',
};

function stateOf(analysis: ReturnType<typeof analyzeThreeWayMerge>, section: keyof RecordSections) {
  return analysis.find((merge) => merge.section === section)!;
}

describe('threeWayMerge (#353)', () => {
  it('normalises missing sections to empty strings', () => {
    expect(toRecordSections({ diagnosis: 'Asthma' })).toEqual({
      diagnosis: 'Asthma',
      prescription: '',
      notes: '',
    });
  });

  it('classifies one-sided, identical, unchanged and conflicting sections', () => {
    const offline = {
      ...base,
      prescription: 'Lisinopril 20mg',
      notes: 'BP 150/95. Rechecked: 148/92.',
    };
    const server = { ...base, notes: 'BP 150/95. Labs ordered.', diagnosis: 'Hypertension' };
    const analysis = analyzeThreeWayMerge(base, offline, server);

    expect(stateOf(analysis, 'diagnosis')).toMatchObject({
      state: 'unchanged',
      suggested: 'server',
    });
    expect(stateOf(analysis, 'prescription')).toMatchObject({
      state: 'offline_only',
      suggested: 'offline',
    });
    expect(stateOf(analysis, 'notes')).toMatchObject({ state: 'conflict', suggested: null });
  });

  it('takes server-only changes and recognises the same change on both sides', () => {
    const offline = { ...base, diagnosis: 'Stage 2 hypertension' };
    const server = { ...base, diagnosis: 'Stage 2 hypertension', prescription: 'Amlodipine 5mg' };
    const analysis = analyzeThreeWayMerge(base, offline, server);

    expect(stateOf(analysis, 'diagnosis').state).toBe('identical');
    expect(stateOf(analysis, 'prescription')).toMatchObject({
      state: 'server_only',
      suggested: 'server',
    });
    expect(buildMergedSections(analysis, {})).toEqual({
      ...base,
      diagnosis: 'Stage 2 hypertension',
      prescription: 'Amlodipine 5mg',
    });
  });

  it('ignores whitespace-only differences', () => {
    const analysis = analyzeThreeWayMerge(base, { ...base, notes: 'BP 150/95.\n' }, base);
    expect(stateOf(analysis, 'notes').state).toBe('unchanged');
  });

  it('treats every differing section as a conflict when there is no common ancestor', () => {
    const offline = toRecordSections({ diagnosis: 'Migraine', notes: 'Aura reported.' });
    const server = toRecordSections({ diagnosis: 'Tension headache', notes: 'Aura reported.' });
    const analysis = analyzeThreeWayMerge(null, offline, server);

    expect(stateOf(analysis, 'diagnosis').state).toBe('conflict');
    expect(stateOf(analysis, 'notes').state).toBe('unchanged');
    expect(stateOf(analysis, 'prescription').state).toBe('unchanged');
  });

  it('refuses to build a merge until every conflict has a choice', () => {
    const analysis = analyzeThreeWayMerge(
      base,
      { ...base, diagnosis: 'A', notes: 'offline' },
      { ...base, diagnosis: 'B', notes: 'server' },
    );
    expect(unresolvedSections(analysis, {})).toEqual(['diagnosis', 'notes']);
    expect(() => buildMergedSections(analysis, {})).toThrow(/Choose a version for Diagnosis/);
    expect(unresolvedSections(analysis, { diagnosis: 'server' })).toEqual(['notes']);

    expect(buildMergedSections(analysis, { diagnosis: 'server', notes: 'offline' })).toEqual({
      ...base,
      diagnosis: 'B',
      notes: 'offline',
    });
  });

  it('lets the clinician override an automatic choice', () => {
    const analysis = analyzeThreeWayMerge(base, { ...base, prescription: 'Lisinopril 20mg' }, base);
    expect(buildMergedSections(analysis, { prescription: 'server' }).prescription).toBe(
      'Lisinopril 10mg',
    );
  });

  it('combines notes without duplicating content', () => {
    expect(combineSectionValues('notes', 'Offline line.', 'Server line.')).toBe(
      'Server line.\n\nOffline line.',
    );
    expect(combineSectionValues('notes', 'Server line. Extra.', 'Server line.')).toBe(
      'Server line. Extra.',
    );
    expect(combineSectionValues('notes', '', 'Server line.')).toBe('Server line.');
  });

  it('combines prescriptions as a de-duplicated medication list', () => {
    expect(
      combineSectionValues(
        'prescription',
        'Metformin 500mg; lisinopril 10mg',
        'Lisinopril 10mg, Atorvastatin 20mg',
      ),
    ).toBe('Lisinopril 10mg; Atorvastatin 20mg; Metformin 500mg');
  });

  it('never combines diagnoses, falling back to the suggestion', () => {
    const [diagnosis] = analyzeThreeWayMerge(base, { ...base, diagnosis: 'A' }, base);
    expect(effectiveChoice(diagnosis!, { diagnosis: 'both' })).toBe('offline');
  });

  it('compares section sets ignoring surrounding whitespace', () => {
    expect(sectionsEqual(base, { ...base, notes: ' BP 150/95. ' })).toBe(true);
    expect(sectionsEqual(base, { ...base, notes: 'changed' })).toBe(false);
  });
});
