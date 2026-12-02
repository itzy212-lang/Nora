import { throttled, noticeLinkUnusable } from './lib/public-link-guard.js';
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { openTokenInfo, sealToken } from './lib/notice-token-vault.js';
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='GET')return res.status(405).end();
 if(await throttled(req,res,'notice-short',{perIp:60}))return;
 const slug=String(req.query.slug||'');
 if(!/^[A-Z0-9-]{8,90}$/.test(slug))return res.status(404).end();
 try{
  const sb=createClient(process.env.SUPABASE_URL||process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await sb.from('notice_response_short_links').select('response_token,token_hash,notice_response_links(revoked_at,expires_at,created_at)').eq('slug',slug).maybeSingle();
  if(error||!data?.response_token||noticeLinkUnusable(data.notice_response_links))return res.status(404).end();
  const {token:raw,current}=openTokenInfo(data.response_token);
  if(!raw)return res.status(404).end();
  if(!current){ // upgrade a legacy plain-text row, or one sealed with an older key, the first time it is used
   await sb.from('notice_response_short_links').update({response_token:sealToken(raw)}).eq('slug',slug).then(()=>{},()=>{});
  }
  res.setHeader('Location','/respond/#'+raw); // after the #: not sent to the server, so not in request logs
  return res.status(302).end();
 }catch(e){console.error('short notice link:',e.message);return res.status(500).end();}
}