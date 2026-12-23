// The kinds of party agreement the user can choose before dictating. The document titles are the ones the generator already used,
// so nothing downstream changes; choosing a kind just stops Nora guessing it from the dictation.
export const AGREEMENT_KINDS = {
  works: { label: 'Dispute / works agreement', fileLabel: 'Party Agreement', agreementType: 'Party Agreement for Building Works', headerSubtitle: 'FOR BUILDING WORKS', scaffolding: false },
  scaffold: { label: 'Scaffold licence', fileLabel: 'Scaffold Licence', agreementType: 'Party Agreement for Scaffold Access', headerSubtitle: 'FOR SCAFFOLD ACCESS', scaffolding: true },
  access: { label: 'Access agreement', fileLabel: 'Access Agreement', agreementType: 'Party Agreement for Access', headerSubtitle: 'FOR ACCESS', scaffolding: false },
  making_good: { label: 'Making good', fileLabel: 'Making Good Agreement', agreementType: 'Party Agreement for Making Good', headerSubtitle: 'FOR MAKING GOOD', scaffolding: false },
};

export function kindInstruction(kind) {
  const k = AGREEMENT_KINDS[kind];
  if (!k) return '';
  return `\nThe user has already chosen the agreement type, so do not guess it. Use agreement_type exactly "${k.agreementType}" and header_subtitle exactly "${k.headerSubtitle}".${k.scaffolding ? ' Set include_scaffolding_clauses to true.' : ''}\n`;
}
