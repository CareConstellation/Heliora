import { goalProgress, isGoalAchieved } from '@/components/patient/HealthGoalTracker';

describe('goalProgress', () => {
  it('returns 0 with no readings', () => {
    expect(goalProgress([], 120)).toBe(0);
  });

  it('returns 100 when the latest reading meets the target', () => {
    expect(goalProgress([150, 130, 118], 120)).toBe(100);
  });

  it('measures the share of the way from the first reading to the target', () => {
    // 160 -> 140 toward 120 is 20 of 40 units, so 50%.
    expect(goalProgress([160, 140], 120)).toBe(50);
  });

  it('returns 0 when the first reading is already at target but the latest is above it', () => {
    expect(goalProgress([110, 125], 120)).toBe(0);
  });
});

describe('isGoalAchieved', () => {
  it('uses the latest reading', () => {
    expect(isGoalAchieved([100, 130], 120)).toBe(false);
    expect(isGoalAchieved([130, 110], 120)).toBe(true);
    expect(isGoalAchieved([], 120)).toBe(false);
  });
});
