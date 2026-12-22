import { describe, it, expect } from 'vitest';
import { proofFileName } from '../proof-file-name.js';

describe('proofFileName', () => {
  it('names the file after the record and keeps the extension', () => {
    expect(proofFileName('notice', '2026-12-01', '5 High St', 'IMG_1.PNG')).toBe('Proof of postage - notice 2026-12-01 - 5 High St.png');
  });
  it('strips characters storage does not allow', () => {
    expect(proofFileName('award', '2026-12-01', '1/2 High: St', 'x.pdf')).not.toMatch(/[\\/:*?"<>|]/);
  });
});
