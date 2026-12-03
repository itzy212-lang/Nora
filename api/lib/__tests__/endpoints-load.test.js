import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

// A syntax error in any endpoint (for example a name declared twice) makes Vercel answer every call with the
// plain text "A server error has occurred". This catches that before it is deployed.
describe('every API endpoint file parses', () => {
  const dir = join(process.cwd(), 'api');
  const files = readdirSync(dir).filter(f => f.endsWith('.js'));
  it('has no syntax errors', () => {
    const bad = [];
    for (const f of files) {
      try { execFileSync(process.execPath, ['--check', join(dir, f)], { stdio: 'pipe' }); }
      catch (e) { bad.push(f + ': ' + String(e.stderr || e.message).split('\n').find(l => /Error/.test(l))); }
    }
    expect(bad).toEqual([]);
  });
});
