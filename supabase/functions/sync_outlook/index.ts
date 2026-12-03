import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// VERSION 64 — 2 Dec 2026 security review:
//  - Caller check: only a service-role key (the 5-minute cron) or a signed-in user can run this. A signed-in user syncs
//    only their own mailbox. Before, the public anon key was enough to start a sync of every account.
//  - Linking mail to projects is now confined to the mailbox owner: a thread is inherited only from that user's own
//    mail, and a sender is matched only against that user's own projects. Before, both looked across every user.
//
// VERSION 63 — 28 Nov 2026: the call that asks Nora to index a new email (/api/embed) now says which user's mailbox
//    it is for (service key + x-nora-user), so the plan check on that endpoint applies to the right account.
// VERSION 62 — 27 Nov 2026: sender rules (table blocked_senders) have an action: 'block' drops the mail before anything
//    is saved; 'others' saves it but files it under Others. Outlook's own "Other" tab is also saved with is_other = true.
//    Others mail is kept for reading only: no embedding, no project linking, no attachments download, no push, no draft.
//  (The same rules live in api/lib/email-filters.js for the Gmail sync; keep the two in step.)
// VERSION 60 — fixed 2026-09-09: thread inheritance requires the subject to look like a reply or forward.
console.log("VERSION 64 RUNNING — caller check + owner-confined linking");

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
);

const ATTACHMENT_BUCKET = "email-attachments";
const MS_CLIENT_ID     = Deno.env.get("MICROSOFT_CLIENT_ID") ?? "";
const MS_CLIENT_SECRET = Deno.env.get("MICROSOFT_CLIENT_SECRET") ?? "";
const MS_TENANT_ID     = Deno.env.get("MICROSOFT_TENANT_ID") ?? "common";
const APP_BASE_URL = Deno.env.get("APP_BASE_URL") ?? "https://nora-d9wy.vercel.app";

// Shared-mailbox domains can never be blocked as a whole domain (same list as api/lib/email-filters.js).
const PUBLIC_MAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "hotmail.co.uk", "live.com", "live.co.uk",
  "msn.com", "yahoo.com", "yahoo.co.uk", "ymail.com", "icloud.com", "me.com", "mac.com", "aol.com",
  "btinternet.com", "sky.com", "talktalk.net", "virginmedia.com", "proton.me", "protonmail.com", "gmx.com",
]);

type SenderRule = { kind: string; value: string; action?: string };

function domainOf(address: string): string {
  const a = String(address || "").trim().toLowerCase();
  const at = a.lastIndexOf("@");
  return at > -1 ? a.slice(at + 1) : "";
}

function hasRule(rows: SenderRule[], senderAddress: string, action: string): boolean {
  const addr = String(senderAddress || "").trim().toLowerCase();
  if (!addr || !rows.length) return false;
  const dom = domainOf(addr);
  return rows.some((r) => {
    if ((r.action || "block") !== action) return false;
    const v = String(r.value || "").trim().toLowerCase();
    if (!v) return false;
    if (r.kind === "email") return v === addr;
    if (r.kind === "domain") return !!dom && !PUBLIC_MAIL_DOMAINS.has(dom) && (dom === v || dom.endsWith("." + v));
    return false;
  });
}
const isBlockedSender = (rows: SenderRule[], addr: string) => hasRule(rows, addr, "block");
const isRoutedToOthers = (rows: SenderRule[], addr: string) => hasRule(rows, addr, "others");

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

// A service-role key is recognised by asking Supabase itself (admin-only call), not by comparing text with this
// function's own copy, which is not always the same string the cron job holds.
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

function graphId(value: string) {
  return encodeURIComponent(value || "");
}

function base64ToUint8Array(base64: string) {
  const binary = atob(base64);
  const bytes  = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function recipientsToText(list: any[]): string {
  return (list || []).map((r: any) => r?.emailAddress?.address).filter(Boolean).join("; ");
}

function recipientsToJson(list: any[]): { name: string; email: string }[] {
  return (list || [])
    .map((r: any) => ({ name: r?.emailAddress?.name || "", email: r?.emailAddress?.address || "" }))
    .filter((r: any) => r.email);
}

async function refreshToken(account: any) {
  const now = new Date();
  const expires = account.token_expires_at ? new Date(account.token_expires_at) : null;
  const threshold = new Date(now.getTime() + 10 * 60 * 1000);
  if (expires && expires > threshold) return { token: account.access_token, refreshed: false };
  if (!MS_CLIENT_ID || !MS_CLIENT_SECRET) {
    await supabase.from("email_accounts").update({ reconnect_required: true, last_token_error: "Missing MS credentials", updated_at: now.toISOString() }).eq("id", account.id);
    return { token: null };
  }
  const res = await fetch(`https://login.microsoftonline.com/${MS_TENANT_ID}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: MS_CLIENT_ID, client_secret: MS_CLIENT_SECRET, refresh_token: account.refresh_token, grant_type: "refresh_token", scope: "offline_access Mail.Read Mail.Send User.Read" }),
  });
  const data = await res.json();
  if (!data.access_token) {
    await supabase.from("email_accounts").update({ reconnect_required: true, last_token_error: data.error_description || "Token refresh failed", updated_at: now.toISOString() }).eq("id", account.id);
    return { token: null };
  }
  const newExpiry = new Date(now.getTime() + data.expires_in * 1000);
  await supabase.from("email_accounts").update({ access_token: data.access_token, refresh_token: data.refresh_token || account.refresh_token, token_expires_at: newExpiry.toISOString(), reconnect_required: false, last_token_error: null, updated_at: now.toISOString() }).eq("id", account.id);
  return { token: data.access_token, refreshed: true };
}

async function handleAttachments(account: any, token: string, email: any, emailId: string) {
  const metaRes = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${graphId(email.id)}/attachments`, { headers: { Authorization: `Bearer ${token}` } });
  if (!metaRes.ok) return { found: 0, saved: 0 };
  const meta = await metaRes.json();
  const attachments = (meta.value || []).filter((att: any) => att.id && att.name && att.size > 0 && !att.isInline && (!att["@odata.type"] || att["@odata.type"].includes("fileAttachment")));
  let saved = 0;
  for (const att of attachments) {
    try {
      const fullRes = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${graphId(email.id)}/attachments/${graphId(att.id)}`, { headers: { Authorization: `Bearer ${token}` } });
      const full = await fullRes.json();
      let bytes: Uint8Array | ArrayBuffer | null = null;
      if (full.contentBytes) { bytes = base64ToUint8Array(full.contentBytes); }
      else { const fileRes = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${graphId(email.id)}/attachments/${graphId(att.id)}/$value`, { headers: { Authorization: `Bearer ${token}` } }); if (fileRes.ok) bytes = await fileRes.arrayBuffer(); }
      if (!bytes) continue;
      const path = `${account.user_id}/${email.id}/${att.id}_${att.name}`;
      await supabase.storage.from(ATTACHMENT_BUCKET).upload(path, bytes, { contentType: att.contentType || "application/octet-stream", upsert: true });
      await supabase.from("email_attachments").upsert({ email_external_id: email.id, email_id: emailId, attachment_external_id: att.id, filename: att.name, content_type: att.contentType || "application/octet-stream", size_bytes: att.size || null, storage_path: path, thread_id: email.conversationId || null }, { onConflict: "attachment_external_id" });
      saved++;
    } catch (err) { console.error("ATTACHMENT ERROR (non-fatal):", err); }
  }
  return { found: attachments.length, saved };
}

// Thread inheritance requires the subject to look like a genuine reply or forward (Re:/Fwd:/FW:, any casing,
// allowing repeated prefixes) before trusting a thread_id match at all.
function looksLikeReplyOrForward(subject: string): boolean {
  return /^\s*(re|fw|fwd)\s*:/i.test(subject || "");
}

// Only this user's own mail can lend its project to a new message.
async function inheritThreadProject(threadId: string, emailId: string, subject: string, userId: string): Promise<string | null> {
  if (!threadId || !userId) return null;
  if (!looksLikeReplyOrForward(subject)) return null;
  try {
    const { data } = await supabase.from("emails").select("project_id").eq("user_id", userId).eq("thread_id", threadId).not("project_id", "is", null).limit(1).maybeSingle();
    if (!data?.project_id) return null;
    await supabase.from("emails").update({ project_id: data.project_id, link_status: "auto_linked", project_match_confidence: 95, project_match_source: "thread_inherited" }).eq("id", emailId);
    return data.project_id;
  } catch (err) { console.warn("Thread inherit failed:", err); return null; }
}

// Only this user's own projects are considered.
async function matchByPartyEmail(senderEmail: string, emailId: string, userId: string): Promise<string | null> {
  if (!senderEmail || !userId) return null;
  const email = senderEmail.toLowerCase().trim();
  try {
    const { data: boMatches } = await supabase.from("projects").select("id").eq("user_id", userId).or(`bo_1_email.ilike.${email},bo_2_email.ilike.${email}`).limit(2);
    if (boMatches?.length === 1) {
      await supabase.from("emails").update({ project_id: boMatches[0].id, link_status: "auto_linked", project_match_confidence: 92, project_match_source: "bo_email_match" }).eq("id", emailId);
      return boMatches[0].id;
    }
    const { data: allProjects } = await supabase.from("projects").select("id, aos").eq("user_id", userId).not("aos", "eq", "[]").limit(200);
    const aoMatches: string[] = [];
    for (const project of (allProjects || [])) {
      const aos = Array.isArray(project.aos) ? project.aos : [];
      const matched = aos.some((ao: any) => {
        const aoEmail = (ao.email || "").toLowerCase().trim();
        const aoEmail2 = (ao.email2 || "").toLowerCase().trim();
        return (aoEmail && aoEmail === email) || (aoEmail2 && aoEmail2 === email);
      });
      if (matched) aoMatches.push(project.id);
    }
    if (aoMatches.length === 1) {
      await supabase.from("emails").update({ project_id: aoMatches[0], link_status: "auto_linked", project_match_confidence: 88, project_match_source: "ao_email_match" }).eq("id", emailId);
      return aoMatches[0];
    }
    return null;
  } catch (err) { console.warn("Party email match failed:", err); return null; }
}

async function embedEmail(emailId: string, userId: string) {
  try {
    // Says whose mailbox this is, so the plan check on /api/embed applies to that user (service key = this function).
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const auth: Record<string, string> = key && userId ? { Authorization: `Bearer ${key}`, "x-nora-user": String(userId) } : {};
    await fetch(`${APP_BASE_URL}/api/embed`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ action: "embed_record", record_id: emailId, table: "emails" }),
    });
  } catch (err) {
    console.warn("EMBED ERROR (non-fatal):", err);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  // Who is calling? Nora's own cron (service role) syncs every account; a signed-in user syncs only their own.
  const bearer = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!bearer) return jsonResponse({ error: "Not allowed" }, 401);
  let onlyUser: string | null = null;
  if (!(await isServiceRole(bearer))) {
    const { data: au, error: ae } = await supabase.auth.getUser(bearer);
    if (ae || !au?.user) return jsonResponse({ error: "Not allowed" }, 401);
    onlyUser = au.user.id;
  }

  let accountQuery = supabase.from("email_accounts").select("*").eq("provider", "outlook");
  if (onlyUser) accountQuery = accountQuery.eq("user_id", onlyUser);
  const { data: accounts } = await accountQuery;
  let processed = 0, skipped = 0, failed = 0, attachmentsFound = 0, attachmentsSaved = 0, threadLinked = 0, partyLinked = 0, embedded = 0, blocked = 0, others = 0;

  for (const account of accounts || []) {
    const { token } = await refreshToken(account);
    if (!token) continue;

    // Sender rules this user has saved (block / others). If the lookup fails, sync as normal.
    let senderRules: SenderRule[] = [];
    try {
      const { data: br } = await supabase.from("blocked_senders").select("kind, value, action").eq("user_id", account.user_id);
      senderRules = br || [];
    } catch (err) { console.warn("blocked_senders lookup failed (non-fatal):", err); }

    const lastSync = account.last_synced_at ? new Date(account.last_synced_at) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const filterDate = new Date(lastSync.getTime() - 2 * 60 * 1000);
    const filterStr = filterDate.toISOString();

    const url = "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages" +
      "?$top=50" + `&$filter=receivedDateTime ge ${filterStr}` +
      "&$select=id,conversationId,subject,from,sender,toRecipients,ccRecipients,bccRecipients,replyTo,body,bodyPreview,receivedDateTime,sentDateTime,isRead,hasAttachments,inferenceClassification" +
      "&$orderby=receivedDateTime desc";

    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json();
    if (!res.ok) { console.error("GRAPH API ERROR:", data?.error?.code || res.status); failed++; continue; }

    const emails = data.value || [];
    console.log(`Account ${account.id}: ${emails.length} inbox emails since ${filterStr}`);

    let anyFailedThisAccount = false;
    let earliestFailedReceivedAt: Date | null = null;

    for (const email of emails) {
      try {
        const senderEmail = email.from?.emailAddress?.address || "";
        const senderName  = email.from?.emailAddress?.name || "";
        const toEmailsText = recipientsToText(email.toRecipients);
        const ccEmailsText = recipientsToText(email.ccRecipients);
        const bccEmailsText = recipientsToText(email.bccRecipients);
        const replyToEmailsText = recipientsToText(email.replyTo);
        const toEmailsJson = recipientsToJson(email.toRecipients);
        const rawRecipients = { from: { name: senderName, email: senderEmail }, to: recipientsToJson(email.toRecipients), cc: recipientsToJson(email.ccRecipients), bcc: recipientsToJson(email.bccRecipients), reply_to: recipientsToJson(email.replyTo) };
        const direction = senderEmail.toLowerCase() === (account.email_address || "").toLowerCase() ? "outgoing" : "incoming";

        // Junk-sender block: dropped before anything is saved (never for your own sent mail).
        if (direction === "incoming" && isBlockedSender(senderRules, senderEmail)) { blocked++; continue; }
        const isOther = direction === "incoming" && (String(email.inferenceClassification || "").toLowerCase() === "other" || isRoutedToOthers(senderRules, senderEmail));

        const { data: existing } = await supabase.from("emails").select("id").eq("external_id", email.id).maybeSingle();
        if (existing) { skipped++; continue; }

        const { data: inserted, error: insertErr } = await supabase.from("emails").insert({
          user_id: account.user_id, provider: "outlook",
          external_id: email.id, thread_id: email.conversationId || null,
          subject: email.subject || "(No subject)",
          sender_email: senderEmail, sender_name: senderName,
          to_email: toEmailsText, to_emails: toEmailsJson,
          cc_emails: ccEmailsText || null, bcc_emails: bccEmailsText || null,
          reply_to_emails: replyToEmailsText || null, raw_recipients: rawRecipients,
          body: email.body?.content || null, body_preview: email.bodyPreview || null,
          received_at: email.receivedDateTime || null, sent_at: email.sentDateTime || null,
          is_read: email.isRead || false, direction,
          is_other: isOther,
        }).select("id").single();

        if (insertErr) {
          console.error("INSERT FAILED:", insertErr.message);
          failed++;
          anyFailedThisAccount = true;
          const receivedAt = email.receivedDateTime ? new Date(email.receivedDateTime) : null;
          if (receivedAt && (!earliestFailedReceivedAt || receivedAt < earliestFailedReceivedAt)) {
            earliestFailedReceivedAt = receivedAt;
          }
          continue;
        }
        processed++;

        // Others folder: saved for reading, nothing else is done with it.
        if (isOther) { others++; continue; }

        if (inserted?.id) {
          embedEmail(inserted.id, account.user_id).then(() => { embedded++; }).catch(() => {});
        }

        let linked = false;
        if (email.conversationId && inserted?.id) {
          const inherited = await inheritThreadProject(email.conversationId, inserted.id, email.subject || "", account.user_id);
          if (inherited) { threadLinked++; linked = true; }
        }
        if (!linked && inserted?.id && senderEmail) {
          const partyMatch = await matchByPartyEmail(senderEmail, inserted.id, account.user_id);
          if (partyMatch) { partyLinked++; }
        }
        if (email.hasAttachments && inserted?.id) {
          try {
            const r = await handleAttachments(account, token, email, inserted.id);
            attachmentsFound += r.found; attachmentsSaved += r.saved;
          } catch (e) { console.error("ATTACHMENT ERROR:", e); }
        }
      } catch (err) { console.error("EMAIL ERROR:", err); failed++; }
    }

    const nextSyncedAt = (anyFailedThisAccount && earliestFailedReceivedAt)
      ? new Date(earliestFailedReceivedAt.getTime() - 60 * 1000).toISOString()
      : new Date().toISOString();
    await supabase.from("email_accounts").update({ last_synced_at: nextSyncedAt, updated_at: new Date().toISOString() }).eq("id", account.id);
  }

  try {
    // The auto-link pass runs with this function's own authority; a signed-in user's sync stays within that user.
    await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/auto-link-emails`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${onlyUser ? bearer : (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "")}`,
      },
      body: "{}",
    });
  } catch (err) {
    console.warn("auto-link-emails trigger failed (non-fatal):", err);
  }

  console.log("SYNC COMPLETE v64 — new:", processed, "others:", others, "blocked:", blocked, "skipped:", skipped, "failed:", failed, "embedded:", embedded);
  return jsonResponse({ ok: true, version: 64, newEmails: processed, others, blocked, skippedEmails: skipped, failedEmails: failed, attachmentsFound, attachmentsSaved, threadLinked, partyLinked });
});
