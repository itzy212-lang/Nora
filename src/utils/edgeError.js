// The Supabase client reports every failed edge-function call as the generic "Edge Function returned a non-2xx status
// code", and keeps the function's real reply (for example "Send failed: <reason from Outlook>") inside error.context.
// This reads it out so the person, and anyone helping them, sees the actual reason. Same for every user and provider.
export async function edgeErrorMessage(error, data, fallback = 'Unknown error') {
  if (data?.error) return String(data.error);
  const ctx = error?.context;
  try {
    if (ctx && typeof ctx.json === 'function') {
      const body = await ctx.clone().json();
      if (body?.error) return String(body.error);
      if (body?.message) return String(body.message);
    }
  } catch { /* the reply was not JSON: fall through */ }
  try {
    if (ctx && typeof ctx.text === 'function') {
      const text = (await ctx.clone().text()).trim();
      if (text) return text.slice(0, 300);
    }
  } catch { /* nothing readable */ }
  return error?.message || fallback;
}
