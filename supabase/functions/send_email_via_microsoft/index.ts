import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const sb = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });

// VERSION 15 — 2 Dec 2026. A service-role key is recognised by asking Supabase itself (an admin-only call that only a
// genuine service-role key can make), not by comparing text with this function's own copy.
// VERSION 14 — 2 Dec 2026 security review. This function had NO authentication. It now requires either a signed-in
// user whose own id/email IS the user_id being sent for, or Nora's own server (a service-role key, used by the
// cron jobs and other functions). Anything else is refused with 401. Earlier: VERSION 12 (2026-09-12) requires
// user_id and never falls back to "any" account.
console.log("VERSION 15 RUNNING — caller must be the user (or Nora's server)");

async function isServiceRole(token: string): Promise<boolean> {
  const env = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (env && token === env) return true;
  try {
    const part = token.split(".")[1];
    if (!part) return false;
    const payload = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    if (payload.role !== "service_role") return false;
  } catch { return false; }
  try {
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/admin/users?per_page=1`, { headers: { apikey: token, Authorization: `Bearer ${token}` } });
    await r.body?.cancel();
    return r.ok;
  } catch { return false; }
}

async function authorise(req: Request, claimed: string): Promise<{ ok: boolean; ids: string[] }> {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return { ok: false, ids: [] };
  if (await isServiceRole(token)) return { ok: true, ids: [claimed] };
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user) return { ok: false, ids: [] };
  const u = data.user;
  const mine = [u.id, (u.email || "").toLowerCase()].filter(Boolean);
  const c = claimed.toLowerCase();
  if (!mine.some((m) => m.toLowerCase() === c)) return { ok: false, ids: [] };
  return { ok: true, ids: [claimed, ...mine] };
}

async function getValidToken(userId: string): Promise<{ token: string | null; error?: string }> {
  const { data: account, error } = await sb
    .from("email_accounts")
    .select("*")
    .eq("provider", "outlook")
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !account) return { token: null, error: "No Outlook account connected for this user" };
  if (account.reconnect_required) return { token: null, error: "Outlook needs reconnecting" };

  const now = new Date();
  const expires = account.token_expires_at ? new Date(account.token_expires_at) : null;
  if (expires && expires > new Date(now.getTime() + 5 * 60_000)) {
    return { token: account.access_token };
  }

  const res = await fetch(
    `https://login.microsoftonline.com/${Deno.env.get("MICROSOFT_TENANT_ID") ?? "common"}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: Deno.env.get("MICROSOFT_CLIENT_ID") ?? "",
        client_secret: Deno.env.get("MICROSOFT_CLIENT_SECRET") ?? "",
        refresh_token: account.refresh_token,
        grant_type: "refresh_token",
        scope: "offline_access Mail.Read Mail.Send User.Read",
      }),
    }
  );
  const data = await res.json();
  if (!data.access_token) {
    console.error("[send] token refresh failed:", data.error, data.error_description);
    await sb.from("email_accounts").update({
      reconnect_required: true,
      last_token_error: data.error_description || data.error || "refresh failed",
      updated_at: now.toISOString(),
    }).eq("id", account.id);
    return { token: null, error: "Microsoft token refresh failed — please reconnect in Settings" };
  }
  await sb.from("email_accounts").update({
    access_token: data.access_token,
    refresh_token: data.refresh_token || account.refresh_token,
    token_expires_at: new Date(now.getTime() + data.expires_in * 1000).toISOString(),
    reconnect_required: false,
    last_token_error: null,
    updated_at: now.toISOString(),
  }).eq("id", account.id);
  return { token: data.access_token };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const raw = await req.text();
    let parsed: Record<string, unknown> = {};
    try { parsed = JSON.parse(raw || "{}"); } catch { return json({ error: "Invalid JSON" }, 400); }

    const p: Record<string, unknown> =
      parsed.body && typeof parsed.body === "object" && !Array.isArray(parsed.body)
        ? parsed.body as Record<string, unknown>
        : parsed;

    const userId = String(p.user_id || "").trim();
    const to    = String(p.to_email || p.toEmail || p.to || "").trim();
    const cc    = String(p.cc_email || p.ccEmail || p.cc || "").trim() || null;
    const subj  = String(p.subject || "").trim();
    const body  = String(p.body || p.emailBody || p.content || "").trim();
    const replyId = String(p.reply_to_message_id || p.replyToId || "").trim() || null;

    if (!userId) {
      return json({ error: "Missing user_id — cannot determine which account to send from" }, 400);
    }
    const who = await authorise(req, userId);
    if (!who.ok) return json({ error: "Not allowed" }, 401);

    console.log("[send] body_len:", body.length, "replyId:", !!replyId);

    if (!to || !subj || !body) {
      return json({ error: `Missing: ${[!to&&"to_email",!subj&&"subject",!body&&"body"].filter(Boolean).join(", ")}`, keys: Object.keys(p) }, 400);
    }

    const { token, error: tokenError } = await getValidToken(userId);
    if (!token) return json({ error: tokenError || "No valid Microsoft token. Please reconnect in Settings." }, 401);

    const htmlBody = body.includes("<") ? body : body.replace(/\n/g, "<br>");

    const message: Record<string, unknown> = {
      subject: subj,
      body: { contentType: "HTML", content: htmlBody },
      toRecipients: to.split(/[;,]/).map((e) => ({ emailAddress: { address: e.trim() } })).filter((r) => (r.emailAddress as any).address),
    };
    if (cc) message.ccRecipients = cc.split(/[;,]/).map((e) => ({ emailAddress: { address: e.trim() } })).filter((r) => (r.emailAddress as any).address);

    const rawAtts = Array.isArray(p.attachments) ? p.attachments as any[] : [];
    const attachments = rawAtts.map((a) => {
      const bytes = String(a?.base64 || a?.data || a?.contentBytes || "").replace(/^data:[^;]+;base64,/, "");
      return bytes ? { "@odata.type": "#microsoft.graph.fileAttachment", name: a?.name || "file", contentType: a?.type || "application/octet-stream", contentBytes: bytes, ...(a?.isInline && a?.contentId ? { isInline: true, contentId: String(a.contentId) } : {}) } : null;
    }).filter(Boolean);

    if (attachments.length) message.attachments = attachments;

    const sendRes = await fetch("https://graph.microsoft.com/v1.0/me/sendMail", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message, saveToSentItems: true }),
    });

    if (!sendRes.ok) {
      const txt = await sendRes.text();
      let err: any = {};
      try { err = JSON.parse(txt); } catch { err = { raw: txt }; }
      console.error("[send] Graph error", sendRes.status, txt.slice(0, 200));
      return json({ error: `Send failed: ${err?.error?.message || sendRes.status}` }, sendRes.status);
    }

    const { data: acct } = await sb.from("email_accounts").select("email_address,user_id").eq("provider","outlook").eq("user_id", userId).maybeSingle();
    await sb.from("emails").insert({
      subject: subj,
      body,
      is_sent: true,
      is_read: true,
      direction: "outgoing",
      sender_email: acct?.email_address || userId,
      to_email: to,
      cc_emails: cc,
      user_id: acct?.user_id || userId,
      received_at: new Date().toISOString(),
      sent_at: new Date().toISOString(),
    }).then(({ error }) => { if (error) console.warn("[send] DB insert warn:", error.message); });

    // Only the sender's own message can be marked as replied.
    if (replyId) {
      const owners = Array.from(new Set([...who.ids, acct?.user_id].filter(Boolean) as string[]));
      await sb.from("emails").update({ is_replied: true }).eq("id", replyId).in("user_id", owners);
    }

    console.log("[send] OK");
    return json({ ok: true, sent_to: to });

  } catch (e: any) {
    console.error("[send] unhandled:", e?.message);
    return json({ error: e?.message || "Unhandled error" }, 500);
  }
});
