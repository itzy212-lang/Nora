import { describe, it, expect, beforeEach } from 'vitest';
import { markPendingReply, readPendingReply, clearPendingReply } from '../../hooks/usePendingReply.js';

beforeEach(() => {
  const store = {};
  globalThis.sessionStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  };
});

describe('pending chat reply marker', () => {
  it('remembers which session is waiting', () => {
    markPendingReply('project_chat.p1', 'sess-1');
    expect(readPendingReply('project_chat.p1').sessionId).toBe('sess-1');
  });
  it('is per chat', () => {
    markPendingReply('project_chat.p1', 'sess-1');
    expect(readPendingReply('project_chat.p2')).toBeNull();
  });
  it('clears', () => {
    markPendingReply('k', 's');
    clearPendingReply('k');
    expect(readPendingReply('k')).toBeNull();
  });
  it('ignores missing ids and broken storage', () => {
    markPendingReply(null, 's');
    markPendingReply('k', null);
    expect(readPendingReply('k')).toBeNull();
    globalThis.sessionStorage.getItem = () => '{bad';
    expect(readPendingReply('k')).toBeNull();
  });
});
