import { describe, it, expect } from 'vitest';
import {
  defaultLicenceData, normaliseLicenceData, applyLicencePatch, renderLicenceHtml, buildSections, numberSections,
  computedEndDate, formatDateLong, addDays, isIsoDate, clauseIsOn, money, licenceHeaderText, withHoarding,
} from '../licence-template.js';

const meta = {
  bo_names: ['House For Homes Ltd'], bo_address: '286b Chase Road, London, N14 6HF',
  ao_names: ['Amber Investments Limited'], ao_address: '88 Osbaldeston Road, London, N16 6NL',
  site_address: 'Land north of 55 Aldridge Avenue', neighbouring_address: '55 Aldridge Avenue, Enfield, EN3 6HX',
};
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');

describe('dates', () => {
  it('formats long dates and rejects bad ones', () => {
    expect(formatDateLong('2023-07-17')).toBe('17 July 2023');
    expect(formatDateLong('2023-02-30')).toBe('');
    expect(isIsoDate('17/07/2023')).toBe(false);
  });
  it('works out the end date the way the original licence did: 12 weeks from 17 July ends 8 October', () => {
    expect(computedEndDate({ start_date: '2023-07-17', period_weeks: 12 })).toBe('2023-10-08');
    expect(addDays('2024-02-28', 2)).toBe('2024-03-01');
  });
  it('a typed end date wins, and no start date gives none', () => {
    expect(computedEndDate({ start_date: '2023-07-17', period_weeks: 12, end_date: '2023-09-01' })).toBe('2023-09-01');
    expect(computedEndDate({ period_weeks: 12 })).toBe('');
  });
});

describe('details', () => {
  it('starts from the project with the standard labels, figures and annex list', () => {
    const d = defaultLicenceData('scaffold', meta);
    expect(d.bo_label).toBe('Building Owner');
    expect(d.ao_label).toBe('Adjoining Owner');
    expect(d.extension_rate).toBe('£250');
    expect(d.insurance_cover).toBe('£5,000,000');
    expect(d.hoarding).toBe(true);
    expect(d.bo_names).toEqual(['House For Homes Ltd']);
    expect(defaultLicenceData('access').hoarding).toBe(false);
  });
  it('turns bare numbers into pounds and tidies typed data', () => {
    expect(money('300')).toBe('£300');
    expect(money('£1,200.00')).toBe('£1,200.00');
    const d = normaliseLicenceData({ licence_kind: 'scaffold', extension_rate: '300', period_weeks: '8', start_date: 'junk', bo_names: 'A\n\nB' });
    expect(d.extension_rate).toBe('£300');
    expect(d.period_weeks).toBe(8);
    expect(d.start_date).toBe('');
    expect(d.bo_names).toEqual(['A', 'B']);
  });
  it('a patch changes only what it states and adds extra clauses without replacing', () => {
    const base = defaultLicenceData('scaffold', meta);
    base.extra_clauses = ['Ensure that the gate is locked.'];
    const next = applyLicencePatch(base, { period_weeks: 8, extension_rate: '300', clauses: { side_passage: true, bogus: true }, extra_clauses: ['Ensure that the gate is locked.', 'Ensure that lights stay on.'] });
    expect(next.period_weeks).toBe(8);
    expect(next.extension_rate).toBe('£300');
    expect(next.insurance_cover).toBe('£5,000,000');
    expect(next.clauses).toEqual({ side_passage: true });
    expect(next.extra_clauses).toEqual(['Ensure that the gate is locked.', 'Ensure that lights stay on.']);
    expect(applyLicencePatch(next, { remove_extra_clauses: ['gate'] }).extra_clauses).toEqual(['Ensure that lights stay on.']);
  });
  it('site-specific clauses are off until asked for', () => {
    const d = defaultLicenceData('scaffold', meta);
    expect(clauseIsOn(d, 'side_passage')).toBe(false);
    expect(clauseIsOn(d, 'roof_notice')).toBe(false);
    expect(clauseIsOn(d, 'planters')).toBe(false);
    expect(clauseIsOn(d, 'monarflex')).toBe(true);
    expect(clauseIsOn(d, 'law_nonsense')).toBe(false);
    expect(clauseIsOn(defaultLicenceData('access'), 'monarflex')).toBe(false);
  });
});

describe('the document', () => {
  it('defines the parties as the party carrying out the works and the owner of the neighbouring property', () => {
    const t = text(renderLicenceHtml(defaultLicenceData('scaffold', meta)));
    expect(t).toContain('“Building Owner” means House For Homes Ltd of 286b Chase Road, London, N14 6HF, the party carrying out the Works');
    expect(t).toContain('“Adjoining Owner” means Amber Investments Limited of 88 Osbaldeston Road, London, N16 6NL, the owner of the Neighbouring Premises');
  });
  it('renaming the parties changes every clause, with none of the old labels left', () => {
    const d = defaultLicenceData('scaffold', meta);
    d.bo_label = 'Party A';
    d.ao_label = 'Party B';
    d.extra_clauses = ['Ensure that the Building Owner keeps the Adjoining Owner informed.'];
    const t = text(renderLicenceHtml(d));
    expect(t).not.toContain('Building Owner');
    expect(t).not.toContain('Adjoining Owner');
    expect(t).toContain('“Party A” means');
    expect(t).toContain('Obligations of the Party A');
    expect(t).toContain('Ensure that the Party A keeps the Party B informed.');
  });
  it('is not a deed and uses plain signature blocks', () => {
    const t = text(renderLicenceHtml(defaultLicenceData('scaffold', meta)));
    expect(t.toLowerCase()).not.toContain('deed');
    expect(t).toContain('Signed:');
  });
  it('has no tables, colours or rules in the body', () => {
    const html = renderLicenceHtml(defaultLicenceData('scaffold', meta));
    expect(html).not.toMatch(/<table|<hr|border|background:\s*#(?!fff)/i);
    expect(html.match(/color:\s*#[0-9a-f]{3,6}/gi)).toEqual(['color: #000', 'color: #777']);
  });
  it('cross-references follow the numbering', () => {
    const { sections, refs } = numberSections(buildSections(defaultLicenceData('scaffold', meta)));
    expect(refs.duration).toBe('4');
    expect(refs.extension).toBe('2.2');
    expect(sections.find(s => s.key === 'obligations').items[0].no).toBe('3.1');
    const html = renderLicenceHtml(defaultLicenceData('scaffold', meta));
    expect(text(html)).toContain('period stated in clause 4');
    expect(text(html)).toContain('extension under clause 2.2');
    expect(text(html)).toContain(`clause ${refs.remedy}`);
    expect(html).not.toContain('{{ref');
  });
  it('switching a clause off renumbers and never leaves a broken reference', () => {
    const on = defaultLicenceData('scaffold', meta);
    const off = { ...on, clauses: { insurance_reimbursement: false, monarflex: false } };
    const a = numberSections(buildSections(on)).refs;
    const b = numberSections(buildSections(off)).refs;
    expect(b.public_liability).not.toBe(a.public_liability);
    const html = renderLicenceHtml(off);
    expect(html).not.toContain('[ ]');
    expect(text(html)).toContain(`clause ${b.indemnity}`);
  });
  it('shows a bracketed placeholder for anything not filled in, never a blank', () => {
    const t = text(renderLicenceHtml(defaultLicenceData('scaffold')));
    expect(t).toContain('[Building Owner name]');
    expect(t).toContain('[Site address]');
    expect(t).toContain('[start date]');
    expect(t).toContain('dated [date]');
  });
  it('dates, figures and hours come from the data', () => {
    const d = defaultLicenceData('scaffold', meta);
    Object.assign(d, { start_date: '2023-07-17', licence_date: '2023-07-13', extension_rate: '£300', insurance_cover: '£10,000,000', surveyor_fee: '£900', working_hours: '8.00am and 6.00pm on Monday to Friday' });
    const t = text(renderLicenceHtml(d));
    expect(t).toContain('dated 13 July 2023');
    expect(t).toContain('12 weeks starting on 17 July 2023');
    expect(t).toContain('the end of the day on 8 October 2023');
    expect(t).toContain('£300 per week');
    expect(t).toContain('not less than £10,000,000');
    expect(t).toContain('Pay £900 plus value added tax');
    expect(t).toContain('between the hours of 8.00am and 6.00pm on Monday to Friday');
  });
  it('optional site clauses appear only when switched on', () => {
    const d = defaultLicenceData('scaffold', meta);
    expect(text(renderLicenceHtml(d))).not.toContain('side passage');
    d.clauses = { side_passage: true, roof_notice: true, planters: true };
    const t = text(renderLicenceHtml(d));
    expect(t).toContain('side passage leading to the Adjoining Owner’s rear garden');
    expect(t).toContain('notice of 48 hours before carrying out roof works');
    expect(t).toContain('planters, trees or vegetation');
  });
  it('the access agreement has no scaffold wording and keeps the grant over land', () => {
    const d = defaultLicenceData('access', meta);
    d.works_description = 'carrying out repairs to the flank wall';
    const t = text(renderLicenceHtml(d));
    expect(t).toContain('ACCESS LICENCE');
    expect(t).not.toMatch(/scaffold|hoarding|Monarflex|Permitted Airspace/i);
    expect(t).toContain('enter and pass over the Permitted Access Area');
    expect(t).toContain('for the purpose of carrying out repairs to the flank wall');
  });
  it('a scaffold licence without hoarding drops the hoarding wording, including the standard annex list', () => {
    const d = withHoarding(defaultLicenceData('scaffold', meta), false);
    const t = text(renderLicenceHtml(d));
    expect(t).not.toMatch(/hoarding|Permitted Access Area/i);
    expect(d.annexes.some(a => /Plan B/.test(a))).toBe(false);
  });
  it('an edited annex list is left alone when hoarding is switched off', () => {
    const base = defaultLicenceData('scaffold', meta);
    base.annexes = ['My own list'];
    expect(withHoarding(base, false).annexes).toEqual(['My own list']);
  });
  it('dictating that there is no hoarding does the same', () => {
    const d = applyLicencePatch(defaultLicenceData('scaffold', meta), { hoarding: false });
    expect(d.hoarding).toBe(false);
    expect(text(renderLicenceHtml(d))).not.toMatch(/hoarding/i);
  });
  it('one signature block per named signatory, and everything is escaped', () => {
    const d = defaultLicenceData('scaffold', meta);
    d.ao_names = ['Alice Smith', 'Bob <b>Smith</b>'];
    const html = renderLicenceHtml(d);
    expect((html.match(/Signed:/g) || []).length).toBe(3);
    expect(html).toContain('Bob &lt;b&gt;Smith&lt;/b&gt;');
    expect(html).not.toContain('<b>Smith</b>');
  });
  it('the running header carries the document and the address', () => {
    expect(licenceHeaderText(defaultLicenceData('scaffold', meta))).toBe('Scaffold Licence - Land north of 55 Aldridge Avenue');
    expect(licenceHeaderText(defaultLicenceData('access', meta))).toBe('Access Licence - Land north of 55 Aldridge Avenue');
  });
});
