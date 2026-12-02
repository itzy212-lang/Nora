import { describe, it, expect } from 'vitest';
import { sanitise } from '../../client-diagnostic.js';

describe('client-diagnostic sanitise', () => {
  it('keeps numbers, booleans and short identifier strings', () => {
    expect(sanitise({ draftLen: 120, wasRecording: true, engine: 'whisper', source: 'header_button' }))
      .toEqual({ draftLen: 120, wasRecording: true, engine: 'whisper', source: 'header_button' });
  });

  it('drops free text, URLs, names, addresses and email addresses', () => {
    const out = sanitise({
      note: 'Dear Mr Smith, 12 High Street',
      url: 'https://notices.example.co.uk/respond/abcdefghijklmnopqrstuvwxyz123456',
      who: 'jane@example.com',
      path: '/respond/abcdefghijklmnopqrstuvwxyz123456',
      fine: 3,
    });
    expect(out).toEqual({ fine: 3 });
  });

  it('keeps device memory counters from the nested mem object', () => {
    expect(sanitise({ mem: { usedJSHeapMB: 220, totalJSHeapMB: 250 } })).toEqual({ mem: { usedJSHeapMB: 220, totalJSHeapMB: 250 } });
  });

  it('collapses crash trail entries so button text cannot carry names', () => {
    const out = sanitise({ prev: { state: 'visible', heapMB: 200, trail: ['10:00:01 diag: mic_tapped', '10:00:02 tap: John Smith - 4 Oak Road', 'something else'] } });
    expect(out.prev.trail).toEqual(['diag:mic_tapped', 'tap', 'other']);
    expect(JSON.stringify(out)).not.toContain('Smith');
  });

  it('ignores invalid field names and caps the number of fields', () => {
    const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => ['f' + i, i]));
    many['bad key!'] = 1;
    const out = sanitise(many);
    expect(Object.keys(out).length).toBeLessThanOrEqual(30);
    expect(out['bad key!']).toBeUndefined();
  });
});
