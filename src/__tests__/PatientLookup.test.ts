import { pushRecent, RECENT_LOOKUP_LIMIT, type LookupEntry } from '@/components/doctor/PatientLookup';

const entry = (n: number): LookupEntry => ({ query: `user${n}*heliora.io`, publicKey: `G${n}` });

describe('pushRecent', () => {
  it('puts the newest entry first', () => {
    const list = pushRecent([entry(1)], entry(2));
    expect(list.map((e) => e.query)).toEqual(['user2*heliora.io', 'user1*heliora.io']);
  });

  it('moves a repeated query to the front without duplicating it', () => {
    const list = pushRecent([entry(1), entry(2)], entry(1));
    expect(list.map((e) => e.query)).toEqual(['user1*heliora.io', 'user2*heliora.io']);
  });

  it('caps the list at the recent limit', () => {
    let list: LookupEntry[] = [];
    for (let i = 0; i < RECENT_LOOKUP_LIMIT + 3; i++) list = pushRecent(list, entry(i));
    expect(list).toHaveLength(RECENT_LOOKUP_LIMIT);
    expect(list[0].query).toBe(`user${RECENT_LOOKUP_LIMIT + 2}*heliora.io`);
  });
});
