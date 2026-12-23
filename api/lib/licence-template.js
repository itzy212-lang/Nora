// Scaffold licence and Access agreement: the clause template, the data it takes and the plain layout.
//
// Pure module (no server imports) so the browser can render the preview straight from the details form and the server
// can render after an AI extraction or refinement. The clause wording follows the surveyor's own Access Licence (pages 1-8),
// with every name, address, date and figure taken from the data instead of typed in, and cross-references worked out after
// the clauses are numbered so switching a clause off never leaves a wrong "clause 3.2.2".
//
// The two parties are called the Building Owner and the Adjoining Owner by default (bo_label / ao_label). Those labels can
// be changed to anything ("Party A", "Developer"); every clause and the definitions follow, because they are filled in from
// the two labels and never typed into a clause.

export const LICENCE_KINDS = ['scaffold', 'access'];
export const isLicenceKind = (k) => LICENCE_KINDS.includes(k);

export const LICENCE_TITLES = {
  scaffold: { title: 'SCAFFOLD LICENCE', fileLabel: 'Scaffold Licence' },
  access: { title: 'ACCESS LICENCE', fileLabel: 'Access Licence' },
};

// Optional clauses. `on` is whether it is in by default. Site-specific ones are off until asked for, so a licence never
// carries a clause about a side passage or roof works that the job does not have.
export const CLAUSE_OPTIONS = [
  { key: 'insurance_reimbursement', label: 'Reimburse the extra insurance cost', kinds: ['scaffold', 'access'], on: true },
  { key: 'monarflex', label: 'Monarflex (or similar) screening on the scaffold', kinds: ['scaffold'], on: true },
  { key: 'repairs_only', label: 'Scaffold for repairs and maintenance only, not new construction', kinds: ['scaffold'], on: false },
  { key: 'access_from_bo_side', label: 'Access to the scaffold from the Building Owner’s side only', kinds: ['scaffold'], on: true },
  { key: 'no_storage', label: 'No materials stored in the area', kinds: ['scaffold', 'access'], on: true },
  { key: 'side_passage', label: 'Keep the side passage clear', kinds: ['scaffold', 'access'], on: false },
  { key: 'dust_debris', label: 'Clear dust and debris, keep drains clear', kinds: ['scaffold', 'access'], on: true },
  { key: 'planters', label: 'Replace damaged planters, trees and plants like for like', kinds: ['scaffold', 'access'], on: false },
  { key: 'site_contacts', label: 'Give foreman and site manager contact details', kinds: ['scaffold', 'access'], on: true },
  { key: 'working_hours', label: 'Working hours and no Bank Holiday working', kinds: ['scaffold', 'access'], on: true },
  { key: 'roof_notice', label: 'Notice before roof works', kinds: ['scaffold', 'access'], on: false },
  { key: 'surveyor_fee', label: 'Pay the Adjoining Owner’s surveyor’s fee', kinds: ['scaffold', 'access'], on: true },
];

export function clauseOptionsFor(kind) {
  return CLAUSE_OPTIONS.filter(o => o.kinds.includes(kind));
}

// ── Dates ──────────────────────────────────────────────────────────────────

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(v) {
  const m = ISO.exec(String(v || ''));
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

export function formatDateLong(iso) {
  if (!isIsoDate(iso)) return '';
  const m = ISO.exec(iso);
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

export function addDays(iso, days) {
  if (!isIsoDate(iso)) return '';
  const m = ISO.exec(iso);
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + days * 86400000);
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`;
}

// The last day of the licence. Typed end date wins; otherwise it is the start date plus the number of weeks, less a day
// (12 weeks from 17 July ends at the end of 8 October).
export function computedEndDate(d = {}) {
  if (isIsoDate(d.end_date)) return d.end_date;
  if (!isIsoDate(d.start_date) || !(Number(d.period_weeks) > 0)) return '';
  return addDays(d.start_date, Number(d.period_weeks) * 7 - 1);
}

// ── Data ───────────────────────────────────────────────────────────────────

// The annexed documents a licence normally carries. Plan A and Plan B are the plans the definitions refer to.
export function defaultAnnexes(kind, hoarding = true) {
  if (kind === 'access') {
    return [
      'Document A - title plan of the Site',
      'Document B - title plan of the Neighbouring Premises',
      'Plan A - plan of the Permitted Access Area',
      'Schedule of Condition of the Neighbouring Premises',
    ];
  }
  return [
    'Document A - title plan of the Site',
    'Document B - title plan of the Neighbouring Premises',
    'Plan A - scaffold plan',
    ...(hoarding ? ['Plan B - hoarding plan'] : []),
    'Schedule of Condition of the Neighbouring Premises',
    `Method statement and risk assessment for erecting and dismantling the scaffold${hoarding ? ' and hoarding' : ''}`,
  ];
}

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const cleanList = (v) => {
  const arr = Array.isArray(v) ? v : String(v ?? '').split(/\r?\n/);
  return arr.map(clean).filter(Boolean);
};

// "300" -> "£300"; anything already written with a symbol or words is left alone.
export function money(v) {
  const s = clean(v);
  return /^[\d,]+(\.\d+)?$/.test(s) ? `£${s}` : s;
}

export function defaultLicenceData(kind = 'scaffold', meta = {}) {
  const k = isLicenceKind(kind) ? kind : 'scaffold';
  return {
    licence_kind: k,
    bo_label: 'Building Owner',
    ao_label: 'Adjoining Owner',
    bo_names: cleanList(meta.bo_names),
    bo_address: clean(meta.bo_address),
    ao_names: cleanList(meta.ao_names),
    ao_address: clean(meta.ao_address),
    site_address: clean(meta.site_address),
    site_title: '',
    neighbouring_address: clean(meta.neighbouring_address),
    neighbouring_title: '',
    works_description: '',
    hoarding: k === 'scaffold',
    licence_date: '',
    start_date: '',
    period_weeks: 12,
    end_date: '',
    extension_rate: '£250',
    insurance_cover: '£5,000,000',
    surveyor_fee: '£1,200.00',
    working_hours: '9.00am and 5.00pm on Monday to Friday',
    roof_notice: '48 hours',
    prepared_by: '',
    clauses: {},
    extra_clauses: [],
    annexes: defaultAnnexes(k, k === 'scaffold'),
  };
}

const TEXT_KEYS = [
  'bo_label', 'ao_label', 'bo_address', 'ao_address', 'site_address', 'site_title', 'neighbouring_address', 'neighbouring_title',
  'works_description', 'working_hours', 'roof_notice', 'prepared_by',
];
const MONEY_KEYS = ['extension_rate', 'insurance_cover', 'surveyor_fee'];
const DATE_KEYS = ['licence_date', 'start_date', 'end_date'];

// Fill any missing or badly typed field from the defaults. Used on whatever the form, the AI or a saved document hands back.
export function normaliseLicenceData(input = {}, kind) {
  const k = isLicenceKind(kind) ? kind : isLicenceKind(input.licence_kind) ? input.licence_kind : 'scaffold';
  const out = defaultLicenceData(k);
  const src = input && typeof input === 'object' ? input : {};
  for (const key of TEXT_KEYS) if (src[key] != null && clean(src[key]) !== '') out[key] = clean(src[key]);
  for (const key of MONEY_KEYS) if (src[key] != null && clean(src[key]) !== '') out[key] = money(src[key]);
  for (const key of DATE_KEYS) out[key] = isIsoDate(src[key]) ? src[key] : '';
  // Names are kept as given (blank allowed), since a blank means "fill in later".
  for (const key of ['bo_names', 'ao_names']) out[key] = cleanList(src[key]);
  const weeks = Math.round(Number(src.period_weeks));
  if (weeks >= 1 && weeks <= 520) out.period_weeks = weeks;
  if (typeof src.hoarding === 'boolean') out.hoarding = src.hoarding;
  if (k === 'access') out.hoarding = false;
  if (src.clauses && typeof src.clauses === 'object') {
    for (const o of clauseOptionsFor(k)) if (typeof src.clauses[o.key] === 'boolean') out.clauses[o.key] = src.clauses[o.key];
  }
  out.extra_clauses = cleanList(src.extra_clauses);
  if (Array.isArray(src.annexes) || typeof src.annexes === 'string') out.annexes = cleanList(src.annexes);
  else out.annexes = defaultAnnexes(k, out.hoarding);
  return out;
}

// Switch hoarding on or off. If the annexed-documents list is still the standard one, it follows; if it has been edited, it is left alone.
export function withHoarding(d, hoarding) {
  const same = (a, b) => JSON.stringify(cleanList(a)) === JSON.stringify(cleanList(b));
  const wasDefault = same(d.annexes, defaultAnnexes(d.licence_kind, d.hoarding !== false));
  return { ...d, hoarding, annexes: wasDefault ? defaultAnnexes(d.licence_kind, hoarding) : d.annexes };
}

// Apply a patch (what Nora understood from dictation) on top of what is already in the form. Only what the patch states
// changes; extra clauses are added to, not replaced.
export function applyLicencePatch(base = {}, patch = {}, kind) {
  const cur = normaliseLicenceData(base, kind);
  const p = patch && typeof patch === 'object' ? patch : {};
  const next = { ...cur, clauses: { ...cur.clauses } };
  for (const key of TEXT_KEYS) if (clean(p[key])) next[key] = clean(p[key]);
  for (const key of MONEY_KEYS) if (clean(p[key])) next[key] = money(p[key]);
  for (const key of DATE_KEYS) if (isIsoDate(p[key])) next[key] = p[key];
  for (const key of ['bo_names', 'ao_names']) { const l = cleanList(p[key]); if (l.length) next[key] = l; }
  const weeks = Math.round(Number(p.period_weeks));
  if (weeks >= 1 && weeks <= 520) next.period_weeks = weeks;
  if (typeof p.hoarding === 'boolean' && cur.licence_kind === 'scaffold') Object.assign(next, withHoarding(next, p.hoarding));
  if (p.clauses && typeof p.clauses === 'object') {
    for (const o of clauseOptionsFor(cur.licence_kind)) if (typeof p.clauses[o.key] === 'boolean') next.clauses[o.key] = p.clauses[o.key];
  }
  const extras = cleanList(p.extra_clauses);
  const removals = cleanList(p.remove_extra_clauses).map(x => x.toLowerCase());
  next.extra_clauses = [...cur.extra_clauses, ...extras.filter(x => !cur.extra_clauses.includes(x))]
    .filter(x => !removals.some(r => x.toLowerCase().includes(r)));
  const annexes = cleanList(p.annexes);
  if (annexes.length) next.annexes = annexes;
  return normaliseLicenceData(next, cur.licence_kind);
}

export function clauseIsOn(d, key) {
  const opt = CLAUSE_OPTIONS.find(o => o.key === key);
  if (!opt || !opt.kinds.includes(d.licence_kind)) return false;
  return typeof d.clauses?.[key] === 'boolean' ? d.clauses[key] : opt.on;
}

// ── Clauses ────────────────────────────────────────────────────────────────

const joinNames = (list) => {
  const l = (list || []).filter(Boolean);
  if (l.length <= 1) return l[0] || '';
  return `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`;
};
const ph = (v, label) => clean(v) || `[${label}]`;

// Sections -> items -> sub-items. `text` may contain {{ref:key}}, replaced with the clause number once numbered.
export function buildSections(d) {
  const kind = d.licence_kind;
  const scaffold = kind === 'scaffold';
  const BO = d.bo_label;
  const AO = d.ao_label;
  const on = (key) => clauseIsOn(d, key);
  const boNames = ph(joinNames(d.bo_names), `${BO} name`);
  const aoNames = ph(joinNames(d.ao_names), `${AO} name`);
  const works = clean(d.works_description);
  const worksText = works || 'the building works at the Site';
  const siteTitle = clean(d.site_title);
  const neighTitle = clean(d.neighbouring_title);
  const equip = d.hoarding ? 'scaffolding and hoarding' : 'scaffolding';

  const defs = [];
  defs.push({ key: 'def_bo', text: `“${BO}” means ${boNames} of ${ph(d.bo_address, `${BO} address`)}, the party carrying out the Works, and includes its successors in title.` });
  defs.push({ key: 'def_ao', text: `“${AO}” means ${aoNames} of ${ph(d.ao_address, `${AO} address`)}, the owner of the Neighbouring Premises, and includes its successors in title.` });
  defs.push({ key: 'def_site', text: `“Site” means ${ph(d.site_address, 'Site address')}${siteTitle ? `, registered at HM Land Registry under title number ${siteTitle}` : ''}, shown on the title plan annexed as Document A, being land vested in the ${BO}.` });
  defs.push({ key: 'def_neigh', text: `“Neighbouring Premises” means ${ph(d.neighbouring_address, 'Neighbouring Premises address')}${neighTitle ? `, registered at HM Land Registry under title number ${neighTitle}` : ''}, shown on the title plan annexed as Document B, being land vested in the ${AO}.` });
  defs.push({ key: 'def_works', text: `“Works” means ${worksText}.` });
  if (scaffold) {
    defs.push({ key: 'def_airspace', text: '“Permitted Airspace” means the airspace over the Neighbouring Premises shown on Plan A, over which scaffolding may oversail.' });
    if (d.hoarding) defs.push({ key: 'def_area', text: '“Permitted Access Area” means the part of the Neighbouring Premises shown on Plan B, on which hoarding may be placed.' });
    defs.push({ key: 'def_equip', text: `“Access Equipment” means the ${equip} permitted by this licence.` });
    defs.push({ key: 'def_ams', text: '“Access Method Statement” means the method statement and risk assessment for the erection, use, maintenance, dismantling and operation of the Access Equipment, listed in the annexed document list.' });
    defs.push({ key: 'def_lw', text: `“Licence Works” means the oversailing of scaffolding over the Permitted Airspace${d.hoarding ? ' and the placing of hoarding on the Permitted Access Area' : ''}, as permitted by this licence.` });
  } else {
    defs.push({ key: 'def_area', text: '“Permitted Access Area” means the part of the Neighbouring Premises shown on Plan A, over which access is granted.' });
    defs.push({ key: 'def_lw', text: `“Licence Works” means access over the Permitted Access Area for the purpose of ${worksText}, as permitted by this licence.` });
  }
  defs.push({ key: 'def_planning', text: '“Planning Acts” means the Town and Country Planning Act 1990 and any future legislation of a similar nature.' });
  defs.push({ key: 'def_period', text: '“Licence Period” means the period stated in clause {{ref:duration}}.' });

  const interp = [
    { key: 'int_gender', text: 'words importing one gender include every gender;' },
    { key: 'int_number', text: 'words importing the singular include the plural and vice versa;' },
    { key: 'int_persons', text: 'words importing persons include firms, companies and corporations and vice versa; and' },
    { key: 'int_acts', text: 'any reference to an Act of Parliament includes any modification or re-enactment of it for the time being in force and all instruments, orders, plans, regulations, permissions and directions made, issued or given under it or deriving validity from it.' },
  ];

  const grant = scaffold
    ? `In consideration of a peppercorn, the ${AO} grants the ${BO}, its servants, agents, contractors and sub-contractors licence and permission to oversail scaffolding over the Permitted Airspace${d.hoarding ? ' and place hoarding on the Permitted Access Area' : ''} of the Neighbouring Premises for the Licence Period, subject to the conditions and restrictions in this licence.`
    : `In consideration of a peppercorn, the ${AO} grants the ${BO}, its servants, agents, contractors and sub-contractors licence and permission to enter and pass over the Permitted Access Area of the Neighbouring Premises for the purpose of ${worksText}, for the Licence Period and subject to the conditions and restrictions in this licence.`;

  const obligations = [];
  const add = (key, text, sub) => obligations.push(sub ? { key, text, sub } : { key, text });

  add('indemnity',
    scaffold
      ? `At all times on demand, indemnify and keep the ${AO}, the lessees and occupiers and all persons for the time being on the Neighbouring Premises indemnified against injury, damage and all actions, proceedings, liabilities, costs, claims, demands, loss, damages and expenses caused by or arising from the Access Equipment or any part of it (including its erection, maintenance and dismantling) or any equipment connected with it, or anything being carried falling onto or coming into contact with the Neighbouring Premises or anything or any person or property on the Neighbouring Premises, arising wholly or partly from the activities of the ${BO}, its contractors or any sub-contractors under this licence, including any wrongful act, neglect or default, and including:`
      : `At all times on demand, indemnify and keep the ${AO}, the lessees and occupiers and all persons for the time being on the Neighbouring Premises indemnified against injury, damage and all actions, proceedings, liabilities, costs, claims, demands, loss, damages and expenses caused by or arising from the exercise of this licence, or anything being carried onto, falling onto or coming into contact with the Neighbouring Premises or anything or any person or property on the Neighbouring Premises, arising wholly or partly from the activities of the ${BO}, its contractors or any sub-contractors under this licence, including any wrongful act, neglect or default, and including:`,
    [
      { key: 'indemnity_claim', text: 'costs associated with making a claim;' },
      { key: 'indemnity_injury', text: 'any damage or injury or death sustained by any person; and' },
      { key: 'indemnity_loss', text: 'any loss or damage to the Neighbouring Premises (including without limitation any buildings, fixtures or other permanent or temporary structures, or any goods, chattels or equipment).' },
    ]);

  if (on('insurance_reimbursement')) {
    add('insurance_reimbursement', `Reimburse the ${AO} the cost of taking out further insurance for the Licence Period. If the ${AO} grants an extension under clause {{ref:extension}}, a further sum shall be payable to the ${AO}, in addition to the sum under that clause, to cover any further insurance premium.`);
  }

  if (scaffold) {
    add('erect_maintain', `Erect, maintain, regularly inspect and dismantle the Access Equipment strictly in accordance with the manufacturer’s instructions and the Access Method Statement, and comply with all requirements imposed by law, statutory or public authority for the time being in force affecting the safety and use of the Access Equipment.`);
    add('scaffold_standards', 'Ensure that the scaffolding is erected, used and dismantled:', [
      { key: 'std_practice', text: 'in a manner consistent with good engineering practice and with the degree of skill, care and diligence reasonably expected of a skilled, competent and properly qualified professional person;' },
      { key: 'std_consents', text: 'in full compliance with the conditions of all necessary consents for its operation, including for the avoidance of doubt the Construction (Design and Management) Regulations 2015;' },
      { key: 'std_manufacturer', text: 'in full compliance with the maintenance and operating instructions of the manufacturer;' },
      { key: 'std_operators', text: 'by properly qualified, skilled and competent operators;' },
      { key: 'std_load', text: 'within the load capacities it is designed to carry;' },
      { key: 'std_security', text: `in a way that ensures the security of the Neighbouring Premises is not compromised and that all steps are taken to avoid vandalism and unauthorised access; and` },
      { key: 'std_occupiers', text: 'in a way that ensures no interference is caused to the tenants or occupiers of the Neighbouring Premises.' },
    ]);
    if (on('monarflex')) add('monarflex', `Ensure that Monarflex, or material of similar quality, is used as screening to the entire scaffolding and platform(s), including the front and rear elevations of the ${BO}’s property.`);
    if (on('repairs_only')) add('repairs_only', 'Ensure that the scaffolding is used only for repairs and maintenance works and not for new construction.');
    if (on('access_from_bo_side')) add('access_from_bo_side', `Ensure that access to the scaffolding${d.hoarding ? ' and the Permitted Access Area' : ''} is from the ${BO}’s premises only and not from the ${AO}’s premises. There shall be no access beyond the Permitted Airspace${d.hoarding ? ' and the Permitted Access Area' : ''} except as required to erect and dismantle the scaffolding${d.hoarding ? ' or hoarding' : ''}.`);
  } else {
    add('law_compliance', 'Comply with all requirements imposed by law, statutory or public authority for the time being in force affecting the Licence Works.');
    add('access_purpose', 'Use the Permitted Access Area only for the purpose of the Licence Works.');
    add('stay_in_area', 'Keep to the Permitted Access Area and not enter any other part of the Neighbouring Premises.');
  }

  if (on('no_storage')) {
    add('no_storage', scaffold
      ? `Ensure that no materials are stored on the scaffolding${d.hoarding ? ' or within the Permitted Access Area' : ''}.`
      : 'Ensure that no materials, plant or skips are stored within the Permitted Access Area.');
  }
  if (on('side_passage')) add('side_passage', `Ensure that access through the side passage leading to the ${AO}’s rear garden is maintained throughout the duration of the works.`);
  if (on('dust_debris')) {
    add('dust_debris', 'Clear away dust and debris at reasonable intervals from the Neighbouring Premises where it might interfere with their use and occupation, and ensure that any adjacent gullies and drains remain clear at all times during the Licence Period and at the end of it. No dust or debris is to be washed down into the drains: it is to be swept and lifted by hand. No power hoses or jet washers are to be used under any circumstances.');
  }
  add('precautions', scaffold
    ? 'Take all reasonable precautions during the erection, use and dismantling of the Access Equipment, and apply protection adequate to prevent damage to the Neighbouring Premises.'
    : 'Take all reasonable precautions while exercising this licence, and apply protection adequate to prevent damage to the Neighbouring Premises.');
  add('removal', scaffold
    ? `By the end of the Licence Period, or on any notified breach of covenant by the ${BO}, its contractors or sub-contractors (unless the breach is capable of, and is, remedied in accordance with clause {{ref:remedy}}), ensure that all scaffolding${d.hoarding ? ' and hoarding' : ''} within the Permitted Airspace${d.hoarding ? ' and the Permitted Access Area' : ''} has been fully removed to the satisfaction of the ${AO}.`
    : `By the end of the Licence Period, or on any notified breach of covenant by the ${BO}, its contractors or sub-contractors (unless the breach is capable of, and is, remedied in accordance with clause {{ref:remedy}}), ensure that the Permitted Access Area has been left clear of all equipment, materials and debris to the satisfaction of the ${AO}.`);
  add('make_good', `Make good forthwith all decorative or other damage to the Neighbouring Premises caused by its contractors’ or sub-contractors’ activities under this licence, by reference to the Schedule of Condition annexed to this licence, to the satisfaction of the ${AO} or, at the ${AO}’s request, pay the ${AO} the proper and reasonable costs of making good such damage. If there is any dispute as to the value of the remedial work, the costs shall be calculated and agreed by the surveyors representing the ${BO} and the ${AO}, with all associated professional fees met by the ${BO}.${on('planters') ? ` In particular, if any of the ${AO}’s planters, trees or vegetation are damaged, repair will not be accepted and they shall be replaced like for like at the sole expense of the ${BO}.` : ''}`);
  add('public_liability', `Without prejudice to the indemnity in clause {{ref:indemnity}}, procure that its contractors and any sub-contractors maintain throughout the Licence Period full comprehensive public liability insurance with an insurer of repute in connection with the matters permitted by this licence, including cover for the indemnities in clause {{ref:indemnity}}, in a sum of not less than ${ph(d.insurance_cover, 'insurance cover')} for any one occurrence or series of occurrences arising from an accident or any one event.`);
  add('nuisance', `Use reasonable endeavours to ensure that no nuisance, damage or annoyance is caused to the ${AO} or any tenants, occupiers or visitors to the Neighbouring Premises, or to any member of the public, by the transportation, ${scaffold ? 'erection, operation, maintenance or dismantling of the Access Equipment' : 'use or operation of the Permitted Access Area'}.`);
  if (on('site_contacts')) add('site_contacts', `Keep the ${AO} and the tenants and occupiers of the Neighbouring Premises informed of the names and emergency contact details of the foreman and site manager engaged in relation to the ${BO}’s works at the Site.`);
  if (on('working_hours')) add('working_hours', `Carry out the works between the hours of ${ph(d.working_hours, 'working hours')} only, with no works to be carried out on any Bank Holiday.`);
  if (on('roof_notice')) add('roof_notice', `Give the ${AO} notice of ${ph(d.roof_notice, 'notice period')} before carrying out roof works to the ${BO}’s premises adjoining the Neighbouring Premises.`);
  if (on('surveyor_fee')) add('surveyor_fee', `Pay ${ph(d.surveyor_fee, 'fee')} plus value added tax for the ${AO}’s surveyor’s fees and reasonable expenses properly incurred in the preparation of this licence and one final inspection on completion of the works. Further fees will be advised if necessary in relation to other matters arising and the continuance of this licence.`);
  // Added clauses are written (by Nora or by hand) with the default party names; follow the labels in use.
  const relabel = (text) => text.replace(/\bBuilding Owner\b/g, BO).replace(/\bAdjoining Owner\b/g, AO);
  d.extra_clauses.forEach((text, i) => add(`extra_${i + 1}`, relabel(text)));

  const endDate = formatDateLong(computedEndDate(d));
  const startDate = formatDateLong(d.start_date);

  const duration = [
    { key: 'duration_run', text: `This licence runs for ${d.period_weeks} weeks starting on ${startDate || '[start date]'}. It ends on the earliest of:`, sub: [
      { key: 'end_date', text: `the end of the day on ${endDate || '[end date]'};` },
      { key: 'end_removed', text: scaffold
        ? `the date on which the scaffolding${d.hoarding ? ' and hoarding are' : ' is'} fully dismantled and removed from the Permitted Airspace${d.hoarding ? ' and the Permitted Access Area' : ''}; and`
        : 'the date on which the Licence Works are complete and the Permitted Access Area has been left clear; and' },
      { key: 'end_insolvency', text: `the date on which the ${BO}, or its contractor or any party responsible for the ${scaffold ? 'Access Equipment' : 'Licence Works'}, enters receivership or liquidation.` },
    ] },
    { key: 'terminate', text: `The ${AO} may end this licence on demand if:`, sub: [
      { key: 'term_material', text: `the ${BO} has committed a material breach of any term of this licence that is incapable of remedy; or` },
      { key: 'remedy', text: `the ${BO} or its servants, agents, contractors or sub-contractors fail to remedy any breach of any term of this licence within 24 hours, in the case of a breach causing health and safety issues, or otherwise within seven days of service of a written notice from the ${AO} to the ${BO} requiring them to remedy the breach.` },
    ] },
    { key: 'on_ending', text: `When this licence ends, the ${BO} and its contractors shall immediately stop using the ${scaffold ? `Permitted Airspace${d.hoarding ? ' and the Permitted Access Area' : ''}` : 'Permitted Access Area'} and shall ${scaffold ? `dismantle and remove the scaffolding${d.hoarding ? ' and hoarding' : ''} so that no part of the scaffolding remains in the Permitted Airspace${d.hoarding ? ' and no hoarding remains on the Permitted Access Area' : ''}` : 'leave the Permitted Access Area clear'}.` },
  ];

  return [
    { key: 'definitions', title: 'Definitions and interpretation', items: [
      { key: 'defs', text: 'In this licence the following expressions have the following meanings:', sub: defs },
      { key: 'interp', text: 'In this licence, unless the context requires otherwise:', sub: interp },
    ] },
    { key: 'grant', title: 'Grant of licence', items: [
      { key: 'grant_main', text: grant },
      { key: 'extension', text: `If the ${scaffold ? 'scaffolding' : 'access'} is still required when the Licence Period ends, the ${AO} may at their discretion grant an extension, and the ${BO} shall then pay the ${AO} ${ph(d.extension_rate, 'weekly rate')} per week or any part of a week.` },
    ] },
    { key: 'obligations', title: `Obligations of the ${BO}`, lead: `The ${BO} shall:`, items: obligations },
    { key: 'duration', title: 'Duration and ending of the licence', items: duration },
    { key: 'consents', title: 'Consents', items: [
      { key: 'consents_main', text: `The ${BO} covenants with the ${AO} that it will at its own expense obtain from all competent authorities all permissions, consents, licences and approvals (if any) required by law for the Licence Works and the Works, and in particular all permissions and consents required under the Planning Acts.` },
    ] },
    { key: 'third_parties', title: 'Rights of third parties', items: [
      { key: 'third_main', text: 'This licence does not give rise to any rights under the Contracts (Rights of Third Parties) Act 1999 to enforce any term of it.' },
    ] },
    { key: 'law', title: 'Governing law', items: [
      { key: 'law_main', text: 'This licence and any dispute or claim (including non-contractual disputes or claims) arising out of or in connection with it or its subject matter or formation shall be governed by and construed in accordance with the law of England and Wales.' },
    ] },
    { key: 'jurisdiction', title: 'Jurisdiction', items: [
      { key: 'jur_main', text: 'Each party irrevocably agrees that the courts of England and Wales shall have exclusive jurisdiction to settle any dispute or claim (including non-contractual disputes or claims) arising out of or in connection with this licence or its subject matter or formation.' },
    ] },
  ];
}

// Number the sections, items and sub-items, and record each key's number so references can be filled in.
export function numberSections(sections) {
  const refs = {};
  const numbered = sections.map((sec, si) => {
    const secNo = String(si + 1);
    refs[sec.key] = secNo;
    const items = sec.items.map((it, ii) => {
      const no = `${secNo}.${ii + 1}`;
      refs[it.key] = no;
      const sub = (it.sub || []).map((s, ji) => {
        const sno = `${no}.${ji + 1}`;
        refs[s.key] = sno;
        return { ...s, no: sno };
      });
      return { ...it, no, sub };
    });
    return { ...sec, no: secNo, items };
  });
  return { sections: numbered, refs };
}

// ── Layout ─────────────────────────────────────────────────────────────────

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function licenceHeaderText(d = {}) {
  const t = LICENCE_TITLES[d.licence_kind] || LICENCE_TITLES.scaffold;
  return clean(`${t.fileLabel}${d.site_address ? ` - ${d.site_address}` : ''}`);
}

export function licenceSubtitle(d) {
  if (d.licence_kind === 'access') return 'Access to neighbouring land';
  return d.hoarding ? 'Oversailing scaffold and hoarding' : 'Oversailing scaffold';
}

const CSS = `
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5pt; color: #000; background: #fff; max-width: 780px; margin: 0 auto; padding: 28px 40px; line-height: 1.5; }
  .run-head { font-size: 8.5pt; color: #777; margin-bottom: 20px; }
  .title { text-align: center; font-size: 17pt; font-weight: 700; letter-spacing: 1px; margin: 0; }
  .subtitle { text-align: center; font-style: italic; margin: 4px 0 20px; }
  .facts { margin-bottom: 18px; }
  .fact { display: flex; gap: 14px; margin-bottom: 5px; }
  .fact .k { flex: 0 0 160px; font-weight: 700; }
  .fact .v { flex: 1; min-width: 0; }
  h2 { font-size: 11.5pt; font-weight: 700; margin: 18px 0 6px; page-break-after: avoid; }
  p { margin: 0 0 8px; text-align: justify; }
  .cl { display: flex; margin: 0 0 6px; text-align: justify; }
  .cl .no { flex: 0 0 46px; }
  .cl .tx { flex: 1; min-width: 0; }
  .lead { margin-bottom: 6px; }
  .sig-block { margin: 20px 0 6px; page-break-inside: avoid; }
  .sig-name { font-weight: 700; }
  .sig-line { margin-top: 26px; }
  .annex { margin: 0 0 3px; }
  @media print { .run-head { display: none; } }
`;

export function renderLicenceHtml(input = {}) {
  const d = normaliseLicenceData(input, input.licence_kind);
  const BO = d.bo_label;
  const AO = d.ao_label;
  const titles = LICENCE_TITLES[d.licence_kind];
  const { sections, refs } = numberSections(buildSections(d));
  const resolve = (text) => esc(text).replace(/\{\{ref:([a-z_0-9]+)\}\}/g, (_, k) => refs[k] || '[ ]');

  const fact = (k, v) => `<div class="fact"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`;
  const boLine = `${ph(joinNames(d.bo_names), `${BO} name`)}, ${ph(d.bo_address, 'address')}`;
  const aoLine = `${ph(joinNames(d.ao_names), `${AO} name`)}, ${ph(d.ao_address, 'address')}`;
  const siteLine = `${ph(d.site_address, 'Site address')}${d.site_title ? `, title number ${d.site_title}` : ''}`;
  const neighLine = `${ph(d.neighbouring_address, 'Neighbouring Premises address')}${d.neighbouring_title ? `, title number ${d.neighbouring_title}` : ''}`;
  const startDate = formatDateLong(d.start_date);
  const endDate = formatDateLong(computedEndDate(d));

  let html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>${CSS}</style>
</head>
<body>
<div class="run-head">${esc(licenceHeaderText(d))}</div>
<h1 class="title">${esc(titles.title)}</h1>
<div class="subtitle">${esc(licenceSubtitle(d))}</div>
<div class="facts">
${fact(BO, boLine)}
${fact(AO, aoLine)}
${fact('Site', siteLine)}
${fact('Neighbouring Premises', neighLine)}
${fact('Licence period', startDate ? `${d.period_weeks} weeks from ${startDate}${endDate ? `, ending ${endDate}` : ''}` : `${d.period_weeks} weeks from [start date]`)}
${fact('Extension', `${ph(d.extension_rate, 'weekly rate')} per week or part of a week`)}
${fact('Insurance', `Public liability, not less than ${ph(d.insurance_cover, 'insurance cover')}`)}
${clauseIsOn(d, 'surveyor_fee') ? fact('Surveyor’s fee', `${ph(d.surveyor_fee, 'fee')} plus VAT`) : ''}
${d.prepared_by ? fact('Prepared by', d.prepared_by) : ''}
</div>
<p>THIS LICENCE is dated ${esc(formatDateLong(d.licence_date) || '[date]')} and is made between ${esc(joinNames(d.bo_names) || `[${BO} name]`)} (the “${esc(BO)}”) and ${esc(joinNames(d.ao_names) || `[${AO} name]`)} (the “${esc(AO)}”).</p>
<h2>Background</h2>
<p>(A) The ${esc(BO)} wishes to carry out the Works at the Site and has asked the ${esc(AO)} for the licence and permission set out in this document.</p>
<p>(B) The ${esc(AO)} has agreed to give that licence and permission on the terms and conditions below.</p>
`;

  for (const sec of sections) {
    html += `<h2>${sec.no}. ${esc(sec.title)}</h2>\n`;
    if (sec.lead) html += `<p class="lead">${esc(sec.lead)}</p>\n`;
    for (const it of sec.items) {
      html += `<div class="cl"><div class="no">${it.no}</div><div class="tx">${resolve(it.text)}</div></div>\n`;
      for (const s of it.sub) {
        html += `<div class="cl" style="margin-left:46px"><div class="no">${s.no}</div><div class="tx">${resolve(s.text)}</div></div>\n`;
      }
    }
  }

  const signers = (names, label) => {
    const list = names.length ? names : [`[${label} name]`];
    return list.map((n, i) => `<div class="sig-block">
  ${i === 0 ? `<div class="sig-name">${esc(label.toUpperCase())}</div>` : ''}
  <div>${esc(n)}</div>
  <div class="sig-line">Signed: _______________________________&nbsp;&nbsp;&nbsp;&nbsp;Date: ___________________</div>
</div>`).join('\n');
  };

  html += `<h2>Signatures</h2>
<p>Signed by the parties on the date at the head of this licence.</p>
${signers(d.bo_names, BO)}
${signers(d.ao_names, AO)}
`;

  if (d.annexes.length) {
    html += `<h2>Annexed documents</h2>\n${d.annexes.map(a => `<div class="annex">${esc(a)}</div>`).join('\n')}\n`;
  }

  html += '</body></html>';
  return html;
}
