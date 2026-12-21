import { useState, useEffect, useCallback } from 'react';
import { useApp } from '../../state/appStore';
import sb from '../../supabaseClient';
import { saveAdjoiningOwners, syncSocToAO } from '../../utils/adjoiningOwners';
import { saveTaskFromForm } from '../../utils/diaryTask';
import { pickableProjects } from '../../utils/finishedProjects';

const EVENT_TYPES = {
  consent_deadline:  { label: 'Consent deadline', colour: '#ef4444', bg: '#fee2e2' },
  s10_deadline:      { label: 'S.10 deadline',     colour: '#ef4444', bg: '#fee2e2' },
  notice_served:     { label: 'Notice served',     colour: '#22c55e', bg: '#dcfce7' },
  soc:               { label: 'SOC',               colour: '#8b5cf6', bg: '#ede9fe' },
  award_draft:       { label: 'Award draft',       colour: '#f59e0b', bg: '#fef3c7' },
  surveyor_response: { label: 'Surveyor response', colour: '#f97316', bg: '#ffedd5' },
  meeting:           { label: 'Meeting',           colour: '#3b82f6', bg: '#dbeafe' },
  call:              { label: 'Call',              colour: '#06b6d4', bg: '#cffafe' },
  site_visit:        { label: 'Site visit',        colour: '#10b981', bg: '#d1fae5' },
  todo:              { label: 'Task',              colour: '#6b7280', bg: '#f3f4f6' },
  external:          { label: 'Busy',              colour: '#c2410c', bg: '#fed7aa' },
};

const DAY_NAMES   = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];

function toYMD(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function todayYMD() {
  return toYMD(new Date());
}

function clean(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function fmtTime(t) {
  if (!t) return '';
  const [h, m] = String(t).split(':');
  const hr = parseInt(h, 10);
  if (Number.isNaN(hr)) return clean(t);
  return `${hr % 12 || 12}:${m || '00'}${hr < 12 ? 'am' : 'pm'}`;
}

function fmtDayFull(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

function normalDate(value) {
  return clean(value).slice(0, 10);
}

function projectAddress(project = {}) {
  return clean(project.bo_premise_address || project.address || project.premise_address || project.appointment_address);
}

function aoAddress(ao = {}, project = {}) {
  return clean(ao.premise || ao.reg_addr || ao.address || ao.ao_premise_address || projectAddress(project));
}

function aoKey(ao = {}) {
  return clean(ao.id || ao.ao_id || ao.num || ao.name || ao.premise || ao.address);
}

function getAOs(project = {}) {
  const aos = Array.isArray(project.aos) ? project.aos : [];
  // Sort by the street number of the address actually shown in the
  // dropdown (aoAddress), not aoUtils.js's generic field-priority chain.
  // aoAddress here checks premise/reg_addr/address/ao_premise_address in
  // a different order than sortAOsNumerically's default chain, so the two
  // could disagree on which field to read for a given row - sorting by
  // one field while displaying another is what made this list look
  // randomly ordered. Non-numeric leads fall to the end (Infinity).
  const streetNumber = (ao) => {
    const addr = aoAddress(ao, project) || '';
    const match = addr.match(/^\s*(\d+)/);
    return match ? parseInt(match[1], 10) : Infinity;
  };
  return [...aos].sort((a, b) => {
    const nA = streetNumber(a);
    const nB = streetNumber(b);
    if (nA !== nB) return nA - nB;
    return (aoAddress(a, project) || '').localeCompare(aoAddress(b, project) || '');
  });
}

function projectDisplay(project = {}) {
  return projectAddress(project) || clean(project.name || project.ref || project.id || 'Project');
}

// Sort by the street number of the address actually shown in the option
// (projectDisplay), not by an internal ref code - sorting by a different
// field than what's displayed is what made this list look randomly
// ordered. Non-numeric leads fall to the end (Infinity), matching the
// aoUtils.js convention used elsewhere for the same kind of list.
function sortProjectsByAddress(projects = []) {
  const streetNumber = (p) => {
    const addr = projectDisplay(p) || '';
    const match = addr.match(/^\s*(\d+)/);
    return match ? parseInt(match[1], 10) : Infinity;
  };
  return [...(Array.isArray(projects) ? projects : [])].sort((a, b) => {
    const nA = streetNumber(a);
    const nB = streetNumber(b);
    if (nA !== nB) return nA - nB;
    return (projectDisplay(a) || '').localeCompare(projectDisplay(b) || '');
  });
}

function findProject(projects = [], projectId) {
  return projects.find(p => String(p.id) === String(projectId)) || null;
}

function findAO(project = {}, aoId) {
  const id = clean(aoId);
  if (!id) return null;
  return getAOs(project).find(ao => String(aoKey(ao)) === String(id)) || null;
}

function taskAddress(task = {}, projects = []) {
  if (task.ao_address_snapshot) return clean(task.ao_address_snapshot);
  const project = findProject(projects, task.project_id || task.projectId);
  const ao = findAO(project || {}, task.ao_id || task.aoId);
  if (ao) return aoAddress(ao, project);
  return clean(task.project_address_snapshot || projectAddress(project || {}) || task.title || 'Task');
}

function buildTaskLabel(task = {}, projects = []) {
  const type = clean(task.task_type || task.type || 'todo');
  const address = taskAddress(task, projects);
  const title = clean(task.title || 'Task');

  if (type === 'soc') return `SOC - ${address || title}`;
  if (type === 'consent_deadline') return `Consent deadline - ${address || title}`;
  if (type === 's10_deadline') return `S.10 deadline - ${address || title}`;
  if (type === 'notice_served') return `Notice served - ${address || title}`;

  return address && title.toLowerCase() !== address.toLowerCase() ? `${title} - ${address}` : title;
}

function taskToEvent(task = {}, projects = []) {
  const date = normalDate(task.due_date || task.date);
  const project = findProject(projects, task.project_id);
  const ao = findAO(project || {}, task.ao_id);
  const type = clean(task.task_type || 'todo') || 'todo';

  return {
    id: task.id,
    task,
    source: 'task',
    date,
    time: clean(task.time || task.start_time),
    endTime: clean(task.end_time),
    label: buildTaskLabel(task, projects),
    type,
    projectId: task.project_id || null,
    aoId: task.ao_id || null,
    address: ao ? aoAddress(ao, project) : taskAddress(task, projects),
    notes: clean(task.description || task.notes),
  };
}

async function safeUpdate(table, id, payload) {
  let working = { ...(payload || {}) };
  let lastError = null;

  for (let i = 0; i < 14; i += 1) {
    const { data, error } = await sb.from(table).update(working).eq('id', id).select('*').single();
    if (!error) return data || null;

    lastError = error;
    const missing = error.message?.match(/Could not find the '([^']+)' column/)?.[1];
    if (missing && Object.prototype.hasOwnProperty.call(working, missing)) {
      const next = { ...working };
      delete next[missing];
      working = next;
      continue;
    }

    throw error;
  }

  throw lastError || new Error('Could not update record.');
}

const inputStyle = {
  width: '100%',
  padding: '8px 10px',
  fontSize: 13,
  background: 'var(--bg3)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  color: 'var(--text)',
  outline: 'none',
  boxSizing: 'border-box',
};

function Field({ label, children }) {
  return (
    <div>
      <div style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>
        {label}
      </div>
      {children}
    </div>
  );
}

export function TaskModal({ task, defaultDate, projects, onSave, onDelete, onComplete, onClose }) {
  const isEdit = Boolean(task?.id);
  const initialProjectId = clean(task?.project_id || task?.projectId || '');
  const initialAOId = clean(task?.ao_id || task?.aoId || '');

  const [form, setForm] = useState({
    title: clean(task?.title || task?.label || ''),
    date: normalDate(task?.due_date || task?.date || defaultDate || todayYMD()),
    time: clean(task?.time || task?.start_time || ''),
    end_time: clean(task?.end_time || ''),
    type: clean(task?.task_type || task?.type || 'todo') || 'todo',
    project_id: initialProjectId,
    ao_id: initialAOId,
    notes: clean(task?.description || task?.notes || ''),
    end_date: normalDate(task?.end_date || ''),
  });
  const [saving, setSaving] = useState(false);

  const selectedProject = findProject(projects, form.project_id);
  const aos = getAOs(selectedProject || {});
  const showAOSelect = form.type === 'soc' && !!selectedProject;

  const set = (k, v) => setForm(f => {
    const next = { ...f, [k]: v };

    if (k === 'project_id') next.ao_id = '';

    if (k === 'type' && v === 'soc' && !next.title.trim()) {
      next.title = 'Schedule of Condition';
    }
    if (k === 'type' && v === 'holiday' && !next.title.trim()) {
      next.title = 'Annual leave';
    }
    if (k === 'type' && v === 'holiday' && !next.end_date) {
      next.end_date = next.date;
    }

    return next;
  });

  const selectedAO = showAOSelect ? findAO(selectedProject || {}, form.ao_id) : null;
  const resolvedAddress = selectedAO ? aoAddress(selectedAO, selectedProject) : projectDisplay(selectedProject || {});

  const handleSave = async () => {
    if (form.type === 'soc' && !form.project_id) {
      alert('Please select the project for this Schedule of Condition.');
      return;
    }

    if (form.type === 'soc' && aos.length > 0 && !form.ao_id) {
      alert('Please select the adjoining owner for this Schedule of Condition.');
      return;
    }

    setSaving(true);

    try {
      await onSave({
        ...form,
        title: form.title.trim() || (form.type === 'soc' ? 'Schedule of Condition' : 'Task'),
        project_address_snapshot: selectedProject ? projectDisplay(selectedProject) : '',
        ao_address_snapshot: selectedAO ? aoAddress(selectedAO, selectedProject) : '',
      }, task || null);
    } catch (err) {
      alert(err.message || 'Could not save task.');
      setSaving(false);
    }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ width: 500, maxWidth: '96vw', maxHeight: '90vh', overflowY: 'auto', background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 16 }}>
        <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 14, fontWeight: 600 }}>{isEdit ? 'Edit task / appointment' : 'Add task / appointment'}</div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: 'var(--text3)', fontSize: 18, cursor: 'pointer' }}>✕</button>
        </div>

        <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Field label="Type">
            <select value={form.type} onChange={e => set('type', e.target.value)} style={inputStyle}>
              <option value="todo">To-do</option>
              <option value="meeting">Meeting</option>
              <option value="call">Call</option>
              <option value="site_visit">Site visit</option>
              <option value="soc">Schedule of Condition</option>
              <option value="holiday">Holiday</option>
              <option value="surveyor_response">Surveyor response</option>
              <option value="award_draft">Award draft</option>
            </select>
          </Field>

          <Field label="Title">
            <input value={form.title} onChange={e => set('title', e.target.value)} placeholder="e.g. Schedule of Condition" style={inputStyle} />
          </Field>

          {form.type === 'holiday' ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <Field label="First day off">
                <input type="date" value={form.date} onChange={e => set('date', e.target.value)} style={inputStyle} />
              </Field>
              <Field label="Last day off">
                <input type="date" value={form.end_date || form.date} onChange={e => set('end_date', e.target.value)} style={inputStyle} />
              </Field>
            </div>
          ) : (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <Field label="Date">
              <input type="date" value={form.date} onChange={e => set('date', e.target.value)} style={inputStyle} />
            </Field>

            <Field label="Start time">
              <input type="time" value={form.time} onChange={e => set('time', e.target.value)} style={inputStyle} />
            </Field>
            {['meeting', 'call', 'site_visit', 'appointment'].includes(form.type) && (
              <Field label="Finish time (optional)">
                <input type="time" value={form.end_time || ''} min={form.time || undefined} onChange={e => set('end_time', e.target.value)} style={inputStyle} />
              </Field>
            )}
          </div>
          )}

          <Field label="Project">
            <select value={form.project_id} onChange={e => set('project_id', e.target.value)} style={inputStyle}>
              <option value="">No project</option>
              {sortProjectsByAddress(pickableProjects(projects, form.project_id)).map(p => (
                <option key={p.id} value={p.id}>{projectDisplay(p)}</option>
              ))}
            </select>
          </Field>

          {showAOSelect && (
            <Field label="Adjoining owner / SOC property">
              <select value={form.ao_id} onChange={e => set('ao_id', e.target.value)} style={inputStyle}>
                <option value="">Select adjoining owner</option>
                {aos.map((ao, index) => (
                  <option key={aoKey(ao) || index} value={aoKey(ao) || index}>
                    {aoAddress(ao, selectedProject)}
                  </option>
                ))}
              </select>
            </Field>
          )}

          {form.type === 'soc' && resolvedAddress && (
            <div style={{ padding: '9px 11px', borderRadius: 10, background: 'var(--bg3)', border: '1px solid var(--border)', fontSize: 12, color: 'var(--text2)', lineHeight: 1.45 }}>
              This SOC will be linked to: <strong>{resolvedAddress}</strong>
            </div>
          )}

          <Field label="Notes">
            <textarea value={form.notes} onChange={e => set('notes', e.target.value)} rows={3} style={{ ...inputStyle, resize: 'vertical' }} />
          </Field>

          <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', marginTop: 4 }}>
            <div style={{ display: 'flex', gap: 8 }}>
              {isEdit && (
                <button onClick={() => onDelete(task)} className="btn btn-ghost btn-sm" style={{ cursor: 'pointer', borderRadius: 99, color: 'var(--red)' }}>
                  Delete
                </button>
              )}

              {isEdit && (
                <button onClick={() => onComplete(task)} className="btn btn-ghost btn-sm" style={{ cursor: 'pointer', borderRadius: 99, color: 'var(--green)' }}>
                  Complete
                </button>
              )}
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={onClose} className="btn btn-ghost btn-sm" style={{ cursor: 'pointer', borderRadius: 99 }}>Cancel</button>
              <button onClick={handleSave} disabled={saving} className="btn btn-primary btn-sm" style={{ cursor: saving ? 'not-allowed' : 'pointer', borderRadius: 99 }}>
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function EventCard({ ev, onOpenTask, onOpenProject }) {
  const cfg = EVENT_TYPES[ev.type] || EVENT_TYPES.todo;
  const editable = ev.source === 'task';

  return (
    <div
      onClick={() => editable && onOpenTask?.(ev.task || ev)}
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 12,
        padding: '10px 12px', borderRadius: 10, marginBottom: 8,
        background: '#f7f7f7', cursor: editable ? 'pointer' : 'default',
        borderLeft: `3px solid ${cfg.colour}`,
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)', lineHeight: 1.35 }}>
          {ev.time && <span style={{ color: cfg.colour, marginRight: 8, fontSize: 12, fontWeight: 600 }}>{fmtTime(ev.time)}{ev.endTime ? '–' + fmtTime(ev.endTime) : ''}</span>}
          {ev.label}
        </div>
        {ev.notes && <div style={{ fontSize: 11.5, color: 'var(--text3)', marginTop: 2, lineHeight: 1.4 }}>{ev.notes}</div>}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        <span style={{ fontSize: 10.5, fontWeight: 600, padding: '2px 7px', borderRadius: 99, background: cfg.bg, color: cfg.colour }}>{cfg.label}</span>
        {ev.projectId && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onOpenProject?.(ev.projectId); }}
            style={{ border: 'none', background: 'transparent', color: 'var(--blue)', fontSize: 11.5, fontWeight: 700, cursor: 'pointer', padding: 0 }}
          >
            Project
          </button>
        )}
      </div>
    </div>
  );
}

function DayDetail({ dateStr, events, onAddTask, onOpenTask, onOpenProject }) {
  const dayEvents = events
    .filter(e => e.date === dateStr)
    .sort((a, b) => (a.time || '00:00').localeCompare(b.time || '00:00'));

  return (
    <div style={{ marginTop: 12, padding: '16px 20px', background: '#fcfcfc', border: '1px solid #ececec', borderRadius: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{fmtDayFull(dateStr)}</div>
        <button onClick={() => onAddTask(dateStr)} className="btn btn-primary btn-sm" style={{ cursor: 'pointer', borderRadius: 99 }}>+ Add</button>
      </div>

      {dayEvents.length === 0 ? (
        <div style={{ fontSize: 13, color: 'var(--text3)', fontStyle: 'italic' }}>Nothing scheduled. Click + Add to create a task or appointment.</div>
      ) : dayEvents.map((ev, i) => (
        <EventCard key={`${ev.source || 'event'}-${ev.id || i}`} ev={ev} onOpenTask={onOpenTask} onOpenProject={onOpenProject} />
      ))}
    </div>
  );
}

function WeekView({ currentDate, events, onDayClick, selectedDate }) {
  const monday = new Date(currentDate);
  const d = monday.getDay();
  monday.setDate(monday.getDate() - (d === 0 ? 6 : d - 1));
  const days = Array.from({ length: 7 }, (_, i) => { const dt = new Date(monday); dt.setDate(monday.getDate() + i); return dt; });

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6 }}>
      {days.map(dt => {
        const dateStr = toYMD(dt);
        const isToday = dateStr === todayYMD();
        const isSelected = dateStr === selectedDate;
        const dayEvts = events.filter(e => e.date === dateStr);

        return (
          <div key={dateStr} onClick={() => onDayClick(dateStr)} style={{
            background: '#fafafa',
            // The outline tracks whichever day is selected (i.e. shown
            // in the day panel below), independently of which day is
            // actually today - today keeps its own indicator (the
            // coloured date label below) regardless of selection.
            border: `${isSelected ? '2px solid var(--blue)' : '1px solid #ececec'}`,
            borderRadius: 12, padding: 10, height: 140, overflow: 'hidden', cursor: 'pointer',
          }}>
            <div style={{ fontSize: 12, fontWeight: isToday ? 700 : 500, color: isToday ? 'var(--blue)' : 'var(--text3)', marginBottom: 6 }}>
              {DAY_NAMES[dt.getDay()]} {dt.getDate()}
            </div>
            {dayEvts.slice(0, 3).map((ev, i) => {
              const cfg = EVENT_TYPES[ev.type] || EVENT_TYPES.todo;
              return (
                <div key={i} style={{ fontSize: 10.5, padding: '1px 5px', borderRadius: 4, background: cfg.bg, color: cfg.colour, marginBottom: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {ev.label}
                </div>
              );
            })}
            {dayEvts.length > 3 && <div style={{ fontSize: 9.5, color: 'var(--text3)' }}>+{dayEvts.length - 3} more</div>}
          </div>
        );
      })}
    </div>
  );
}

function DayView({ currentDate, events, onAddTask, onOpenTask, onOpenProject }) {
  const dateStr = toYMD(currentDate);
  const dayEvts = events.filter(e => e.date === dateStr).sort((a, b) => (a.time || '00:00').localeCompare(b.time || '00:00'));
  const hours = Array.from({ length: 14 }, (_, i) => i + 7);

  const allDayEvents = dayEvts.filter(e => !e.time);

  return (
    <div style={{ background: '#fcfcfc', border: '1px solid #ececec', borderRadius: 16, overflow: 'hidden' }}>
      <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ fontSize: 14, fontWeight: 600 }}>{fmtDayFull(dateStr)}</div>
        <button onClick={() => onAddTask(dateStr)} className="btn btn-primary btn-sm" style={{ cursor: 'pointer', borderRadius: 99 }}>+ Add</button>
      </div>

      <div style={{ overflowY: 'auto', maxHeight: '60vh' }}>
        {allDayEvents.length > 0 && (
          <div style={{ padding: '8px 12px', background: 'var(--bg3)', borderBottom: '1px solid var(--border)' }}>
            <div style={{ fontSize: 10.5, color: 'var(--text3)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>All day</div>
            {allDayEvents.map((ev, i) => (
              <EventCard key={`${ev.id || i}-all`} ev={ev} onOpenTask={onOpenTask} onOpenProject={onOpenProject} />
            ))}
          </div>
        )}

        {hours.map(hour => {
          const slotEvts = dayEvts.filter(e => e.time && parseInt(e.time.split(':')[0], 10) === hour);

          return (
            <div key={hour} style={{ display: 'flex', minHeight: 44, borderBottom: '1px solid var(--border)' }}>
              <div style={{ width: 54, padding: '6px 8px', fontSize: 11, color: 'var(--text3)', flexShrink: 0, borderRight: '1px solid var(--border)' }}>
                {fmtTime(`${String(hour).padStart(2, '0')}:00`)}
              </div>
              <div style={{ flex: 1, padding: '4px 8px' }}>
                {slotEvts.map((ev, i) => (
                  <EventCard key={`${ev.id || i}-slot`} ev={ev} onOpenTask={onOpenTask} onOpenProject={onOpenProject} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function Calendar({ onOpenProject }) {
  const { state } = useApp();
  const { projects = [] } = state;

  const [view, setView] = useState('month');
  const [currentDate, setCurrentDate] = useState(new Date());
  // Defaults to today rather than null, so the selection outline (see
  // MonthView/WeekView below) has somewhere to sit before the user has
  // clicked any date - you're implicitly "looking at" today until you
  // pick somewhere else.
  const [selectedDate, setSelectedDate] = useState(todayYMD());
  // Month view: tapping a day opens that day's list in a panel (a bottom sheet on a phone).
  const [sheetDate, setSheetDate] = useState(null);
  const [narrow, setNarrow] = useState(() => { try { return window.innerWidth < 720; } catch { return false; } });
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth < 720);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const [taskEvents, setTaskEvents] = useState([]);
  const [showTaskModal, setShowTaskModal] = useState(false);
  const [taskModalDate, setTaskModalDate] = useState(todayYMD());
  const [editingTask, setEditingTask] = useState(null);

  const projectEvents = [];

  projects.forEach(project => {
    getAOs(project).forEach((ao, index) => {
      const cd = normalDate(ao.consent_deadline || ao.consentDeadline || '');
      const sd = normalDate(ao.s10_deadline || ao.s10Deadline || '');
      const ns = normalDate(ao.notice_served_date || ao.noticeServedDate || '');
      const addr = aoAddress(ao, project);
      const id = aoKey(ao) || index;

      if (cd) {
        projectEvents.push({
          id: `consent-${project.id}-${id}`,
          source: 'project_deadline',
          date: cd,
          label: `Consent deadline - ${addr}`,
          type: 'consent_deadline',
          projectId: project.id,
          aoId: id,
          address: addr,
        });
      }

      if (sd) {
        projectEvents.push({
          id: `s10-${project.id}-${id}`,
          source: 'project_deadline',
          date: sd,
          label: `S.10 deadline - ${addr}`,
          type: 's10_deadline',
          projectId: project.id,
          aoId: id,
          address: addr,
        });
      }

      if (ns) {
        projectEvents.push({
          id: `notice-${project.id}-${id}`,
          source: 'project_deadline',
          date: ns,
          label: `Notice served - ${addr}`,
          type: 'notice_served',
          projectId: project.id,
          aoId: id,
          address: addr,
        });
      }
    });
  });

  const loadTasks = useCallback(async () => {
    if (!sb) return;

    try {
      const { data, error } = await sb
        .from('tasks')
        .select('*')
        .neq('status', 'complete');

      if (error) throw error;

      // Exclude notice deadline task types — these are already shown as red AO date events
      const DEADLINE_TASK_TYPES = ['notice_consent_deadline', 'notice_section10_deadline', 'section_10_deadline'];
      setTaskEvents((data || [])
        .filter(t => t.due_date && !DEADLINE_TASK_TYPES.includes(t.task_type))
        .map(t => taskToEvent(t, projects))
      );
    } catch (err) {
      console.error('loadTasks', err);
    }
  }, [projects]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  // Refresh when a task is added from another component (e.g. inbox booking)
  useEffect(() => {
    const handler = () => loadTasks();
    window.addEventListener('nora:task-added', handler);
    return () => window.removeEventListener('nora:task-added', handler);
  }, [loadTasks]);

  // Read-only busy blocks from the user's own Outlook / Google calendar (two-way calendar sync, Settings > Integrations).
  const [busyBlocks, setBusyBlocks] = useState([]);
  const loadBusyBlocks = useCallback(async () => {
    if (!sb) return;
    try {
      const from = new Date(Date.now() - 8 * 86400000).toISOString();
      const to = new Date(Date.now() + 190 * 86400000).toISOString();
      const { data, error } = await sb.from('external_calendar_events').select('id, title, start_at, end_at, all_day, show_as')
        .gte('start_at', from).lte('start_at', to).order('start_at').limit(1500);
      if (error) throw error;
      const events = [];
      for (const r of data || []) {
        const start = new Date(r.start_at);
        const end = new Date(r.end_at);
        if (r.all_day) {
          // All-day items have no clock time; they appear on each day they cover (an all-day end date is the day after).
          for (let d = new Date(r.start_at), n = 0; d < end && n < 14; d = new Date(d.getTime() + 86400000), n++) {
            events.push({ id: `ext-${r.id}-${n}`, source: 'external', type: 'external', date: d.toISOString().slice(0, 10), time: '', label: r.title || 'Busy' });
          }
        } else {
          const pad = n => String(n).padStart(2, '0');
          events.push({
            id: `ext-${r.id}`, source: 'external', type: 'external',
            date: toYMD(start), time: `${pad(start.getHours())}:${pad(start.getMinutes())}`, endTime: `${pad(end.getHours())}:${pad(end.getMinutes())}`,
            label: r.title || 'Busy',
          });
        }
      }
      setBusyBlocks(events);
    } catch (err) {
      console.error('loadBusyBlocks', err);
    }
  }, []);

  // Pull the latest from their calendar when the Calendar opens (a recent sync is reused), then show it.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await loadBusyBlocks();
      try {
        const res = await fetch('/api/calendar-sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'sync', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }) });
        const info = await res.json().catch(() => ({}));
        if (!cancelled && info?.enabled && !info.skipped) { await loadBusyBlocks(); await loadTasks(); }
      } catch { /* sync is optional; the calendar works without it */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const handler = () => { loadBusyBlocks(); loadTasks(); };
    window.addEventListener('nora:calendar-synced', handler);
    return () => window.removeEventListener('nora:calendar-synced', handler);
  }, [loadBusyBlocks, loadTasks]);

  const allEvents = [...projectEvents, ...taskEvents, ...busyBlocks];

  const openAddTask = (dateStr) => {
    setSheetDate(null);
    setTaskModalDate(dateStr || selectedDate || todayYMD());
    setEditingTask(null);
    setShowTaskModal(true);
  };

  const openEditTask = (task) => {
    setSheetDate(null);
    if (!task) return;
    setEditingTask(task);
    setTaskModalDate(normalDate(task.due_date || task.date || selectedDate || todayYMD()));
    setShowTaskModal(true);
  };

  const closeTaskModal = () => {
    setShowTaskModal(false);
    setEditingTask(null);
  };

  const handleSaveTask = async (form, existingTask) => {
    // Shared with the email "Add to diary" pop-up (utils/diaryTask)
    await saveTaskFromForm(form, existingTask, findProject(projects, form.project_id));
    closeTaskModal();
    await loadTasks();
  };

  const handleDeleteTask = async (task) => {
    if (!task?.id) return;
    if (!window.confirm('Delete this task?')) return;

    const selectedProject = findProject(projects, task.project_id || task.projectId);
    const aoId = task.ao_id || task.aoId;
    const type = task.task_type || task.type;

    try {
      await sb.from('tasks').delete().eq('id', task.id);

      if (type === 'soc' && selectedProject && aoId) {
        await syncSocToAO(selectedProject, aoId, { clear: true, taskId: task.id });
      }

      closeTaskModal();
      await loadTasks();
    } catch (err) {
      alert(err.message || 'Could not delete task.');
    }
  };

  const handleCompleteTask = async (task) => {
    if (!task?.id) return;

    const selectedProject = findProject(projects, task.project_id || task.projectId);
    const aoId = task.ao_id || task.aoId;
    const type = task.task_type || task.type;

    try {
      await safeUpdate('tasks', task.id, {
        status: 'complete',
        completed_at: new Date().toISOString(),
      });

      if (type === 'soc' && selectedProject && aoId) {
        await syncSocToAO(selectedProject, aoId, {
          date: normalDate(task.due_date || task.date),
          time: clean(task.time || task.start_time),
          taskId: task.id,
          status: 'complete',
        });
      }

      closeTaskModal();
      await loadTasks();
    } catch (err) {
      alert(err.message || 'Could not complete task.');
    }
  };

  const navigate = (dir) => {
    const d = new Date(currentDate);
    if (view === 'month') d.setMonth(d.getMonth() + dir);
    if (view === 'week') d.setDate(d.getDate() + dir * 7);
    if (view === 'day') d.setDate(d.getDate() + dir);
    setCurrentDate(d);
  };

  const headerLabel = view === 'month'
    ? `${MONTH_NAMES[currentDate.getMonth()]} ${currentDate.getFullYear()}`
    : view === 'week' ? (() => {
        const m = new Date(currentDate);
        const day = m.getDay();
        m.setDate(m.getDate() - (day === 0 ? 6 : day - 1));
        const e = new Date(m); e.setDate(m.getDate() + 6);
        return `${m.getDate()} ${MONTH_NAMES[m.getMonth()]} - ${e.getDate()} ${MONTH_NAMES[e.getMonth()]} ${e.getFullYear()}`;
      })()
    : fmtDayFull(toYMD(currentDate));

  const handleDayClick = (dateStr) => {
    setSelectedDate(dateStr);
    if (view !== 'month') setCurrentDate(new Date(dateStr + 'T00:00:00'));
  };

  const handleOpenProj = (projectId) => {
    const proj = findProject(projects, projectId);
    if (proj) onOpenProject?.(proj);
  };

  const renderMonth = () => {
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    // Weeks start on Monday.
    const firstDay = (new Date(year, month, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const cells = [];

    for (let i = 0; i < firstDay; i += 1) {
      const d = new Date(year, month, -(firstDay - i - 1));
      cells.push({ date: toYMD(d), day: d.getDate(), faded: true });
    }

    for (let d = 1; d <= daysInMonth; d += 1) {
      cells.push({ date: `${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`, day: d, faded: false });
    }

    while (cells.length < 42) {
      const d = new Date(year, month + 1, cells.length - daysInMonth - firstDay + 1);
      cells.push({ date: toYMD(d), day: d.getDate(), faded: true });
    }

    const todayDow = (new Date().getDay() + 6) % 7;
    // Sized so the whole month fits on one screen without scrolling.
    const cellH = Math.max(76, Math.floor((window.innerHeight - 260) / 6));
    const maxChips = Math.max(2, Math.floor((cellH - 32) / 19));

    return (
      <div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4, marginBottom: 6 }}>
          {MONDAY_NAMES.map((n, i) => (
            <div key={n} style={{ textAlign: 'center', fontSize: 13, fontWeight: 500, color: i === todayDow ? 'var(--blue)' : 'var(--text2)', padding: '4px 0' }}>{n}</div>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4 }}>
          {cells.map(({ date, day, faded }) => {
            const isToday = date === todayYMD();
            const dayEvts = allEvents.filter(e => e.date === date)
              .sort((a, b) => (a.time || '00:00').localeCompare(b.time || '00:00'));
            const shown = dayEvts.length > maxChips ? dayEvts.slice(0, maxChips - 1) : dayEvts;
            const hidden = dayEvts.length - shown.length;

            return (
              <div key={date} onClick={() => { setSelectedDate(date); setSheetDate(date); }} style={{
                height: cellH, background: 'var(--bg2, #f4f5f7)', borderRadius: 12,
                padding: '6px 3px 4px', cursor: 'pointer', overflow: 'hidden',
                opacity: faded ? 0.6 : 1, minWidth: 0,
              }}>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 4 }}>
                  <div style={{
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    minWidth: 26, height: 26, borderRadius: 13, padding: '0 4px',
                    background: isToday ? 'var(--blue)' : 'transparent',
                    fontSize: 14, fontWeight: isToday ? 700 : 500,
                    color: isToday ? '#fff' : 'var(--text)',
                  }}>{day}</div>
                </div>

                {shown.map((ev, i) => {
                  const cfg = EVENT_TYPES[ev.type] || EVENT_TYPES.todo;
                  return (
                    <div key={i} style={{
                      fontSize: 11, lineHeight: '16px', height: 16, padding: '0 4px', borderRadius: 5, marginBottom: 3,
                      background: cfg.colour, color: '#fff', fontWeight: 500,
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    }}>
                      {ev.label}
                    </div>
                  );
                })}
                {hidden > 0 && (
                  <div style={{ fontSize: 10.5, color: 'var(--text3)', textAlign: 'center' }}>+{hidden} more</div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div style={{ padding: narrow ? '16px 8px' : '24px 28px' }}>
      {showTaskModal && (
        <TaskModal
          task={editingTask}
          defaultDate={taskModalDate}
          projects={projects}
          onSave={handleSaveTask}
          onDelete={handleDeleteTask}
          onComplete={handleCompleteTask}
          onClose={closeTaskModal}
        />
      )}

      {/* Calendar header — two rows on mobile */}
      <div style={{ marginBottom: 12 }}>
        {/* Row 1: nav + month label */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button onClick={() => navigate(-1)} style={{ background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8, padding: '5px 10px', cursor: 'pointer', color: 'var(--text)', fontSize: 15 }}>←</button>
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text)' }}>{headerLabel}</div>
            <button onClick={() => navigate(1)} style={{ background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8, padding: '5px 10px', cursor: 'pointer', color: 'var(--text)', fontSize: 15 }}>→</button>
          </div>
          <button onClick={() => openAddTask(selectedDate || todayYMD())}
            className="btn btn-primary btn-sm" style={{ cursor: 'pointer', borderRadius: 99, flexShrink: 0 }}>+ Add</button>
        </div>
        {/* Row 2: Today + view switcher */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button onClick={() => { setCurrentDate(new Date()); setSelectedDate(todayYMD()); }}
            style={{ padding: '5px 12px', border: '1px solid var(--border)', borderRadius: 8, background: 'none', color: 'var(--text2)', fontSize: 12.5, cursor: 'pointer', flexShrink: 0 }}>Today</button>
          <div style={{ display: 'flex', border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden', flex: 1 }}>
            {['Month','Week','Day'].map(v => (
              <button key={v} onClick={() => setView(v.toLowerCase())} style={{
                flex: 1, padding: '6px 0', border: 'none', cursor: 'pointer', fontSize: 13,
                background: view === v.toLowerCase() ? 'var(--blue)' : 'var(--bg2)',
                color: view === v.toLowerCase() ? '#fff' : 'var(--text2)',
                fontWeight: view === v.toLowerCase() ? 600 : 400,
                borderRight: v !== 'Day' ? '1px solid var(--border)' : 'none',
              }}>{v}</button>
            ))}
          </div>
        </div>
      </div>

      {view === 'month' && renderMonth()}
      {view === 'week' && <WeekView currentDate={currentDate} events={allEvents} onDayClick={handleDayClick} selectedDate={selectedDate} />}
      {view === 'day' && <DayView currentDate={currentDate} events={allEvents} onAddTask={openAddTask} onOpenTask={openEditTask} onOpenProject={handleOpenProj} />}

      {selectedDate && view === 'week' && (
        <DayDetail
          dateStr={selectedDate}
          events={allEvents}
          onAddTask={openAddTask}
          onOpenTask={openEditTask}
          onOpenProject={handleOpenProj}
        />
      )}
      {view === 'month' && sheetDate && (
        <div onClick={() => setSheetDate(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 250, display: 'flex', alignItems: narrow ? 'flex-end' : 'center', justifyContent: 'center' }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'var(--bg, #fff)', width: '100%', maxWidth: 520, maxHeight: '78vh', overflowY: 'auto', borderRadius: narrow ? '18px 18px 0 0' : 18, padding: '6px 8px 12px' }}>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button onClick={() => setSheetDate(null)} aria-label="Close" style={{ background: 'none', border: 'none', fontSize: 22, color: 'var(--text2)', cursor: 'pointer', padding: '4px 10px' }}>✕</button>
            </div>
            <DayDetail dateStr={sheetDate} events={allEvents} onAddTask={openAddTask} onOpenTask={openEditTask} onOpenProject={(id) => { setSheetDate(null); handleOpenProj(id); }} />
          </div>
        </div>
      )}
    </div>
  );
}

// Exported for regression testing (see
// src/components/calendar/__tests__/calendar-sort.test.js) - the default
// export above is the connected React component, unchanged.
export { getAOs, projectDisplay, projectAddress, aoAddress, sortProjectsByAddress };

