// api/verify-extraction.js
// Takes GPT-4o's extraction result + the original file/drawing
// The second reader's job (OpenAI, function extraction_verify in api/lib/model-config.js): mark the first extraction's work — find mistakes and missing items only
// Returns a structured diff: corrections + additions

import { openaiChat, textPart, imagePart, pdfPart, stripFences } from './lib/openai-call.js';
import './lib/log-guard.js';
import formidable from 'formidable';
import fs from 'fs';
import path from 'path';

export const config = { api: { bodyParser: false } };


function fileToBase64(filePath) {
  return fs.readFileSync(filePath).toString('base64');
}

function getMediaType(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.pdf') return 'application/pdf';
  return 'image/jpeg';
}

const VERIFY_PROMPT = (gptExtraction) => `You are a quality checker reviewing an AI extraction. Another AI (GPT-4o) has already extracted a list of scope items from this drawing or document. Your job is NOT to redo the extraction. Your job is to CHECK GPT's work and find only:

1. CORRECTIONS — items GPT got wrong (wrong label, wrong count, wrong description). 
2. ADDITIONS — items GPT missed entirely that are clearly visible in the document.

Do not suggest rewording for style. Do not reformat GPT's correct items. Do not flag things you are uncertain about. Only flag clear, definite mistakes or clear omissions.

GPT's extraction:
${JSON.stringify(gptExtraction, null, 2)}

Return ONLY valid JSON with no markdown in this exact format:
{
  "corrections": [
    {
      "gpt_item_index": 0,
      "gpt_version": "exactly what GPT said for this item (title + description)",
      "claude_version": "what it should be",
      "reason": "brief reason e.g. symbol clearly shows X not Y",
      "changed_field": "title or description or count",
      "gpt_text": "the specific word/phrase GPT got wrong",
      "claude_text": "the correct word/phrase"
    }
  ],
  "additions": [
    {
      "title": "item title",
      "description": "item description",
      "trade": "trade category",
      "reason": "why this was missed e.g. visible in top-right corner of plan"
    }
  ],
  "confidence": "high or medium",
  "notes": "any overall observation worth flagging (optional, keep brief)"
}

If you find no issues, return corrections: [] and additions: [].`;

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const form = formidable({ maxFileSize: 20 * 1024 * 1024 });

  let fields, files;
  try {
    [fields, files] = await form.parse(req);
  } catch (err) {
    return res.status(400).json({ error: 'Failed to parse upload', detail: err.message });
  }

  try {
    const file = Array.isArray(files.file) ? files.file[0] : files.file;
    const gptExtractionRaw = Array.isArray(fields.gpt_extraction)
      ? fields.gpt_extraction[0]
      : fields.gpt_extraction;

    if (!file || !gptExtractionRaw) {
      return res.status(400).json({ error: 'file and gpt_extraction are required' });
    }

    const gptExtraction = JSON.parse(gptExtractionRaw);
    const fileName = file.originalFilename || file.newFilename || 'file';
    const ext = path.extname(fileName).toLowerCase();
    const isPdf = ext === '.pdf';
    const isImage = ['.jpg', '.jpeg', '.png'].includes(ext);

    if (!isPdf && !isImage) {
      // Text-based docs — no vision needed, just pass the text
      return res.status(200).json({ 
        success: true, 
        diff: { corrections: [], additions: [], confidence: 'high', notes: 'Text document — visual verification skipped' }
      });
    }

    const base64Data = fileToBase64(file.filepath);
    const mediaType = getMediaType(fileName);

    const contentParts = isPdf
      ? [textPart(VERIFY_PROMPT(gptExtraction)), pdfPart(fileName, base64Data)]
      : [textPart(VERIFY_PROMPT(gptExtraction)), imagePart(mediaType, base64Data)];

    let rawJson = '';
    try {
      ({ text: rawJson } = await openaiChat('extraction_verify', { content: contentParts, json: true }));
    } catch (e) {
      console.error('[verify-extraction] model call failed:', e.status || e.message);
      return res.status(500).json({ error: 'Verification failed' });
    }
    const clean = stripFences(rawJson);

    let diff;
    try {
      diff = JSON.parse(clean);
    } catch {
      return res.status(500).json({ error: 'Could not parse the verification response' });
    }

    try { fs.unlinkSync(file.filepath); } catch {}

    return res.status(200).json({ success: true, diff });

  } catch (err) {
    console.error('[verify-extraction] error:', err);
    return res.status(500).json({ error: err.message });
  }
}

import { withAiGate } from './lib/ai-gate.js'; // plan check (api/lib/entitlements.js); record-only until ENTITLEMENTS_ENFORCE=1
export default withAiGate('ai_tools', handler);
