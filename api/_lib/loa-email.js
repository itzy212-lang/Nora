import { createClient } from '@supabase/supabase-js';
import { sendNoticeEmail } from './notice-response-mail.js';

import { buildFirmSignatureHTML } from '../../src/utils/emailSignature.js';
import { escapeHtml } from '../../src/utils/formatters.js';
import { identityFromFirm, onBehalfLine } from '../lib/surveyor-identity.js';
export function renderNoraEmail(text,firm){
 if(!firm)throw Error('Configured firm signature unavailable');
 const inlineImages=[];
 const signature=buildFirmSignatureHTML(firm);
 // The sign-off names this subscriber's own surveyor (firm settings), never a fixed person. Any existing Nora sign-off
 // in the text (whoever it names) is replaced so it appears once.
 const onBehalf=onBehalfLine(identityFromFirm(firm));
 const html=escapeHtml(String(text||'').trim().replace(/(?:\n\s*)*Kind regards,?\s*\n\s*Nora(?:[ \t]+on behalf of [^\n]+|\s*\n\s*On behalf of [^\n]+|\s*\n\s*[^\n@]+)?(?:\s*\n\s*[^\s@]+@[^\s@\n]+)?\s*$/i,'').trim()+'\n\nKind regards,\nNora\n'+onBehalf).replace(/\n/g,'<br>')+'<br><br>'+signature;
 return {html,inlineImages};
}
export async function configuredNoraEmail(sb,userId,text){
 const {data:firm,error}=await sb.from('firm_settings').select('*').eq('user_id',userId).maybeSingle();
 if(error)throw error;
 const {html,inlineImages}=renderNoraEmail(text,firm);
 return {html,attachments:inlineImages.map(a=>({name:a.filename,type:a.contentType,base64:a.content,isInline:true,contentId:a.cid}))};
}
export async function sendLOAEmail({userId,to,subject,text,attachments=[]}){
 const sb=createClient(process.env.SUPABASE_URL||process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:firm,error}=await sb.from('firm_settings').select('surveyor_name,qualifications,firm_name,trading_name,email,tel,address_line1,address_line2,city,postcode,website,signature_b64,logo_base64,accreditation_b64').eq('user_id',userId).maybeSingle();
 if(error)throw error;
 const {html,inlineImages}=renderNoraEmail(text,firm);
 return sendNoticeEmail({userId,to,subject,html,attachments,inlineImages});
}
