// Live progress for the Nora chat endpoint. When the browser asks for it (stream_status: true) the reply is sent as
// newline-separated JSON: {type:'status', text} lines while the server works, then one {type:'result', data} (or
// {type:'error', status, data}) line. Anything that does not ask gets the ordinary single JSON reply, unchanged.
// reportStatus() can be called from anywhere inside a request and is a no-op when nobody is listening.
import { AsyncLocalStorage } from 'node:async_hooks';

const store = new AsyncLocalStorage();

export function reportStatus(text) {
  const s = store.getStore();
  if (s && text) s.send(String(text));
}

export function withProgress(req, res, handler) {
  if (!req.body?.stream_status) return handler(req, res);
  let streaming = false;
  let ended = false;
  let code = 200;

  const start = () => {
    if (streaming) return;
    streaming = true;
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
  };
  const write = (obj) => { if (!ended) res.write(`${JSON.stringify(obj)}\n`); };
  const finish = (obj) => { write(obj); if (!ended) { ended = true; res.end(); } };

  const origStatus = res.status.bind(res);
  const origJson = res.json.bind(res);
  res.status = (c) => { code = c; if (!streaming) origStatus(c); return res; };
  res.json = (data) => {
    if (!streaming) return origJson(data);
    finish({ type: code >= 400 ? 'error' : 'result', status: code, data });
    return res;
  };

  const send = (text) => { start(); write({ type: 'status', text }); };
  return store.run({ send }, async () => {
    try {
      return await handler(req, res);
    } finally {
      if (streaming && !ended) finish({ type: 'error', status: 500, data: { error: 'The reply ended unexpectedly' } });
    }
  });
}
