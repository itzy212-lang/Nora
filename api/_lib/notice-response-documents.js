import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { createHash } from 'node:crypto';
import { sendNoticeEmail } from './notice-response-mail.js';
import { notifyUser } from '../lib/notify.js';
import { noticeResponseNotification } from '../lib/notify-context.js';
import { uploadToOneDrive, saveDocumentRecord } from '../onedrive-helper.js';
import { stampNoticeAcknowledgement } from './notice-signing.js';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const choices = {
 consent: 'Consent to the proposed works',
 consent_soc: 'Consent subject to a Schedule of Condition',
 dissent_agreed: 'Dissent and appointment of an agreed surveyor',
 dissent_own: 'Dissent and appointment of an adjoining owner surveyor',
 section1_agree: 'Agreement to build astride the boundary under Section 1(2)',
 section1_refuse: 'No agreement to build astride the boundary under Section 1(2); Section 1(5) applies'
};
const clean = value => String(value ?? '').replace(/[\r\n\t]/g,' ').slice(0,500);
const surveyorDetails = surveyor => {
 if(!surveyor || typeof surveyor!=='object')return clean(surveyor);
 return [
  surveyor.name,
  surveyor.firm,
  surveyor.address,
  surveyor.email ? 'Email: '+surveyor.email : '',
  surveyor.phone ? 'Telephone: '+surveyor.phone : ''
 ].filter(value=>typeof value==='string'&&value.trim()).map(value=>value.trim()).join('\n');
};
export async function makePdf(title, rows) {
 const doc=await PDFDocument.create();
 let page=doc.addPage([595,842]);
 const font=await doc.embedFont(StandardFonts.Helvetica);
 const bold=await doc.embedFont(StandardFonts.HelveticaBold);
 page.drawText(title,{x:48,y:785,size:18,font:bold,color:rgb(.09,.2,.35)});
 let y=740;
 for(const [label,value] of rows) {
  page.drawText(clean(label),{x:48,y,size:10,font:bold});
  const lines=String(value??'').split(/\r?\n/).flatMap(line=>{
   const words=clean(line).split(' ');
   const result=[];let current='';
   for(const word of words){
    const candidate=current?current+' '+word:word;
    if(font.widthOfTextAtSize(candidate,10)>499&&current){result.push(current);current=word;}
    else current=candidate;
   }
   result.push(current);
   return result;
  });
  for(const line of lines){
   if(y<60){y=740;const next=doc.addPage([595,842]);page=next;}
   page.drawText(line,{x:48,y:y-17,size:10,font});
   y-=16;
  }
  y-=21;
  if(y<60)break;
 }
 return Buffer.from(await doc.save());
}
/** Called only after successful OTP verification. No browser-supplied audit facts. */
export async function finaliseNoticeResponse(sb, submissionId) {
 const {data:record,error}=await sb.from('notice_response_submissions')
  .select('id,link_id,choice,signer_name,signer_email,surveyor,signed_at,email_verified_at,status,audit,notice_response_links(notice_id,user_id,pdf_bucket,pdf_path,original_pdf_sha256,notices(project_id,ao_id))')
  .eq('id',submissionId).single();
 if(error||!record||record.status!=='verified'||!record.email_verified_at)throw Error('Response is not verified');
 const link=record.notice_response_links;
 if(!link?.notices?.project_id)throw Error('Project is missing');
 const projectId=link.notices.project_id;
 const base=projectId+'/notice-responses/'+link.notice_id+'/'+record.id;
 const common=[
  ['Notice ID',link.notice_id],['Project ID',projectId],['Adjoining owner ID',link.notices.ao_id],
  ['Original notice PDF SHA-256',link.original_pdf_sha256],
  ['Response',choices[record.choice]||record.choice],
  ['Signatory',record.signer_name],['Email address',record.signer_email],
  ['Electronic signature',record.signer_name],
  ['Signed at (UTC)',record.signed_at],['Email verified at (UTC)',record.email_verified_at]
 ];
 if(record.surveyor)common.push([record.choice==='dissent_agreed'?'Proposed agreed surveyor':'Appointed surveyor',surveyorDetails(record.surveyor)]);
 const acknowledgement=await makePdf('Party Wall Notice - Response Acknowledgement',common);
 const acknowledgementHash=hash(acknowledgement);
 // 1 Dec 2026: the served notice itself, signed. Only when its acknowledgement page carries the NOTICE_SIGN_HERE /
 // NOTICE_DATE_HERE markers; otherwise (older notices) nothing changes and the summary PDF is all there is.
 let noticeCheck={},signedNotice=null,activeNoticeId=link.notice_id,activeNoticeSha=link.original_pdf_sha256;
 try{
  // Stamp the notice that is actually in force for this owner (latest served archive), not the link's first notice.
  const {data:archives}=await sb.from('notice_response_archives')
   .select('notice_id,pdf_bucket,pdf_path,pdf_sha256,archived_at,notices(status)')
   .eq('link_id',record.link_id).order('archived_at',{ascending:false});
  const current=(archives||[]).find(a=>a.notices?.status==='served'&&a.pdf_path);
  if(current){activeNoticeId=current.notice_id;activeNoticeSha=current.pdf_sha256;}
  const {data:noticeFile}=await sb.storage.from(current?.pdf_bucket||link.pdf_bucket).download(current?.pdf_path||link.pdf_path);
  if(noticeFile){const noticeBytes=Buffer.from(await noticeFile.arrayBuffer());noticeCheck={bytes:noticeBytes.length,lines:[]};
   signedNotice=await stampNoticeAcknowledgement({pdfBytes:noticeBytes,signerName:record.signer_name,signedAt:record.signed_at,debug:noticeCheck,choice:record.choice,surveyor:record.surveyor,signer:{phone:record.audit?.signer_phone||'',email:record.signer_email}});}else noticeCheck={error:'notice file not found'};
 }catch(e){console.error('[notice-response] could not sign the notice acknowledgement page:',e?.message||e);signedNotice=null;noticeCheck={...noticeCheck,error:String(e?.message||e).slice(0,300)};}
 const signedNoticeHash=signedNotice?hash(signedNotice):null;
 const certificate=await makePdf('Electronic Signature Audit Certificate',[
  ['Certificate type','NORA self-generated event record, not a qualified independent timestamp'],
  ['Submission ID',record.id],...common,
  ['Acknowledgement SHA-256',acknowledgementHash],
  ...(signedNoticeHash?[['Signed notice SHA-256',signedNoticeHash],['Signed notice ID',activeNoticeId]]:[]),
  ['Verification method','Six-digit email one-time code'],
  ['Evidence statement','The email verification event was recorded by NORA at the timestamp above.']
 ]);
 const bucket=link.pdf_bucket;
 const aPath=base+'/acknowledgement.pdf',cPath=base+'/audit-certificate.pdf',nPath=base+'/signed-notice.pdf';
 for(const [path,bytes] of [[aPath,acknowledgement],[cPath,certificate],...(signedNotice?[[nPath,signedNotice]]:[])]) {
  const {error:uploadError}=await sb.storage.from(bucket).upload(path,bytes,{
   contentType:'application/pdf',upsert:false
  });
  if(uploadError && !String(uploadError.message).toLowerCase().includes('already exists'))throw uploadError;
 }
 const {data:projectFolders,error:folderError}=await sb.from('projects').select('aos').eq('id',projectId).single();
 if(folderError)throw folderError;
 const ao=(Array.isArray(projectFolders?.aos)?projectFolders.aos:[]).find(a=>
  String(a.id)===String(link.notices.ao_id)||String(a.num)===String(link.notices.ao_id));
 const folderId=ao?.onedrive_folder_id;
 if(!folderId)throw Error('Specific adjoining owner OneDrive folder is not linked');
 const {data:accountUser}=await sb.auth.admin.getUserById(link.user_id);
 if(!accountUser?.user?.email)throw Error('Notice owner account email missing');
 const saved=[];
 for(const [name,bytes,category] of [
  // The summary printout is only filed/sent when there is no signed notice acknowledgement to send instead.
  ...(signedNotice?[]:[['Notice Response - '+record.id+'.pdf',acknowledgement,'notice_response']]),
  ['Notice Response Audit - '+record.id+'.pdf',certificate,'notice_response_audit'],
  ...(signedNotice?[['Signed Notice Acknowledgement - '+record.id+'.pdf',signedNotice,'notice_response']]:[])
 ]){
  const upload=await uploadToOneDrive({userId:accountUser.user.email,folderId,fileName:name,buffer:bytes});
  if(!upload?.item_id)throw Error('Failed to save '+name+' to the adjoining owner OneDrive folder');
  const documentId=await saveDocumentRecord({projectId,aoId:link.notices.ao_id,fileName:name,category,
   mimeType:'application/pdf',oneDriveItemId:upload.item_id,oneDriveUrl:upload.web_url,
   metadata:{notice_id:link.notice_id,submission_id:record.id,notice_sha256:link.original_pdf_sha256}});
  if(!documentId)throw Error('OneDrive file uploaded but NORA document index failed');
  saved.push({name,documentId,oneDriveItemId:upload.item_id,oneDriveUrl:upload.web_url});
 }
 const {error:updateError}=await sb.from('notice_response_submissions').update({
  status:'finalised',acknowledgement_path:aPath,certificate_path:cPath,
  finalised_at:new Date().toISOString(),delivery_status:'pending',
  audit:{...record.audit,original_notice_sha256:link.original_pdf_sha256,signed_against_notice_id:activeNoticeId,signed_against_notice_sha256:activeNoticeSha,signed_notice_check:{stamped:!!signedNotice,...noticeCheck},
   acknowledgement_sha256:acknowledgementHash,certificate_sha256:hash(certificate),
   acknowledgement_path:aPath,certificate_path:cPath,...(signedNotice?{signed_notice_path:nPath,signed_notice_sha256:signedNoticeHash}:{}),onedrive_documents:saved}
 }).eq('id',record.id).eq('status','verified');
 if(updateError)throw updateError;
 return {record,link,acknowledgement,certificate,signedNotice,acknowledgementPath:aPath,certificatePath:cPath,oneDriveDocuments:saved};
}

const htmlEscape=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const firstName=value=>String(value||'').trim().split(/\s+/)[0]||'there';
const outcome=choice=>({
 consent:'Consent',
 consent_soc:'Consent subject to a Schedule of Condition',
 dissent_agreed:'Dissent and appointment of an agreed surveyor',
 dissent_own:'Dissent and appointment of an adjoining owner surveyor',
 section1_agree:'Agreement to build astride the boundary under Section 1(2)',
 section1_refuse:'No agreement to build astride the boundary under Section 1(2)'
})[choice]||choices[choice]||choice;
function nextSteps(choice,surveyorName,forBO=false,aoSurveyorName=''){
 if(forBO){
  if(choice==='consent')return 'No further action is needed from the adjoining owner on this notice.';
  if(choice==='consent_soc')return 'We will be in touch with them to arrange the Schedule of Condition.';
  if(choice==='dissent_agreed')return 'We will be in touch with them to start the process.';
  if(choice==='dissent_own')return 'We will reach out to their surveyor'+(aoSurveyorName?' ('+aoSurveyorName+')':'')+' to start the process.';
  return 'We will be in touch about the next steps.';
 }
 if(choice==='consent')return 'We will let the building owner know.';
 if(choice==='consent_soc'||choice==='dissent_agreed')return surveyorName+' will be in touch shortly to discuss the next steps.';
 if(choice==='dissent_own')return 'Your neighbour’s surveyor will reach out to your surveyor to get the process started.';
 return 'We will notify the relevant parties of your response.';
}
const boOutcomeSentence=choice=>({
 consent:'has consented to the works',
 consent_soc:'has consented subject to a Schedule of Condition',
 dissent_agreed:'has dissented and appointed us as the agreed surveyor',
 dissent_own:'has dissented and appointed their own surveyor',
 section1_agree:'has agreed to the building astride the boundary under Section 1(2)',
 section1_refuse:'has not agreed to the building astride the boundary under Section 1(2)'
})[choice]||'has responded to the notice';
function signatureFromFirm(firm){
 const images=[];let html='<div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#222;line-height:1.5;margin-top:20px">';
 const addImage=(value,cid,width,height)=>{
  if(!value)return;
  const raw=String(value),m=raw.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/i);
  const base64=m?m[2]:raw;
  if(!/^[A-Za-z0-9+/=\s]+$/.test(base64))return;
  images.push({filename:cid+'.'+(m&&m[1]!=='png'?'jpg':'png'),contentType:m&&m[1]!=='png'?'image/jpeg':'image/png',content:base64.replace(/\s/g,''),cid});
  html+='<div style="margin:6px 0"><img src="cid:'+cid+'" style="max-width:'+width+'px;max-height:'+height+'px" /></div>';
 };
 addImage(firm?.signature_b64,'nora-firm-signature',220,60);
 if(firm?.surveyor_name)html+='<strong>'+htmlEscape(firm.surveyor_name)+'</strong><br>';
 if(firm?.qualifications)html+=htmlEscape(firm.qualifications)+'<br>';
 addImage(firm?.logo_base64,'nora-firm-logo',190,52);
 if(firm?.firm_name||firm?.trading_name)html+='<strong>'+htmlEscape(firm.firm_name||firm.trading_name)+'</strong><br>';
 if(firm?.tel)html+='Tel | '+htmlEscape(firm.tel)+'<br>';
 if(firm?.email)html+='Email | '+htmlEscape(firm.email)+'<br>';
 if(firm?.website)html+=htmlEscape(firm.website)+'<br>';
 const address=[firm?.address_line1,firm?.address_line2,firm?.city,firm?.postcode].filter(Boolean).join(', ');
 if(address)html+=htmlEscape(address)+'<br>';
 addImage(firm?.accreditation_b64,'nora-firm-accreditation',260,46);
 return {html:html+'</div>',images};
}
export async function emailFinalisedResponse(sb,result){
 const {record,link,acknowledgement,certificate,signedNotice}=result;
 const projectId=link.notices.project_id;
 const {data:project,error:projectError}=await sb.from('projects')
  .select('bo_1_name,bo_1_email,bo_2_name,bo_2_email,bo_premise_address,aos')
  .eq('id',projectId).maybeSingle();
 if(projectError)throw projectError;
 const ao=(Array.isArray(project?.aos)?project.aos:[]).find(a=>String(a.id)===String(link.notices.ao_id)||String(a.num)===String(link.notices.ao_id));
 const adjoiningAddress=ao?.premise||ao?.premise_address||ao?.property_address||ao?.address||ao?.site_address||'the adjoining property';
 const {data:firm,error:firmError}=await sb.from('firm_settings').select('*').eq('user_id',link.user_id).maybeSingle();
 if(firmError)throw firmError;
 const servingName=firm?.surveyor_name||'Your surveyor';
 const signature=signatureFromFirm(firm);
 const pdfAttachments=[
  ...(signedNotice?[{filename:'signed-notice-acknowledgement.pdf',content:signedNotice.toString('base64')}]:[]),
  ...(signedNotice?[]:[{filename:'signed-notice-response.pdf',content:acknowledgement.toString('base64')}]),
  {filename:'notice-response-confirmation.pdf',content:certificate.toString('base64')}
 ];
 const ownerText=[
  'Dear '+firstName(record.signer_name)+',',
  '',
  'Please find attached your verified, signed party wall notice acknowledgement.',
  '',
  nextSteps(record.choice,servingName),
  '',
  'Kind regards,',
  'Nora'
 ].join('\n');
 const ownerHtml=ownerText.split('\n').map(line=>line?'<div>'+htmlEscape(line)+'</div>':'<div style="height:12px"></div>').join('')+signature.html;
 const ownerDelivery=await sendNoticeEmail({
  userId:link.user_id,to:[record.signer_email],
  subject:'Your verified party wall notice acknowledgement',
  text:ownerText,html:ownerHtml,inlineImages:signature.images,attachments:pdfAttachments
 });
 const boPeople=[{name:project?.bo_1_name,email:project?.bo_1_email},{name:project?.bo_2_name,email:project?.bo_2_email}]
  .filter(p=>typeof p.email==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim()));
 const seen=new Set();let boSent=0;
 for(const person of boPeople){
  const to=person.email.trim().toLowerCase();
  if(seen.has(to))continue;
  seen.add(to);
  const paragraphs=[
   'Hi '+firstName(person.name)+',',
   '',
   'Just to let you know, the adjoining owner of '+adjoiningAddress+' '+boOutcomeSentence(record.choice)+'.',
   '',
   nextSteps(record.choice,servingName,true,record.surveyor?.name||''),
   '',
   'I have attached a copy of the signed notice'+(signedNotice?' acknowledgement':' response')+' and the confirmation certificate for your records.',
   '',
   'Kind regards,',
   'Nora'
  ];
  const html=paragraphs.map(line=>line?'<div>'+htmlEscape(line)+'</div>':'<div style="height:12px"></div>').join('')+signature.html;
  const delivery=await sendNoticeEmail({userId:link.user_id,to:[to],
   subject:'Party wall notice response received: '+(project?.bo_premise_address||'Your property'),
   text:paragraphs.join('\n'),html,inlineImages:signature.images,attachments:pdfAttachments});
  if(delivery.sent)boSent++;
 }
 {const n=noticeResponseNotification({project,ao,outcome:outcome(record.choice)});await notifyUser(sb,link.user_id,{kind:'notice_response',...n,url:'/?project='+encodeURIComponent(projectId)});}
 const {data:user}=await sb.auth.admin.getUserById(link.user_id);
 let surveyorDelivery={sent:false};
 if(user?.user?.email&&user.user.email.toLowerCase()!==record.signer_email.toLowerCase()){
  const surveyorText='An adjoining owner has signed and verified a party wall notice response.\n\nAdjoining owner property: '+adjoiningAddress+'\nResponse: '+outcome(record.choice)+'\n\nCopies of the signed notice and the confirmation certificate are attached, and saved in the project.\n\nKind regards,\nNora';
  surveyorDelivery=await sendNoticeEmail({userId:link.user_id,to:[user.user.email],
   subject:'NORA: Notice response verified - '+adjoiningAddress,
   text:surveyorText,html:surveyorText.split('\n').map(line=>line?'<div>'+htmlEscape(line)+'</div>':'<div style="height:12px"></div>').join('')+signature.html,
   inlineImages:signature.images,attachments:pdfAttachments});
 }
 const boNotified=boPeople.length>0&&boSent===seen.size;
 await sb.from('notice_response_submissions').update({
  delivery_status:ownerDelivery.sent&&(!seen.size||boNotified)?'sent':'partial'
 }).eq('id',record.id);
 return {sent:ownerDelivery.sent&&(!seen.size||boNotified),
  ownerEmailed:ownerDelivery.sent,surveyorNotified:surveyorDelivery.sent,boNotified,boNotificationConfigured:seen.size>0};
}
