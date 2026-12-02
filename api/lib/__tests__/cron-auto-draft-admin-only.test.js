// Automatic responses are per subscriber: the administrator's grant AND the subscriber's own switch, both off by
// default (2 Dec 2026). Source-level checks, in the same style as cron-auto-draft-eligibility.test.js, plus a real
// parse so a typo here cannot take the whole job down.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(resolve(here, '../../cron-auto-draft.js'), 'utf8');

describe('cron-auto-draft: per-subscriber permission', () => {
  it('still parses as a module', async () => {
    await expect(transform(source, { loader: 'js', format: 'esm' })).resolves.toBeTruthy();
  });
  it('skips an email whose owner lacks the permission, before any AI call for that email', () => {
    const gate = source.indexOf('autoResponse.canDraft(draftOwnerId)');
    const firstAi = source.indexOf('api.openai.com/v1/chat/completions', source.indexOf('for (const email of scopedEmails)'));
    expect(gate).toBeGreaterThan(0);
    expect(firstAi).toBeGreaterThan(gate);
    expect(source).toMatch(/if \(!autoResponse\.canDraft\(draftOwnerId\)\) \{ results\.skipped\+\+; continue; \}/);
  });
  it('sends only when the owner is permitted to send, never on a fixed user id', () => {
    expect(source).toContain('autoResponse.canSend(ownerUserId)');
    expect(source).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/);
  });
  it('refuses to write in a name it does not have', () => {
    expect(source).toContain('hasSurveyorName(identityFor(draftOwnerId))');
  });
  it('carries no fixed mailbox list and no one-off reply to a named contact', () => {
    expect(source).not.toMatch(/EXCLUDED_MAILBOXES|JITTEN/);
  });
});
