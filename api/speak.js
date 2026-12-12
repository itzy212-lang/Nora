// POST /api/speak { text } -> audio/mpeg. The "Play" (read aloud) voice. Signed-in users only (plan gate 'voice').
// If this is switched off or fails, the app falls back to the phone's own voice, so Play always works.
import './lib/log-guard.js';
import { withAiGate } from './lib/ai-gate.js';
import { ttsConfigFromEnv, synthesize, parseCredentials, describeCredentials } from './lib/tts.js';

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const cfg = ttsConfigFromEnv();
  if (cfg.disabled || !cfg.credentials) return res.status(503).json({ error: 'Voice is not available' });
  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  if (!text.trim()) return res.status(400).json({ error: 'text required' });
  if (!parseCredentials(cfg.credentials)) console.warn('[speak] credential shape:', JSON.stringify(describeCredentials(cfg.credentials))); // shape only, never the value
  try {
    const audio = await synthesize(text, cfg);
    if (!audio.length) return res.status(502).json({ error: 'No audio' });
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(audio);
  } catch (e) {
    console.warn('[speak] failed:', e?.message || 'unknown', 'status', e?.status || 'unknown'); // reason and status only, never the credentials
    return res.status(502).json({ error: 'Voice unavailable' });
  }
}

export default withAiGate('voice', handler);
