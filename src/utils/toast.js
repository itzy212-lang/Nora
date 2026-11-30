// A tiny "something happened" message at the bottom of the screen (e.g. "Copied"). Plain DOM, so it works from anywhere.
export function showToast(text, ms = 1600) {
  try {
    const old = document.getElementById('nora-toast');
    if (old) old.remove();
    const el = document.createElement('div');
    el.id = 'nora-toast';
    el.textContent = text;
    el.style.cssText = 'position:fixed;left:50%;bottom:92px;transform:translateX(-50%);background:#111827;color:#fff;padding:9px 18px;border-radius:99px;font-size:13.5px;font-weight:600;z-index:100000;box-shadow:0 6px 20px rgba(0,0,0,.3);pointer-events:none;opacity:0;transition:opacity .15s';
    document.body.appendChild(el);
    requestAnimationFrame(() => { el.style.opacity = '1'; });
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 200); }, ms);
  } catch { /* purely cosmetic */ }
}
