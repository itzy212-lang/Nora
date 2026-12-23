import { clauseOptionsFor, clauseIsOn, computedEndDate, formatDateLong, normaliseLicenceData, withHoarding } from '../../../api/lib/licence-template.js';
import { aoOptionLabel } from '../../utils/licenceDefaults';

// The editable list of details for a Scaffold licence or Access agreement. Typing fills it straight from the project;
// dictating fills it in for you. Either way this is where you check and correct before generating.

export default function LicenceDetailsForm({ data, onChange, aoList = [], aoIndex = 0, onPickAo }) {
  const d = data;
  const set = (patch) => onChange({ ...d, ...patch });
  const scaffold = d.licence_kind === 'scaffold';
  const options = clauseOptionsFor(d.licence_kind);
  const end = formatDateLong(computedEndDate(normaliseLicenceData(d, d.licence_kind)));

  const field = (label, key, extra = {}) => (
    <label style={f.field}>
      <span style={f.label}>{label}</span>
      <input id={`lic-${key}`} style={f.input} value={d[key] ?? ''} onChange={e => set({ [key]: e.target.value })} {...extra} />
    </label>
  );
  const lines = (label, key, rows = 2, hint) => (
    <label style={f.field}>
      <span style={f.label}>{label}</span>
      <textarea id={`lic-${key}`} style={{ ...f.input, resize: 'vertical' }} rows={rows} value={(d[key] || []).join('\n')}
        onChange={e => set({ [key]: e.target.value.split('\n') })} />
      {hint ? <span style={f.hint}>{hint}</span> : null}
    </label>
  );

  return (
    <div style={f.wrap}>
      <section style={f.card}>
        <div style={f.cardTitle}>The parties</div>
        <div style={f.row}>
          {field('First party is called', 'bo_label')}
          {field('Second party is called', 'ao_label')}
        </div>
        <div style={f.hint}>{d.bo_label || 'Building Owner'} is the party carrying out the works. {d.ao_label || 'Adjoining Owner'} is the owner of the neighbouring property. Rename them here, for example Party A and Party B, and every clause follows.</div>
        {aoList.length > 1 && (
          <label style={f.field}>
            <span style={f.label}>Neighbouring property</span>
            <select id="lic-ao" style={f.input} value={aoIndex} onChange={e => onPickAo?.(Number(e.target.value))}>
              {aoList.map((ao, i) => <option key={ao.id || i} value={i}>{aoOptionLabel(ao)}</option>)}
            </select>
          </label>
        )}
        <div style={f.row}>
          {lines(`${d.bo_label || 'First party'} name(s), one per line`, 'bo_names', 2)}
          {lines(`${d.ao_label || 'Second party'} name(s), one per line`, 'ao_names', 2)}
        </div>
        <div style={f.row}>
          {field(`${d.bo_label || 'First party'} address`, 'bo_address')}
          {field(`${d.ao_label || 'Second party'} address`, 'ao_address')}
        </div>
      </section>

      <section style={f.card}>
        <div style={f.cardTitle}>The land</div>
        <div style={f.row}>
          {field('Site address', 'site_address')}
          {field('Site title number', 'site_title')}
        </div>
        <div style={f.row}>
          {field('Neighbouring Premises address', 'neighbouring_address')}
          {field('Neighbouring Premises title number', 'neighbouring_title')}
        </div>
        <label style={f.field}>
          <span style={f.label}>{scaffold ? 'What the works are (optional)' : 'What the access is for'}</span>
          <textarea id="lic-works" style={{ ...f.input, resize: 'vertical' }} rows={2} value={d.works_description || ''}
            placeholder={scaffold ? 'e.g. the construction of a new rear extension' : 'e.g. carrying out repairs to the flank wall'}
            onChange={e => set({ works_description: e.target.value })} />
        </label>
        {scaffold && (
          <label style={f.check}>
            <input type="checkbox" checked={d.hoarding !== false} onChange={e => onChange(withHoarding(d, e.target.checked))} />
            <span>Includes hoarding on the neighbour’s land</span>
          </label>
        )}
      </section>

      <section style={f.card}>
        <div style={f.cardTitle}>Dates and figures</div>
        <div style={f.row}>
          <label style={f.field}><span style={f.label}>Licence date</span>
            <input id="lic-licence_date" type="date" style={f.input} value={d.licence_date || ''} onChange={e => set({ licence_date: e.target.value })} /></label>
          <label style={f.field}><span style={f.label}>Starts</span>
            <input id="lic-start_date" type="date" style={f.input} value={d.start_date || ''} onChange={e => set({ start_date: e.target.value })} /></label>
        </div>
        <div style={f.row}>
          <label style={f.field}><span style={f.label}>Weeks</span>
            <input id="lic-period_weeks" type="number" min="1" style={f.input} value={d.period_weeks ?? ''} onChange={e => set({ period_weeks: e.target.value })} /></label>
          <label style={f.field}><span style={f.label}>Ends (leave blank to work it out)</span>
            <input id="lic-end_date" type="date" style={f.input} value={d.end_date || ''} onChange={e => set({ end_date: e.target.value })} /></label>
        </div>
        {end && <div style={f.hint}>Ends at the end of {end}.</div>}
        <div style={f.row}>
          {field('Extension, per week', 'extension_rate')}
          {field('Public liability cover', 'insurance_cover')}
          {field('Surveyor’s fee (plus VAT)', 'surveyor_fee')}
        </div>
        <div style={f.row}>
          {field('Working hours', 'working_hours')}
          {field('Notice before roof works', 'roof_notice')}
        </div>
      </section>

      <section style={f.card}>
        <div style={f.cardTitle}>Clauses</div>
        <div style={f.hint}>The standard clauses are always included. Tick the optional ones this job needs.</div>
        {options.map(o => (
          <label key={o.key} style={f.check}>
            <input type="checkbox" checked={clauseIsOn(d, o.key)} onChange={e => set({ clauses: { ...(d.clauses || {}), [o.key]: e.target.checked } })} />
            <span>{o.label}</span>
          </label>
        ))}
        <div style={{ ...f.label, marginTop: 6 }}>Extra clauses for this job</div>
        {(d.extra_clauses || []).map((c, i) => (
          <div key={i} style={{ display: 'flex', gap: 8 }}>
            <textarea style={{ ...f.input, flex: 1, resize: 'vertical' }} rows={2} value={c}
              onChange={e => set({ extra_clauses: d.extra_clauses.map((x, j) => (j === i ? e.target.value : x)) })} />
            <button type="button" style={f.smallBtn} onClick={() => set({ extra_clauses: d.extra_clauses.filter((_, j) => j !== i) })}>Remove</button>
          </div>
        ))}
        <div><button type="button" style={f.smallBtn} onClick={() => set({ extra_clauses: [...(d.extra_clauses || []), ''] })}>+ Add a clause</button></div>
      </section>

      <section style={f.card}>
        <div style={f.cardTitle}>Annexed documents</div>
        {lines('One per line', 'annexes', 5, 'Document A and B are the title plans. Plan A is the scaffold plan (or the access plan) and Plan B the hoarding plan, which the definitions refer to.')}
        {field('Prepared by (optional)', 'prepared_by')}
      </section>
    </div>
  );
}

const f = {
  wrap: { display: 'flex', flexDirection: 'column', gap: 12 },
  card: { background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 12, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 },
  cardTitle: { fontSize: 13.5, fontWeight: 700, color: 'var(--text)', borderBottom: '1px solid var(--border)', paddingBottom: 8 },
  row: { display: 'flex', gap: 10, flexWrap: 'wrap' },
  field: { display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 220px', minWidth: 0 },
  label: { fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.5px' },
  input: { border: '1px solid var(--border)', borderRadius: 8, padding: '8px 12px', fontSize: 13, color: 'var(--text)', background: 'var(--bg)', outline: 'none', boxSizing: 'border-box', width: '100%', fontFamily: 'inherit' },
  hint: { fontSize: 12, color: 'var(--text3)', lineHeight: 1.6 },
  check: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--text)', cursor: 'pointer' },
  smallBtn: { background: 'var(--bg3)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 8, padding: '7px 12px', fontSize: 12.5, cursor: 'pointer' },
};
