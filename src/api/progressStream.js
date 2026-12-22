// Reads the server's live progress reply (see api/lib/progress.js): status lines, then one result or error line.
export async function readProgressReply(res, onStatus) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let last = null;
  const handle = (line) => {
    if (!line.trim()) return;
    let msg; try { msg = JSON.parse(line); } catch { return; }
    if (msg.type === 'status') { try { onStatus?.(msg.text); } catch { /* the screen never breaks the reply */ } }
    else if (msg.type === 'result' || msg.type === 'error') last = msg;
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) { handle(buffer.slice(0, i)); buffer = buffer.slice(i + 1); }
  }
  handle(buffer);
  if (!last) throw new Error('The reply was cut off. Please try again.');
  if (last.type === 'error') throw new Error(last.data?.error || `HTTP ${last.status || 500}`);
  return last.data;
}
