import { sortByTriage, type EmergencyTransfer } from '@/components/hospital/AmbulanceCoordinator';

const base = (id: string, triage: EmergencyTransfer['triage'], etaMinutes: number): EmergencyTransfer => ({
  id,
  patientId: `p-${id}`,
  origin: 'Unit 7',
  triage,
  etaMinutes,
});

describe('sortByTriage', () => {
  it('orders Red before Yellow before Green', () => {
    const sorted = sortByTriage([base('g', 'GREEN', 5), base('r', 'RED', 20), base('y', 'YELLOW', 10)]);
    expect(sorted.map((t) => t.id)).toEqual(['r', 'y', 'g']);
  });

  it('breaks ties by shortest ETA', () => {
    const sorted = sortByTriage([base('a', 'RED', 12), base('b', 'RED', 4)]);
    expect(sorted.map((t) => t.id)).toEqual(['b', 'a']);
  });

  it('does not mutate the input array', () => {
    const input = [base('g', 'GREEN', 5), base('r', 'RED', 20)];
    sortByTriage(input);
    expect(input.map((t) => t.id)).toEqual(['g', 'r']);
  });
});
