import { describe, it, expect } from 'vitest';
import { sortProjectsByAddress } from '../projectSort';

describe('sortProjectsByAddress', () => {
  it('orders by street number, not text or creation date', () => {
    const list = [
      { id: 'a', bo_premise_address: '45 Gorringe Park Avenue' },
      { id: 'b', bo_premise_address: '8 Village Close, Belsize Lane' },
      { id: 'c', bo_premise_address: '7 Village Close, Belsize Lane' },
      { id: 'd', bo_premise_address: '290 Long Lane' },
      { id: 'e', bo_premise_address: 'Flat 2, Oak House' },
      { id: 'f', bo_premise_address: '8 Templars Crescent' },
    ];
    expect(sortProjectsByAddress(list).map(p => p.id)).toEqual(['c', 'f', 'b', 'a', 'd', 'e']);
  });
  it('does not mutate and tolerates bad input', () => {
    const list = [{ id: 'x', bo: '2 B' }, { id: 'y', bo: '1 A' }];
    sortProjectsByAddress(list);
    expect(list[0].id).toBe('x');
    expect(sortProjectsByAddress(undefined)).toEqual([]);
  });
});
