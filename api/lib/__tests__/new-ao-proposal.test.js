import { describe, it, expect } from 'vitest';
import { splitNewAoProposal, buildSurfaceContract } from '../v2-prompt-assembly.js';

const block = (o) => `Found it.\n\n<<<NEW_AO>>>\n${JSON.stringify(o)}\n<<<END_NEW_AO>>>`;

describe('splitNewAoProposal', () => {
  it('takes the block out of the reply and parses it', () => {
    const r = splitNewAoProposal(block({ premise: '5 Test Rd', service_address: '', owners: [{ name: 'Richard Fitzgerald', email: 'r@x.com', phone: '' }] }));
    expect(r.reply).toBe('Found it.');
    expect(r.proposal.premise).toBe('5 Test Rd');
    expect(r.proposal.owners[0]).toEqual({ name: 'Richard Fitzgerald', email: 'r@x.com', phone: '' });
  });
  it('keeps at most two owners and drops nameless ones', () => {
    const r = splitNewAoProposal(block({ premise: 'A', owners: [{ name: 'A' }, { name: '' }, { name: 'B' }, { name: 'C' }] }));
    expect(r.proposal.owners.map(o => o.name)).toEqual(['A', 'B']);
  });
  it('returns no proposal without a block or with bad JSON', () => {
    expect(splitNewAoProposal('Just chat.').proposal).toBeNull();
    expect(splitNewAoProposal('x <<<NEW_AO>>> not json <<<END_NEW_AO>>>').proposal).toBeNull();
  });
});

describe('add adjoining owner contract', () => {
  it('is in Project Chat discuss mode only', () => {
    expect(buildSurfaceContract('project_chat', 'discuss')).toContain('NEW ADJOINING OWNER');
    expect(buildSurfaceContract('project_chat', 'draft')).not.toContain('NEW ADJOINING OWNER');
    expect(buildSurfaceContract('main_chat', 'discuss')).not.toContain('NEW ADJOINING OWNER');
  });
  it('tells the model the card has the button and typing confirm does nothing', () => {
    expect(buildSurfaceContract('project_chat', 'discuss')).toMatch(/Add adjoining owner/);
  });
});
