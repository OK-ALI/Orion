const AREAS = Object.freeze(['Home','Discovery','Search','Movies','TV','Anime','Media Details','Player','Downloads','Library','Orion Connect','Account','Settings','Update','Music Planet','Other']);
const TYPES = Object.freeze(['problem','idea','general','followup']);
const text = (value,max) => typeof value === 'string' && value.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) ? value.trim() : null;
function validateDraft(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k=>!['type','area','subject','message','usefulness','severity','replyEmail','includeDiagnostics','includePrevious'].includes(k))) throw Error('INVALID');
  if (!TYPES.includes(input.type) || !AREAS.includes(input.area)) throw Error('INVALID');
  const draft={type:input.type,area:input.area};
  for(const [key,max] of [['subject',120],['message',6000],['usefulness',3000],['replyEmail',254]]) {
    const value=text(input[key] ?? '',max);if(value === null)throw Error('INVALID');draft[key]=value;
  }
  if (/[\r\n]/.test(draft.subject))throw Error('INVALID');
  if (/[\r\n]/.test(draft.replyEmail))throw Error('INVALID');
  draft.severity=['Minor','Annoying','Blocking'].includes(input.severity)?input.severity:'Minor';
  draft.includeDiagnostics=draft.type==='problem' && input.includeDiagnostics===true;
  draft.includePrevious=draft.includeDiagnostics && input.includePrevious===true;
  return draft;
}
function safeContext(input={}) {
  return {area:AREAS.includes(input.area)?input.area:'Other',online:input.online===true,
    profile:['quality','balanced','efficiency','automatic'].includes(input.profile)?input.profile:'automatic',reducedMotion:input.reducedMotion===true};
}
function publicReceipt(receipt) {
  const {feedbackId,at,type,area,subject,message,usefulness,severity,parentId,diagnosticsIncluded,screenshotIncluded}=receipt;
  return {feedbackId,at,type,area,subject,message,usefulness,severity,parentId,diagnosticsIncluded,screenshotIncluded};
}
module.exports={AREAS,TYPES,validateDraft,safeContext,publicReceipt};
