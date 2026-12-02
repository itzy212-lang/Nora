import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// VERSION 7 — 2 Dec 2026:
//  - No more hard-coded personal addresses. "Your own addresses" (never used to match a mail to a project) are now worked
//    out per mailbox owner: their sign-in email, their connected mailboxes, and every address they have sent mail from.
//  - A service-role key is recognised by asking Supabase itself, not by comparing text with this function's own copy.
// VERSION 6 — 2 Dec 2026 security review: needs Nora's server (service role) or a signed-in user (own data only).
// VERSION 5 — 27 Nov 2026: address keywords / project refs matched as whole words; Others mail never auto-linked.
// VERSION 4 — 2026-09-09: a thread match is only trusted when the subject starts with Re:/Fwd:/FW:.

function norm(s: unknown): string { return String(s||'').toLowerCase().trim(); }
function looksLikeReplyOrForward(subject: string): boolean { return /^\s*(re|fw|fwd)\s*:/i.test(subject || ''); }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Whole-phrase match: the phrase must not be glued to other letters/digits on either side.
function containsWhole(text: string, phrase: string): boolean {
  const p = norm(phrase);
  if (!p) return false;
  const esc = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(^|[^a-z0-9])' + esc + '([^a-z0-9]|$)', 'i').test(text);
}

function extractKeywords(addr: string): string[] {
  const n = norm(addr).replace(/[,.]/g,' ').replace(/\s+/g,' ').trim();
  const parts = n.split(' ').filter((p:string)=>p.length>1);
  const kw:string[]=[];
  if(parts.length>=3) kw.push(parts.slice(0,3).join(' '));
  if(parts.length>=2) kw.push(parts.slice(0,2).join(' '));
  const pc=n.match(/[a-z]{1,2}\d{1,2}\s*\d[a-z]{2}/i);
  if(pc) kw.push(pc[0].replace(/\s+/g,'').toLowerCase());
  return kw.filter(Boolean);
}

function getAddrs(email: Record<string,unknown>): string[] {
  const out=new Set<string>();
  const add=(v:unknown)=>{
    if(!v) return;
    if(typeof v==='string'){v.split(/[,;]/).forEach((e:string)=>{const n2=norm(e.trim());if(n2.includes('@'))out.add(n2);});}
    else if(Array.isArray(v)){v.forEach((item:unknown)=>{const s=(item as Record<string,unknown>)?.address||(item as Record<string,unknown>)?.email||item;if(typeof s==='string')add(s);});}
  };
  add(email.sender_email);add(email.to_email);add(email.to_emails);add(email.cc_emails);add(email.raw_recipients);
  return [...out];
}

const H = {'Content-Type':'application/json'};
const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: H });

async function isServiceRole(token: string, url: string, envKey: string): Promise<boolean> {
  if (envKey && token === envKey) return true;
  try {
    const part = token.split('.')[1];
    if (!part) return false;
    const payload = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    if (payload.role !== 'service_role') return false;
  } catch { return false; }
  try {
    const r = await fetch(`${url}/auth/v1/admin/users?per_page=1`, { headers: { apikey: token, Authorization: `Bearer ${token}` } });
    await r.body?.cancel();
    return r.ok;
  } catch { return false; }
}

Deno.serve(async (req: Request) => {
  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceKey) return reply({error:'Server not configured'},500);
    const sb = createClient(supabaseUrl, serviceKey);

    // ── Who is calling? ──
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    if (!token) return reply({error:'Not allowed'},401);
    let scopeUuid: string | null = null;   // null = Nora's own server, all users
    let scopeEmail: string | null = null;
    if (!(await isServiceRole(token, supabaseUrl, serviceKey))) {
      const { data: au, error: ae } = await sb.auth.getUser(token);
      if (ae || !au?.user) return reply({error:'Not allowed'},401);
      scopeUuid = au.user.id;
      scopeEmail = norm(au.user.email);
    }

    let backfill=false;
    try{const b=await req.json();backfill=b?.backfill===true;}catch{}
    const limit=backfill?500:100;

    // uuid <-> email, so a project's owner (uuid) can be matched to emails.user_id (stored as email or uuid)
    const uuidToEmail = new Map<string,string>();
    const emailToUuid = new Map<string,string>();
    if (scopeUuid) { if (scopeEmail) { uuidToEmail.set(scopeUuid, scopeEmail); emailToUuid.set(scopeEmail, scopeUuid); } }
    else {
      for (let page = 1; page <= 50; page++) {
        const { data: lu, error: le } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
        if (le || !lu?.users?.length) break;
        for (const u of lu.users) if (u.email) { uuidToEmail.set(u.id, norm(u.email)); emailToUuid.set(norm(u.email), u.id); }
        if (lu.users.length < 1000) break;
      }
    }

    let pq = sb.from('projects').select('id,ref,user_id,bo_premise_address,bo_1_email,bo_2_email,bos_email,aos');
    if (scopeUuid) pq = pq.eq('user_id', scopeUuid);
    const {data:projects,error:pe}=await pq;
    if(pe) return reply({error:'Projects lookup failed'},500);

    const index=(projects||[]).map((p:Record<string,unknown>)=>{
      const emails=new Set<string>();
      const kws:string[]=[];
      for(const e of [p.bo_1_email,p.bo_2_email,p.bos_email] as string[]){
        const n2=norm(e);if(n2.includes('@'))emails.add(n2);
      }
      const aos=Array.isArray(p.aos)?p.aos as Record<string,unknown>[]:[];
      for(const ao of aos){
        for(const e of [ao.email,ao.email2,ao.surv_email] as string[]){
          const n2=norm(e);if(n2.includes('@'))emails.add(n2);
        }
        const addr=(ao.premise||ao.reg_addr||ao.address||'') as string;
        if(addr)kws.push(...extractKeywords(addr));
      }
      if(p.bo_premise_address)kws.push(...extractKeywords(p.bo_premise_address as string));
      const uid = norm(p.user_id);
      const owners = new Set<string>([uid]);
      const oe = uuidToEmail.get(String(p.user_id)); if (oe) owners.add(oe);
      return{id:p.id as string,ref:norm(p.ref as string),emails,owners,kws:[...new Set(kws)].filter(k=>k.length>4)};
    });
    const projOwners = new Map<string,Set<string>>(index.map(p=>[p.id,p.owners]));

    const ownerKeys = scopeUuid ? [scopeUuid, scopeEmail].filter(Boolean) as string[] : null;
    let lq = sb.from('emails').select('thread_id,project_id').not('project_id','is',null).not('thread_id','is',null);
    if (ownerKeys) lq = lq.in('user_id', ownerKeys);
    const{data:linked}=await lq;
    const threads:Record<string,string>={};
    for(const e of(linked||[]) as Record<string,string>[])if(e.thread_id)threads[e.thread_id]=e.project_id;

    let uq = sb.from('emails')
      .select('id,user_id,subject,sender_email,to_email,to_emails,cc_emails,raw_recipients,body_preview,thread_id')
      .is('project_id',null).eq('is_other',false).not('user_id','is',null);
    if (ownerKeys) uq = uq.in('user_id', ownerKeys);
    const{data:unlinked,error:ue}=await uq.order('received_at',{ascending:false}).limit(limit);
    if(ue) return reply({error:'Emails lookup failed'},500);

    // The mailbox owner's own addresses: never used to decide which project a mail belongs to.
    const selfCache = new Map<string,Set<string>>();
    async function selfAddresses(ownerKey: string): Promise<Set<string>> {
      const hit = selfCache.get(ownerKey); if (hit) return hit;
      const s = new Set<string>();
      const uuid = UUID_RE.test(ownerKey) ? ownerKey : (emailToUuid.get(ownerKey) || '');
      const mail = ownerKey.includes('@') ? ownerKey : (uuidToEmail.get(ownerKey) || '');
      if (mail) s.add(mail);
      const keys = [uuid, mail].filter(Boolean);
      if (keys.length) {
        const { data: accts } = await sb.from('email_accounts').select('email_address').in('user_id', keys);
        for (const a of accts || []) if (a.email_address) s.add(norm(a.email_address));
        const { data: sent } = await sb.from('emails').select('sender_email').in('user_id', keys).eq('direction','outgoing').order('received_at',{ascending:false}).limit(300);
        for (const r of sent || []) if (r.sender_email && String(r.sender_email).includes('@')) s.add(norm(r.sender_email));
      }
      selfCache.set(ownerKey, s);
      return s;
    }

    let linkedCount=0,skipped=0;
    const results:unknown[]=[];

    for(const email of(unlinked||[]) as Record<string,unknown>[]){
      const owner = norm(email.user_id);
      const mine = index.filter(p => p.owners.has(owner));   // only this user's own projects
      const self = await selfAddresses(owner);
      const addrs=getAddrs(email).filter(a=>!self.has(a));
      const text=(norm(email.subject as string)+' '+norm(email.body_preview as string));
      const tid=(email.thread_id||'') as string;
      let match:{project_id:string;source:string;confidence:number}|null=null;

      if(!match&&tid&&threads[tid]&&projOwners.get(threads[tid])?.has(owner)&&looksLikeReplyOrForward(email.subject as string))match={project_id:threads[tid],source:'thread_inherited',confidence:0.98};
      if(!match)for(const p of mine){if(p.ref.length>4&&containsWhole(text,p.ref)){match={project_id:p.id,source:'ref_match',confidence:0.97};break;}}
      if(!match)for(const p of mine){for(const a of addrs){if(p.emails.has(a)){match={project_id:p.id,source:'email_address_match',confidence:0.92};break;}}if(match)break;}
      if(!match)for(const p of mine){for(const k of p.kws){if(k.length>5&&containsWhole(text,k)){match={project_id:p.id,source:'address_keyword_match',confidence:0.75};break;}}if(match)break;}

      if(!match){skipped++;continue;}

      const{error:ue2}=await sb.from('emails').update({
        project_id:match.project_id,link_status:'auto_linked',
        project_match_source:match.source,project_match_confidence:match.confidence,
        linked_by:'auto_link_v2',linked_at:new Date().toISOString(),
      }).eq('id',email.id as string);

      if(ue2){skipped++;continue;}
      if(tid)threads[tid]=match.project_id;
      linkedCount++;
      results.push({id:email.id,project_id:match.project_id,source:match.source});
    }

    return reply({status:'done',linked:linkedCount,skipped,processed:(unlinked||[]).length,sample:results.slice(0,10)});

  }catch(err:unknown){
    console.error('[auto-link-emails]',err instanceof Error?err.message:String(err));
    return reply({error:'Unhandled error'},500);
  }
});
