import './lib/log-guard.js';
import {createClient} from '@supabase/supabase-js';
import {createHash} from 'node:crypto';
const sha=s=>createHash('sha256').update(s).digest('hex');
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
 try{
  const auth=/^Bearer (.+)$/i.exec(req.headers.authorization||'');
  if(!auth)return res.status(401).json({error:'Sign in required'});
  const sb=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY);
  const {data:{user}}=await sb.auth.getUser(auth[1]);
  if(!user)return res.status(401).json({error:'Invalid session'});
  const {noticeId,token,pdfB64,stagedPath}=req.body||{};
  const staged=typeof stagedPath==='string'&&stagedPath?stagedPath:null;
  if(typeof noticeId!=='string'||typeof token!=='string'||!/^[A-Za-z0-9_-]{32}$/.test(token)||
     (staged?false:(typeof pdfB64!=='string'||pdfB64.length>4500000)))
   return res.status(400).json({error:'Invalid or oversized notice PDF'});
  const {data:link}=await sb.from('notice_response_links').select('id,notice_id,user_id,pdf_path,notices(project_id,ao_id)').eq('user_id',user.id).eq('token_hash',sha(token)).is('revoked_at',null).maybeSingle();
  const {data:notice}=await sb.from('notices').select('id,user_id,project_id,ao_id,status')
   .eq('id',noticeId).eq('user_id',user.id).maybeSingle();
  if(!link||!notice||link.notices?.project_id!==notice.project_id||link.notices?.ao_id!==notice.ao_id)return res.status(403).json({error:'Notice access denied'});
  const {data:archived}=await sb.from('notice_response_archives').select('notice_id').eq('notice_id',noticeId).maybeSingle();
  if(archived)return res.status(409).json({error:'Original served notice is already archived'});
  let bytes;
  if(staged){
   // The PDF was uploaded straight to storage (too big for a request body). Only a file this notice's own upload URL made is accepted.
   if(!staged.startsWith(notice.project_id+'/served-notices/staging/'+noticeId+'-')||staged.includes('..'))return res.status(400).json({error:'Invalid staged file'});
   const {data:blob,error:dlError}=await sb.storage.from('documents').download(staged);
   if(dlError||!blob)return res.status(400).json({error:'Uploaded notice PDF not found'});
   bytes=Buffer.from(await blob.arrayBuffer());
  }else bytes=Buffer.from(pdfB64,'base64');
  if(bytes.length<20||bytes.subarray(0,5).toString()!=='%PDF-')return res.status(400).json({error:'Invalid PDF'});
  const path=notice.project_id+'/served-notices/'+noticeId+'.pdf';
  let uploadError=null;
  if(staged){
   // Move rather than copy-and-delete: the staged file simply becomes the archived one.
   const {error:moveError}=await sb.storage.from('documents').move(staged,path);
   if(moveError)({error:uploadError}=await sb.storage.from('documents').upload(path,bytes,{contentType:'application/pdf',upsert:false}));
  }else({error:uploadError}=await sb.storage.from('documents').upload(path,bytes,{contentType:'application/pdf',upsert:false}));
  if(uploadError)throw uploadError;
  const {error:archiveError}=await sb.from('notice_response_archives').insert({notice_id:noticeId,link_id:link.id,pdf_bucket:'documents',pdf_path:path,pdf_sha256:sha(bytes),pdf_bytes:bytes.length});
  if(archiveError)throw archiveError;
  // Keep the first served notice as the immutable audit reference for signed responses.
  if(!link.pdf_path){
   const {error:linkError}=await sb.from('notice_response_links').update({pdf_bucket:'documents',pdf_path:path,original_pdf_sha256:sha(bytes),original_pdf_bytes:bytes.length}).eq('id',link.id).is('pdf_path',null);
   if(linkError)throw linkError;
  }
  const {error:servedError}=await sb.from('notices').update({status:'served'})
    .eq('id',noticeId).eq('user_id',user.id).in('status',['draft','prepared']);
  if(servedError)throw servedError;
  // The permanent QR token belongs to the AO, while each finalisation may
  // create a new notice row. Point it at the archived, finalised notice.
  const {data:verified,error:verifiedError}=await sb.from('notice_response_submissions')
    .select('id').eq('link_id',link.id).in('status',['verified','finalised']).limit(1);
  if(verifiedError)throw verifiedError;
  if(!verified?.length){
    const {error:relinkError}=await sb.from('notice_response_links')
      .update({notice_id:noticeId}).eq('id',link.id).eq('user_id',user.id);
    if(relinkError)throw relinkError;
  }
  return res.status(200).json({success:true,noticeId,pdfSha256:sha(bytes)});
 }catch(error){console.error('notice-activate:',error.message);return res.status(500).json({error:'Could not archive original served notice'});}
}
