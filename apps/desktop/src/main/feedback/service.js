const crypto=require('node:crypto');
const {validateDraft,safeContext,publicReceipt}=require('./model');
const config=require('./config');
const DAY=86400000;
const SAFE_PROVIDERS=new Set(['vixsrc','vidsrc','vidlink','111movies','vidnest','vidsrc-ir','cinesrc','aniembed','anilink']);
function createFeedbackService({store,version,device,fetchImpl=fetch,enabled=config.productionEnabled,now=Date.now}) {
  let state=store.read(), inFlight=null;
  const sessionKey=crypto.randomUUID();
  state.previousSession=state.session?.state==='active'?{at:state.session.at,area:state.session.area,state:'interrupted'}:state.previousSession;
  state.session={at:now(),area:'Home',state:'active'};store.save(state);
  const commit=()=>store.save(state);
  const response=()=>({draft:state.draft?{...state.draft,frozen:!!state.draft.frozen,privateBody:undefined,parentToken:undefined}:null,
    receipts:state.receipts.map(publicReceipt),available:enabled});
  function event(area,code,provider) {
    const value={sessionKey,at:now(),area:safeContext({area}).area,event:'state',code:/^[A-Z][A-Z0-9_]{0,63}$/.test(code)&&!/(TOKEN|SECRET|PASSWORD|AUTHORIZATION|API_KEY|COOKIE)/.test(code)?code:'UNAVAILABLE'};
    if (SAFE_PROVIDERS.has(provider))value.provider=provider;
    state.events=[...state.events.filter(e=>e.at>now()-DAY),value].slice(-120);
    state.session={at:now(),area:value.area,state:'active'};commit();
  }
  function preview() {
    const draft=state.draft;if(!draft)return null;
    const diagnostics={schema:1,capturedAt:now(),app:{version,platform:'windows',device},context:draft.context,
      events:state.events.filter(e=>e.at>now()-DAY && e.area===draft.area && (draft.includePrevious || e.sessionKey===sessionKey)).slice(-40).map(({sessionKey,...safe})=>safe),
      ...(draft.includePrevious&&state.previousSession?{previousSession:state.previousSession}:{})};
    return {severity:draft.severity,included:!!draft.includeDiagnostics,diagnostics};
  }
  function begin(context) {
    if(!state.draft)state.draft={...validateDraft({type:'problem',area:safeContext(context).area,includeDiagnostics:true}),context:safeContext(context),screenshot:null};
    commit();return response();
  }
  function saveDraft(input) {
    if(!state.draft)begin({area:input?.area});
    if(state.draft.frozen)throw Error('FROZEN');
    const next=validateDraft(input);
    if(next.type==='followup'&&!state.draft.parentId)throw Error('INVALID');
    state.draft={...state.draft,...next};commit();return response();
  }
  function screenshot(base64) {
    if(!state.draft || state.draft.frozen)throw Error('FROZEN');
    if(base64!==null && (typeof base64!=='string'||base64.length>960000||!base64.startsWith('/9j/')))throw Error('INVALID');
    state.draft.screenshot=base64;commit();return response();
  }
  function followup(id) {
    if(state.draft)throw Error('DRAFT_EXISTS');
    const parent=state.receipts.find(r=>r.feedbackId===id);if(!parent)throw Error('INVALID_REFERENCE');
    state.draft={...validateDraft({type:'followup',area:parent.area,subject:'More information',includeDiagnostics:false}),
      context:safeContext({area:parent.area}),parentId:parent.feedbackId,parentToken:parent.followupToken,screenshot:null};
    commit();return response();
  }
  async function sendOnce() {
    if(!enabled)throw Error('NOT_READY');
    const draft=state.draft;if(!draft)throw Error('INVALID');
    if(!draft.subject.trim()||!draft.message.trim()||(draft.type==='idea'&&!draft.usefulness.trim()))throw Error('REQUIRED');
    if(draft.replyEmail && !/^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]+$/.test(draft.replyEmail))throw Error('INVALID');
    if(!draft.frozen){
      const body={schema:1,clientId:state.clientId,requestId:crypto.randomUUID(),submittedAt:now(),type:draft.type,area:draft.area,
        subject:draft.subject,message:draft.message,version,platform:'windows',
        ...(draft.type==='problem'?{severity:draft.severity}:{}),...(draft.type==='idea'?{usefulness:draft.usefulness}:{}),
        ...(draft.replyEmail?{replyEmail:draft.replyEmail}:{}),...(draft.parentId?{parentId:draft.parentId,followupToken:draft.parentToken}:{}),
        ...(draft.includeDiagnostics?{diagnostics:preview().diagnostics}:{}),...(draft.screenshot?{screenshot:draft.screenshot}:{})};
      if(JSON.stringify(body.diagnostics||{}).length>48000)throw Error('INVALID');
      draft.privateBody=JSON.stringify(body);draft.frozen=true;
    }
    // Every attempt must durably preserve its frozen identity before any network work.
    commit();
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
    try {
      const res=await fetchImpl(config.endpoint,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},
        body:draft.privateBody,signal:controller.signal,redirect:'error',credentials:'omit'});
      let raw='';const reader=res.body?.getReader();
      if(reader){let count=0;const decoder=new TextDecoder();try{while(true){const part=await reader.read();if(part.done)break;count+=part.value.byteLength;if(count>4096)throw Error('UNCONFIRMED');raw+=decoder.decode(part.value,{stream:true});}raw+=decoder.decode();}finally{await reader.cancel().catch(()=>{});}}
      let result;try{result=JSON.parse(raw);}catch{throw Error('UNCONFIRMED');}
      if(!res.ok)throw Error(result.error==='expired'?'EXPIRED':result.error==='rate_limited'?'RATE_LIMITED':'UNCONFIRMED');
      if(result.accepted!==true||!/^ORN-FB-[A-F0-9]{24}$/.test(result.feedbackId)||!/^[a-f0-9]{64}$/.test(result.followupToken))throw Error('UNCONFIRMED');
      const receipt={feedbackId:result.feedbackId,followupToken:result.followupToken,at:now(),type:draft.type,area:draft.area,
        subject:draft.subject,message:draft.message,usefulness:draft.usefulness,severity:draft.type==='problem'?draft.severity:undefined,
        parentId:draft.parentId,diagnosticsIncluded:draft.includeDiagnostics,screenshotIncluded:!!draft.screenshot};
      const previous=state;
      state={...state,receipts:[receipt,...state.receipts.filter(r=>r.feedbackId!==receipt.feedbackId)].slice(0,50),draft:null};
      try{commit();}catch(error){state=previous;throw error;}
      try{event(receipt.area,'FEEDBACK_SENT');}catch{}
      return {...response(),sent:publicReceipt(receipt)};
    }catch(error){event(draft.area,'FEEDBACK_SEND_UNCONFIRMED');throw Error(['RATE_LIMITED','EXPIRED','UNCONFIRMED'].includes(error.message)?error.message:'UNCONFIRMED');}
    finally{clearTimeout(timer);}
  }
  function send(){if(inFlight)return inFlight;inFlight=sendOnce().finally(()=>{inFlight=null;});return inFlight;}
  function discard(){if(inFlight)throw Error('BUSY');state.draft=null;commit();return response();}
  function stop(){state.session={...state.session,at:now(),state:'closed'};commit();}
  return {get:response,begin,saveDraft,screenshot,followup,preview,event,send,discard,stop};
}
module.exports={createFeedbackService};
