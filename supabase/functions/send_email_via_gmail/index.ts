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

// Built 2026-09-17: sends mail for a Gmail-connected account; mirrors send_email_via_microsoft's request/response
// shape. Requires the gmail.send scope (accounts connected before it was added must reconnect).
// 2 Dec 2026 security review: this function had NO authentication. It now requires a signed-in user whose own id
// or email IS the user_id being sent for, or Nora's own server (a service-role key). Anything else gets 401.
// A service-role key is recognised by asking Supabase itself (admin-only call), not by comparing text with this
// function's own copy, which is not always the same string the cron jobs and Nora's server hold.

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

async function refreshGoogleToken(refreshToken: string, userId: string): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: Deno.env.get("VITE_GOOGLE_OAUTH_CLIENT_ID") ?? "",
      client_secret: Deno.env.get("GOOGLE_OAUTH_CLIENT_SECRET") ?? "",
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || "Google token refresh failed");
  }
  await sb.from("user_integrations").update({ gmail_access_token: data.access_token }).eq("user_id", userId);
  return data.access_token;
}

async function getValidToken(userId: string): Promise<{ token: string | null; error?: string }> {
  const { data: integration, error } = await sb
    .from("user_integrations")
    .select("gmail_access_token, gmail_refresh_token")
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !integration?.gmail_refresh_token) {
    return { token: null, error: "No Gmail account connected for this user" };
  }

  // No expires_at is tracked for this token, so refresh proactively whenever a refresh_token is available.
  try {
    const token = await refreshGoogleToken(integration.gmail_refresh_token, userId);
    return { token };
  } catch (err) {
    return { token: integration.gmail_access_token || null, error: integration.gmail_access_token ? undefined : (err as Error).message };
  }
}

function base64UrlEncode(bytes: Uint8Array): string {
  // Chunked: character-by-character concatenation ran out of memory on a 7.5MB attachment (2026-09-17).
  let binary = '';
  const chunkSize = 32768;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunkSize)));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function encodeHeaderWord(value: string): string {
  // RFC 2047 encoded-word for a header containing non-ASCII characters.
  if (/^[\x00-\x7F]*$/.test(value)) return value;
  const bytes = new TextEncoder().encode(value);
  return `=?UTF-8?B?${base64UrlEncode(bytes).replace(/-/g, "+").replace(/_/g, "/")}?=`;
}

function buildMimeMessage(opts: {
  to: string; cc: string | null; subject: string; htmlBody: string;
  attachments: Array<{ name: string; contentType: string; contentBytes: string }>;
}): string {
  const boundary = `nora_${crypto.randomUUID().replace(/-/g, "")}`;
  const headers = [
    `To: ${opts.to}`,
    opts.cc ? `Cc: ${opts.cc}` : null,
    `Subject: ${encodeHeaderWord(opts.subject)}`,
    "MIME-Version: 1.0",
  ].filter(Boolean);

  if (!opts.attachments.length) {
    headers.push('Content-Type: text/html; charset="UTF-8"');
    return [...headers, "", opts.htmlBody].join("\r\n");
  }

  headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
  const parts: string[] = [
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "",
    opts.htmlBody,
  ];
  for (const att of opts.attachments) {
    parts.push(
      `--${boundary}`,
      `Content-Type: ${att.contentType}; name="${att.name}"`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${att.name}"`,
      "",
      att.contentBytes,
    );
  }
  parts.push(`--${boundary}--`);
  return [...headers, "", ...parts].join("\r\n");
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

    if (!userId) return json({ error: "Missing user_id — cannot determine which account to send from" }, 400);
    const who = await authorise(req, userId);
    if (!who.ok) return json({ error: "Not allowed" }, 401);

    console.log("[gmail send] body_len:", body.length, "replyId:", !!replyId);
    if (!to || !subj || !body) {
      return json({ error: `Missing: ${[!to && "to_email", !subj && "subject", !body && "body"].filter(Boolean).join(", ")}`, keys: Object.keys(p) }, 400);
    }

    const { token, error: tokenError } = await getValidToken(userId);
    if (!token) return json({ error: tokenError || "No valid Google token. Please reconnect Gmail in Settings." }, 401);

    const htmlBody = body.includes("<") ? body : body.replace(/\n/g, "<br>");

    const rawAtts = Array.isArray(p.attachments) ? p.attachments as any[] : [];
    const attachments = rawAtts.map((a) => {
      const bytes = String(a?.base64 || a?.data || a?.contentBytes || "").replace(/^data:[^;]+;base64,/, "");
      return bytes ? { name: a?.name || "file", contentType: a?.type || "application/octet-stream", contentBytes: bytes } : null;
    }).filter(Boolean) as Array<{ name: string; contentType: string; contentBytes: string }>;

    const mime = buildMimeMessage({ to, cc, subject: subj, htmlBody, attachments });
    const rawMessage = base64UrlEncode(new TextEncoder().encode(mime));

    const sendRes = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw: rawMessage }),
    });

    if (!sendRes.ok) {
      const txt = await sendRes.text();
      let err: any = {};
      try { err = JSON.parse(txt); } catch { err = { raw: txt }; }
      console.error("[gmail send] Gmail API error", sendRes.status, txt.slice(0, 200));
      return json({ error: `Send failed: ${err?.error?.message || sendRes.status}` }, sendRes.status);
    }

    const { data: userData } = await sb.auth.admin.getUserById(userId);
    const senderEmail = userData?.user?.email || userId;
    await sb.from("emails").insert({
      subject: subj,
      body,
      is_sent: true,
      is_read: true,
      direction: "outgoing",
      sender_email: senderEmail,
      to_email: to,
      cc_emails: cc,
      user_id: userId,
      received_at: new Date().toISOString(),
      sent_at: new Date().toISOString(),
    }).then(({ error }) => { if (error) console.warn("[gmail send] DB insert warn:", error.message); });

    // Only the sender's own message can be marked as replied.
    if (replyId) {
      const owners = Array.from(new Set([...who.ids, senderEmail].filter(Boolean) as string[]));
      await sb.from("emails").update({ is_replied: true }).eq("id", replyId).in("user_id", owners);
    }

    console.log("[gmail send] OK");
    return json({ ok: true, sent_to: to });

  } catch (e: any) {
    console.error("[gmail send] unhandled:", e?.message);
    return json({ error: e?.message || "Unhandled error" }, 500);
  }
});
