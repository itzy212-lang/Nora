import { describe, it, expect } from 'vitest';
import { sortedAos, licenceMetaFromProject, houseNumber } from '../licenceDefaults';

describe('licence defaults from a project', () => {
  const project = {
    bo_1_name: 'Jane Doe', bo_2_name: 'John Doe', bo_premise_address: '12 High Street, London',
    aos: [
      { id: 'c', name: 'Cee', premise: '20 High Street' },
      { id: 'a', name: 'Aye', name2: 'Also Aye', premise: '2 High Street', service_address: 'PO Box 1' },
      { id: 'b', name: 'Bee', address: '11 High Street', reg_addr: 'Elsewhere' },
    ],
  };
  it('orders neighbours by house number, not alphabetically', () => {
    expect(sortedAos(project).map(a => a.id)).toEqual(['a', 'b', 'c']);
    expect(houseNumber('Flat 3, 44 Road')).toBe(3);
  });
  it('takes names and addresses from the project and the chosen neighbour', () => {
    const m = licenceMetaFromProject(project, sortedAos(project)[0]);
    expect(m.bo_names).toEqual(['Jane Doe', 'John Doe']);
    expect(m.site_address).toBe('12 High Street, London');
    expect(m.bo_address).toBe('12 High Street, London');
    expect(m.ao_names).toEqual(['Aye', 'Also Aye']);
    expect(m.ao_address).toBe('PO Box 1');
    expect(m.neighbouring_address).toBe('2 High Street');
  });
  it('a company building owner is one name, and no neighbour leaves the neighbour blank', () => {
    const m = licenceMetaFromProject({ bo_company: 'Homes Ltd', bo_1_name: 'X', address: '1 A Rd' }, null);
    expect(m.bo_names).toEqual(['Homes Ltd']);
    expect(m.ao_names).toEqual([]);
  });
});
