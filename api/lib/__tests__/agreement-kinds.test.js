import { describe, it, expect } from 'vitest';
import { AGREEMENT_KINDS, kindInstruction } from '../agreement-kinds.js';

describe('agreement kinds', () => {
  it('has the four choices', () => {
    expect(Object.keys(AGREEMENT_KINDS)).toEqual(['works', 'scaffold', 'access', 'making_good']);
  });
  it('fixes the type and turns scaffolding clauses on for a scaffold licence', () => {
    const t = kindInstruction('scaffold');
    expect(t).toContain('Party Agreement for Scaffold Access');
    expect(t).toContain('include_scaffolding_clauses to true');
  });
  it('adds nothing for an unknown kind', () => {
    expect(kindInstruction('nope')).toBe('');
  });
});
