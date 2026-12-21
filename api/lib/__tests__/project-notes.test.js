import { describe, it, expect, vi } from 'vitest';
import { parseNoteCommand, saveProjectNote, forgetLastNote } from '../project-notes.js';

describe('parseNoteCommand', () => {
  it.each([
    ['Remember that Susan Singh has lasting power of attorney', 'Susan Singh has lasting power of attorney'],
    ['remember this: her number is 07700 900123', 'her number is 07700 900123'],
    ['I want you to remember this. The BO email is a@b.com', 'The BO email is a@b.com'],
    ['Please remember that the fence belongs to number 7', 'the fence belongs to number 7'],
    ['Note that she is away until 4 January', 'she is away until 4 January'],
    ['Make a note: access only after 5pm', 'access only after 5pm'],
    ['Nora, remember that the key is with the neighbour', 'the key is with the neighbour'],
  ])('saves %s', (prompt, text) => {
    expect(parseNoteCommand(prompt)).toEqual({ kind: 'remember', text: text });
  });
  it('asks what to remember when nothing follows', () => {
    expect(parseNoteCommand('Remember this')).toEqual({ kind: 'remember_empty' });
  });
  it('recognises forget', () => {
    expect(parseNoteCommand('forget that note')).toEqual({ kind: 'forget' });
    expect(parseNoteCommand('Delete the last note')).toEqual({ kind: 'forget' });
  });
  it.each([
    'Do you remember what she said about the fence?',
    'What was the note about the fence?',
    'Note the wording of clause 4 and reply to her',
    'Remember that she is away, then draft a reply confirming Tuesday',
    'Draft a reply and remember to be polite',
    'Remember what we agreed?',
  ])('leaves %s to the AI', (prompt) => {
    expect(parseNoteCommand(prompt)).toBeNull();
  });
});

describe('saveProjectNote / forgetLastNote', () => {
  it('files the note word for word with the date, with no AI call besides the embedding', async () => {
    let row;
    const sb = { from: () => ({ insert: (r) => { row = r; return { select: () => ({ single: async () => ({ data: { id: 'n1' }, error: null }) }) }; } }) };
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ data: [{ embedding: [0.1] }] }) }));
    const out = await saveProjectNote({ sb, projectId: 'p1', userId: 'u1', text: 'Susan Singh has LPA', openaiKey: 'k', fetchImpl });
    expect(out.id).toBe('n1');
    expect(row.source_type).toBe('user_note');
    expect(row.project_id).toBe('p1');
    expect(row.content).toContain('Susan Singh has LPA');
    expect(row.content).toMatch(/Note from the user \(\d{2} \w{3} \d{4}\)/);
    expect(row.embedding).toEqual([0.1]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('saves even when the embedding fails', async () => {
    let row;
    const sb = { from: () => ({ insert: (r) => { row = r; return { select: () => ({ single: async () => ({ data: { id: 'n2' }, error: null }) }) }; } }) };
    await saveProjectNote({ sb, projectId: 'p1', userId: 'u1', text: 'x', openaiKey: 'k', fetchImpl: async () => { throw new Error('down'); } });
    expect(row.embedding).toBeUndefined();
  });
  it('forget removes only the signed-in user\'s latest note', async () => {
    const deleted = [];
    const sb = { from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [
        { id: 'a', summary: 'Note from the user (21 Dec 2026): other user note', metadata: { saved_by: 'someone-else' } },
        { id: 'b', summary: 'Note from the user (21 Dec 2026): mine', metadata: { saved_by: 'u1' } },
      ] }) }) }) }) }),
      delete: () => ({ eq: async (_c, id) => { deleted.push(id); return { error: null }; } }),
    }) };
    expect(await forgetLastNote({ sb, projectId: 'p1', userId: 'u1' })).toBe('mine');
    expect(deleted).toEqual(['b']);
  });
});

import { matchAoForNote, noteContent, listProjectNotes } from '../project-notes.js';

describe('notes tagged to an adjoining owner', () => {
  const aos = [
    { id: 'a1', name: 'Susan Singh', premise: '5 Kingsley Road, London E17 4AU' },
    { id: 'a2', name: 'Ahad Raheem', premise: '7 Kingsley Road, London E17 4AU' },
  ];
  it('matches exactly one owner by full name', () => {
    expect(matchAoForNote('Susan Singh has lasting power of attorney', aos)?.ao_id).toBe('a1');
  });
  it('matches by street address', () => {
    expect(matchAoForNote('Access at 7 Kingsley Road is via the side gate', aos)?.ao_id).toBe('a2');
  });
  it('stays at project level when none or several match', () => {
    expect(matchAoForNote('Remember the scaffold licence is due', aos)).toBeNull();
    expect(matchAoForNote('Susan Singh and Ahad Raheem both agreed', aos)).toBeNull();
  });
  it('puts the owner in what Nora reads', () => {
    expect(noteContent({ text: 'x', day: '21 Dec 2026', aoLabel: 'Susan Singh' })).toBe('Note from the user (21 Dec 2026) about Susan Singh: x');
  });
  it('lists notes with their text and owner tag', async () => {
    const rows = [{ id: '1', summary: 'Note from the user (01 Dec 2026) about Bob: hello', metadata: { ao_id: 'a1', ao_label: 'Bob' }, created_at: 'now' }];
    const q = { select: () => q, eq: () => q, order: () => q, limit: () => Promise.resolve({ data: rows, error: null }) };
    const out = await listProjectNotes({ sb: { from: () => q }, projectId: 'p' });
    expect(out[0]).toMatchObject({ text: 'hello', ao_id: 'a1', ao_label: 'Bob' });
  });
});
