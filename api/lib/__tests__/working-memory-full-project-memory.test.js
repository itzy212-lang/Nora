import { describe, it, expect } from 'vitest';
import { assembleWorkingMemory, CATEGORY_BUDGETS } from '../v2-working-memory.js';

// 45 Gorringe Park Avenue today: 1,336 stored items, about 126,000 characters.
const items = Array.from({ length: 1336 }, (_, i) => ({ id: `m${i}`, content: `fact ${i} `.padEnd(94, 'x'), date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`, evidential_status: 'project_memory' }));

describe('project memory limits', () => {
  it('ordinary requests still stop at the 10,000-character memory budget', () => {
    const r = assembleWorkingMemory({ projectMemory: items });
    expect(r.categoryChars.projectMemory).toBeLessThanOrEqual(10000);
    expect(r.included.filter((x) => x.category === 'projectMemory').length).toBeLessThan(items.length);
  });
  it('project chat limits hold every stored item, newest first, with nothing dropped', () => {
    const r = assembleWorkingMemory({ projectMemory: items }, {
      categoryBudgets: { ...CATEGORY_BUDGETS, projectMemory: 220000 },
      maxTotalChars: 300000,
    });
    const mem = r.included.filter((x) => x.category === 'projectMemory');
    expect(mem).toHaveLength(items.length);
    expect(mem[0].source_id).toBe('m0');
    expect(r.excluded.filter((x) => x.category === 'projectMemory')).toHaveLength(0);
  });
  it('the other categories keep their own budgets alongside the full memory', () => {
    const facts = [{ id: 'f', content: 'F'.repeat(20000) }];
    const r = assembleWorkingMemory({ projectMemory: items, projectFacts: facts }, {
      categoryBudgets: { ...CATEGORY_BUDGETS, projectMemory: 220000 },
      maxTotalChars: 300000,
    });
    expect(r.included.filter((x) => x.category === 'projectFacts')).toHaveLength(0); // over its own 14,000 budget, as before
    expect(r.included.filter((x) => x.category === 'projectMemory')).toHaveLength(items.length);
  });
});
