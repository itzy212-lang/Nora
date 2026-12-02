import { describe, it, expect } from 'vitest';
import { resolveAutoResponse, loadAutoResponsePermissions } from '../auto-response-permission.js';

describe('automatic response permission', () => {
  it('is off for a new subscriber (no grant, no switches)', () => {
    expect(resolveAutoResponse(null, null)).toEqual({ authorised: false, draft: false, send: false });
    expect(resolveAutoResponse({ auto_response_authorised: false }, { nora_auto_draft: true, nora_auto_send: true })).toEqual({ authorised: false, draft: false, send: false });
  });
  it('needs the administrator grant AND the subscriber switch', () => {
    expect(resolveAutoResponse({ auto_response_authorised: true }, { nora_auto_draft: false, nora_auto_send: true }).draft).toBe(false);
    expect(resolveAutoResponse({ auto_response_authorised: true }, { nora_auto_draft: true, nora_auto_send: false })).toEqual({ authorised: true, draft: true, send: false });
    expect(resolveAutoResponse({ auto_response_authorised: true }, { nora_auto_draft: true, nora_auto_send: true })).toEqual({ authorised: true, draft: true, send: true });
  });
  it('lets the subscriber switch off at any time, even when authorised', () => {
    expect(resolveAutoResponse({ auto_response_authorised: true }, { nora_auto_draft: false, nora_auto_send: false })).toEqual({ authorised: true, draft: false, send: false });
  });
  it('only accepts a real true, not a truthy string', () => {
    expect(resolveAutoResponse({ auto_response_authorised: 'true' }, { nora_auto_draft: 'true' }).authorised).toBe(false);
  });
});

const db = (plans, settings, fail) => ({
  from: (t) => ({ select: async () => (fail ? { data: null, error: new Error('boom') } : { data: t === 'user_plans' ? plans : settings, error: null }) }),
});

describe('loadAutoResponsePermissions', () => {
  it('maps users independently so one subscriber never inherits another', async () => {
    const p = await loadAutoResponsePermissions(db(
      [{ user_id: 'a', auto_response_authorised: true }, { user_id: 'b', auto_response_authorised: false }, { user_id: 'c', auto_response_authorised: true }],
      [{ user_id: 'a', nora_auto_draft: true, nora_auto_send: true }, { user_id: 'b', nora_auto_draft: true, nora_auto_send: true }],
    ));
    expect(p.canSend('a')).toBe(true);
    expect(p.canDraft('b')).toBe(false);
    expect(p.canDraft('c')).toBe(false); // authorised but has no switches on
    expect(p.canDraft('unknown')).toBe(false);
    expect(p.canDraft(null)).toBe(false);
  });
  it('fails closed when the tables cannot be read', async () => {
    const p = await loadAutoResponsePermissions(db([], [], true));
    expect(p.canDraft('a')).toBe(false);
  });
});
