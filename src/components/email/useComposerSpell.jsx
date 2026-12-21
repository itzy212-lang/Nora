// UK spelling and auto-capitals for the email composer's body editor (a contentEditable).
//  - Misspelt words get a red wavy underline (CSS Custom Highlight API, so the email's own HTML is never touched).
//  - Clicking an underlined word offers suggestions, "Add to dictionary" (saved to the user's account) and "Ignore".
//  - The first letter typed at the start of the email, of a line, or after . ? ! becomes a capital.
// Only the editor the user types in is covered: the signature and the original email preview sit outside it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { findMisspellings, shouldCapitalise, matchCase } from '../../utils/spellcheck';
import { loadSpeller, addUserWord, ignoreWord, ignoredWords } from '../../utils/spellDictionary';

const HIGHLIGHT = 'nora-misspelt';
const supportsHighlights = () => typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined';

function textBeforeCaret(editor) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !editor.contains(sel.anchorNode)) return null;
  const caret = sel.getRangeAt(0);
  let block = caret.startContainer.nodeType === 1 ? caret.startContainer : caret.startContainer.parentElement;
  while (block && block !== editor && !/^(DIV|P|LI|BLOCKQUOTE)$/.test(block.nodeName)) block = block.parentElement;
  if (!block) return null;
  const r = document.createRange();
  r.selectNodeContents(block);
  r.setEnd(caret.startContainer, caret.startOffset);
  const frag = r.cloneContents();
  frag.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  return frag.textContent || '';
}

export function useComposerSpell(editorRef) {
  const [menu, setMenu] = useState(null); // { x, y, word, suggestions, range }
  const spellerRef = useRef(null);
  const misspeltRef = useRef([]); // [{ range, word }]
  const timerRef = useRef(null);

  const runCheck = useCallback(() => {
    const editor = editorRef.current;
    const speller = spellerRef.current;
    if (!editor || !speller || !supportsHighlights()) return;
    const sel = window.getSelection();
    const found = [];
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const text = node.nodeValue || '';
      if (!text.trim()) continue;
      const prev = node.previousSibling;
      const startsSentence = !prev || prev.nodeName === 'BR' || /^(DIV|P|LI)$/.test(prev.nodeName);
      const caretIndex = sel && sel.isCollapsed && sel.anchorNode === node ? sel.anchorOffset : null;
      for (const m of findMisspellings(text, { isCorrect: (w) => speller.correct(w), ignore: ignoredWords, startsSentence, caretIndex })) {
        const range = document.createRange();
        range.setStart(node, m.start);
        range.setEnd(node, m.end);
        found.push({ range, word: m.word });
      }
    }
    misspeltRef.current = found;
    CSS.highlights.set(HIGHLIGHT, new Highlight(...found.map((f) => f.range)));
  }, [editorRef]);

  const scheduleCheck = useCallback(() => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(runCheck, 350);
  }, [runCheck]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return undefined;
    let cancelled = false;
    loadSpeller().then((s) => { if (!cancelled) { spellerRef.current = s; runCheck(); } }).catch(() => { /* no dictionary: no underlines, typing is unaffected */ });

    const onInput = () => { setMenu(null); scheduleCheck(); };

    const onBeforeInput = (e) => {
      if (e.isComposing || e.inputType !== 'insertText' || !/^[a-z]$/.test(e.data || '')) return;
      const before = textBeforeCaret(editor);
      if (before === null || !shouldCapitalise(before)) return;
      e.preventDefault();
      document.execCommand('insertText', false, e.data.toUpperCase());
    };

    const onClick = () => {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount || !sel.isCollapsed || !spellerRef.current) return;
      const hit = misspeltRef.current.find((f) => {
        try { return f.range.isPointInRange(sel.anchorNode, sel.anchorOffset); } catch { return false; }
      });
      if (!hit) { setMenu(null); return; }
      const rect = hit.range.getBoundingClientRect();
      const suggestions = spellerRef.current.suggest(hit.word).slice(0, 5).map((s) => matchCase(s, hit.word));
      setMenu({ x: rect.left, y: rect.bottom + 4, word: hit.word, suggestions, range: hit.range });
    };

    editor.addEventListener('input', onInput);
    editor.addEventListener('beforeinput', onBeforeInput);
    editor.addEventListener('click', onClick);
    // The editor is also filled programmatically (a draft from Nora, a dictation); look at that too.
    const observer = new MutationObserver(scheduleCheck);
    observer.observe(editor, { childList: true, subtree: true, characterData: true });
    return () => {
      cancelled = true;
      clearTimeout(timerRef.current);
      editor.removeEventListener('input', onInput);
      editor.removeEventListener('beforeinput', onBeforeInput);
      editor.removeEventListener('click', onClick);
      observer.disconnect();
      if (supportsHighlights()) CSS.highlights.delete(HIGHLIGHT);
    };
  }, [editorRef, runCheck, scheduleCheck]);

  const replaceWith = (text) => {
    const m = menu;
    setMenu(null);
    if (!m) return;
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(m.range);
    document.execCommand('insertText', false, text);
  };
  const addWord = async () => { const w = menu?.word; setMenu(null); if (w) { await addUserWord(w); runCheck(); } };
  const ignore = () => { const w = menu?.word; setMenu(null); if (w) { ignoreWord(w); runCheck(); } };

  const item = { display: 'block', width: '100%', textAlign: 'left', padding: '6px 12px', border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 13, color: 'var(--text)' };
  const menuElement = menu ? (
    <>
      <div onMouseDown={() => setMenu(null)} style={{ position: 'fixed', inset: 0, zIndex: 1999 }} />
      <div role="menu" style={{ position: 'fixed', left: Math.min(menu.x, window.innerWidth - 220), top: menu.y, zIndex: 2000, minWidth: 180, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.18)', padding: '4px 0' }}>
        {menu.suggestions.length === 0 && <div style={{ ...item, color: 'var(--text3)', cursor: 'default' }}>No suggestions</div>}
        {menu.suggestions.map((s) => (
          <button key={s} type="button" style={{ ...item, fontWeight: 600 }} onMouseDown={(e) => { e.preventDefault(); replaceWith(s); }}>{s}</button>
        ))}
        <div style={{ borderTop: '1px solid var(--border)', margin: '4px 0' }} />
        <button type="button" style={item} onMouseDown={(e) => { e.preventDefault(); addWord(); }}>Add “{menu.word}” to dictionary</button>
        <button type="button" style={item} onMouseDown={(e) => { e.preventDefault(); ignore(); }}>Ignore</button>
      </div>
    </>
  ) : null;

  return menuElement;
}
