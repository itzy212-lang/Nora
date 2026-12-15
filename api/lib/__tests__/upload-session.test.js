import { describe, it, expect } from 'vitest';
import { isAllowedUploadUrl, parseRange, UPLOAD_PIECE_BYTES } from '../upload-session.js';

describe('upload session helpers', () => {
  it('only allows the providers\' own https addresses', () => {
    expect(isAllowedUploadUrl('https://squareone.sharepoint.com/_api/v2.0/drives/b!x/items/y/uploadSession?guid=1')).toBe(true);
    expect(isAllowedUploadUrl('https://www.googleapis.com/upload/drive/v3/files?upload_id=abc')).toBe(true);
    expect(isAllowedUploadUrl('http://www.googleapis.com/upload')).toBe(false);
    expect(isAllowedUploadUrl('https://evil.example.com/x')).toBe(false);
    expect(isAllowedUploadUrl('https://googleapis.com.evil.example.com/x')).toBe(false);
    expect(isAllowedUploadUrl('not a url')).toBe(false);
  });
  it('builds a Content-Range and rejects bad ranges', () => {
    expect(parseRange(0, 10, 4).header).toBe('bytes 0-3/10');
    expect(parseRange(4, 10, 6).header).toBe('bytes 4-9/10');
    expect(parseRange(4, 10, 7)).toBe(null);
    expect(parseRange(-1, 10, 1)).toBe(null);
    expect(parseRange(0, 10, 0)).toBe(null);
  });
  it('uses a piece size both providers accept', () => {
    expect(UPLOAD_PIECE_BYTES % (320 * 1024)).toBe(0);
    expect(UPLOAD_PIECE_BYTES % (256 * 1024)).toBe(0);
    expect(Math.ceil(UPLOAD_PIECE_BYTES * 4 / 3)).toBeLessThan(4.5 * 1024 * 1024);
  });
});
