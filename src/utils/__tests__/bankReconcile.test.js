import { describe, it, expect } from 'vitest';
import { parseStatementRows, matchPayments } from '../bankReconcile';

const rows = [
  ['Date', 'Amount in GBP', 'Balance', 'Reference', 'Description'],
  ['27/11/2026', '-30.00', '', 'itik : Itzik Darel', 'Itzik Darel'],
  ['25/11/2026', '200.00', '', '1687 : Bahri V', 'Bahri V'],
  ['24/11/2026', '450.00', '', 'INV-1686 : Martin SJ', 'Martin SJ'],
  ['24/11/2026', '600.00', '', '1596 : Wael Dayoub', 'Wael Dayoub'],
  ['20/11/2026', '107.00', '', 'Party wall : Thompson', 'Thompson'],
];
const inv = (id, n, name, total) => ({ id, invoice_number: n, bill_to_name: name, total, status: 'unpaid' });

describe('bank reconcile', () => {
  it('reads only money in, with dates', () => {
    const c = parseStatementRows(rows);
    expect(c).toHaveLength(4);
    expect(c[0]).toMatchObject({ date: '2026-11-25', pence: 20000 });
  });

  it('matches by number+amount, flags a part payment, matches by name+amount', () => {
    const { matches, unmatched } = matchPayments(parseStatementRows(rows), [
      inv('a', 1686, 'Sarah Martin', 450), inv('b', 1687, 'Varun Bahri', 500), inv('c', 1596, 'Wael Dayoub', 600), inv('d', 1500, 'J Thompson', 107),
    ]);
    const by = n => matches.find(m => m.invoice.invoice_number === n);
    expect(by(1686).confidence).toBe('exact');
    expect(by(1596).confidence).toBe('exact');
    expect(by(1500).confidence).toBe('exact');
    expect(by(1687).confidence).toBe('check');
    expect(by(1687).diff_pence).toBe(-30000);
    expect(unmatched).toHaveLength(0);
  });

  it('ignores paid invoices and will not guess on amount alone when it is ambiguous', () => {
    const credits = parseStatementRows([rows[0], ['01/11/2026', '100.00', '', 'x', 'y'], ['02/11/2026', '100.00', '', 'z', 'w']]);
    const { matches } = matchPayments(credits, [{ ...inv('a', 1, 'A', 100), status: 'paid' }, inv('b', 2, 'B', 100), inv('c', 3, 'C', 100)]);
    expect(matches.length).toBe(0);
  });
});

describe('combined payments', () => {
  it('one payment covering two invoices from the same person', () => {
    const credits = parseStatementRows([rows[0], ['29/09/2026', '750.00', '', 'Emma Nabavian 1665 : Nabavian Ehi&me', 'Nabavian Ehi&me']]);
    const { matches } = matchPayments(credits, [inv('x', 1664, 'Emma Helena Ignatius Nabavian', 500), inv('y', 1665, 'Emma Helena Ignatius Nabavian', 250), inv('z', 1661, 'Emma Helena Ignatius Nabavian', 214)]);
    expect(matches.map(m => m.invoice.invoice_number).sort()).toEqual([1664, 1665]);
    expect(matches.every(m => m.confidence === 'exact' && m.diff_pence === 0)).toBe(true);
  });
});
