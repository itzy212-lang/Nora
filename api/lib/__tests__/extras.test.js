import { describe, it, expect } from 'vitest';
import { balanceFrom } from '../extras.js';

describe('balanceFrom', () => {
  it('is credit added minus what real letters cost (price + VAT)', () => {
    const r = balanceFrom([{ amount_pence: 2000 }], [{ price_net_pence: 344, vat_pence: 69, testmode: false }]);
    expect(r).toEqual({ added_pence: 2000, spent_pence: 413, balance_pence: 1587 });
  });
  it('ignores test letters', () => {
    expect(balanceFrom([{ amount_pence: 500 }], [{ price_net_pence: 344, vat_pence: 69, testmode: true }]).balance_pence).toBe(500);
  });
  it('can go negative, and credit can be taken away', () => {
    expect(balanceFrom([{ amount_pence: 100 }, { amount_pence: -100 }], [{ price_net_pence: 344, vat_pence: 69, testmode: false }]).balance_pence).toBe(-413);
  });
  it('is zero with nothing', () => { expect(balanceFrom().balance_pence).toBe(0); });
});
