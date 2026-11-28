// src/utils/useMyPlan.js
//
// The signed-in user's plan in plain words (api/my-plan.js), for the left-hand menu and the dashboard Wallet card.
// One shared request for every part of the app that asks, and the last answer is remembered on the device, so the
// plan and wallet show at once when a page opens and quietly refresh behind. Returns null only the very first
// time. Refreshes when 'ely:plan-changed' fires.
import { useEffect, useState } from 'react';
import sb from '../supabaseClient';

const KEY = 'nora_my_plan';
let current = null;
let inflight = null;
const listeners = new Set();
try { current = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { current = null; }

// A different person signing in on the same device must never see the last person's plan or wallet.
try { sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') { current = null; try { localStorage.removeItem(KEY); } catch { /* ignore */ } listeners.forEach(fn => fn(null)); } }); } catch { /* ignore */ }

async function refresh() {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const { data: { session } } = await sb.auth.getSession();
      if (!session?.access_token) return;
      const res = await fetch('/api/my-plan', { headers: { Authorization: `Bearer ${session.access_token}` } });
      if (!res.ok) return;
      current = await res.json();
      try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* remembering is a convenience */ }
      listeners.forEach(fn => fn(current));
    } catch { /* the plan label is a convenience; never break the menu */ }
    finally { inflight = null; }
  })();
  return inflight;
}

export default function useMyPlan() {
  const [plan, setPlan] = useState(current);
  useEffect(() => {
    listeners.add(setPlan);
    refresh();
    const again = () => { refresh(); };
    window.addEventListener('ely:plan-changed', again);
    return () => { listeners.delete(setPlan); window.removeEventListener('ely:plan-changed', again); };
  }, []);
  return plan;
}
