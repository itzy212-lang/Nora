import { describe, it, expect } from 'vitest';
import { latestConfirmedDraft, inboxEditorialParts } from '../editorialDraftState.js';
import { draftReplyParts } from '../../components/email/draftReplyMessages.js';
import { computeAssistantMessagesFromResult } from '../../components/chat/projectChatMessageLogic.js';
import { readFileSync } from 'node:fs';
const draft = 'Subject: Boundary status\r\n\r\nHi Alex,\n\nFirst point.\n\n  Second point.\n\nKind regards,';
describe('editorial state through client surfaces', () => {
  it('preserves the full subject and unchanged whitespace when Project Chat renders a draft, then restores it after discussion', () => {
    const r = computeAssistantMessagesFromResult({draft, reply:'', draftOperation:'patch'}, false, 'project');
    expect(r.updatedLastDraft).toBe(draft);
    expect(latestConfirmedDraft([...r.newMessages, {role:'ely',content:'Just discussion.'}])).toBe(draft);
  });
  it('restores the most recent structured draft without promoting an excerpt', () => {
    expect(latestConfirmedDraft([{role:'ely', draft}, {role:'ely', draftOperation:'excerpt', draft:'Hi, example'}])).toBe(draft);
    expect(latestConfirmedDraft([{role:'ely', content:draft}])).toBe('');
    expect(latestConfirmedDraft([{role:'user',content:'<<<DRAFT>>>abc<<<END_DRAFT>>>'}])).toBe('');
  });
  it('uses an explicit archived draft marker but not a plain acknowledgement', () => {
    expect(latestConfirmedDraft([{role:'assistant',content:'Note\n<<<DRAFT>>>\nBody\n<<<END_DRAFT>>>'},{role:'ely',content:'Thanks'}])).toBe('Body');
  });
  for (const operation of ['excerpt','discuss','clarify','failed']) {
    it('does not promote '+operation+' into a sendable draft in any email surface', () => {
      const result = { draftOperation:operation, reply:'Hi Alex,\n\nOnly the requested passage.\n\nKind regards,' };
      expect(inboxEditorialParts(result)).toEqual({reply:result.reply,draft:null,explanation:result.reply});
      expect(draftReplyParts(result, () => ({draft:result.reply}))).toEqual([{kind:'plain',text:result.reply}]);
      const project = computeAssistantMessagesFromResult(result,true,'project');
      expect(project.updatedLastDraft).toBe(undefined);
      expect(project.newMessages[0].draft).toBe(undefined);
    });
  }
  it('retains an authoritative exact amendment and its separate note', () => {
    const r = {draftOperation:'patch',draft,reply:'Check the drawing.'};
    expect(inboxEditorialParts(r)).toEqual({reply:r.reply,draft,explanation:r.reply});
    expect(draftReplyParts(r)).toEqual([{kind:'draft',text:draft},{kind:'note',text:r.reply}]);
  });
  it('wires result operation and previousDraft through the actual router, inbox and composer', () => {
    const src = path => readFileSync(new URL(path, import.meta.url),'utf8');
    expect(src('../../api/elyRouter.js')).toContain('draftOperation: data.draftOperation');
    expect(src('../../components/email/Inbox.jsx')).toContain('context: { previousDraft: safeWorkingDraft }');
    expect(src('../../components/email/Inbox.jsx')).toContain('inboxEditorialParts(data)');
    expect(src('../../components/email/DraftWithEly.jsx')).toContain('previousDraft: latestConfirmedDraft(messages)');
    expect(src('../../components/chat/MainChat.jsx')).toContain('setLastDraft(latestConfirmedDraft(bundle?.messages))');
    expect(src('../../components/chat/ProjectChat.jsx')).toContain('setLastDraft(latestConfirmedDraft(savedActive.messages))');
  });
});
