import { useEffect,useRef,useState } from 'react';
import FeedbackDialog from './FeedbackDialog';
import OrionGuideModal from '../../components/common/OrionGuideModal';
import { FEEDBACK_AREAS,TYPE_LABELS,distinctReportText } from './feedbackPresentation';
import './feedback.css';
const errors={ENCRYPTION_UNAVAILABLE:'Secure storage is unavailable. Your report has not been sent.',STORAGE_UNAVAILABLE:'Orion could not read or save Feedback securely. Your existing data has been preserved.',
  REQUIRED:'Add a title, message and, for an idea, how it would help.',INVALID:'Check the report fields and screenshot.',FROZEN:'This report is waiting for confirmation. Retry it without changing its contents.',
  DRAFT_EXISTS:'Finish or discard the current draft before adding a follow-up.',NOT_READY:'Feedback is not available yet. Your draft is saved.',RATE_LIMITED:'You have reached the sending limit. Your draft is saved; try again later.',
  EXPIRED:'This unconfirmed report is too old to retry. Copy its text before discarding it.',UNCONFIRMED:'Delivery could not be confirmed. Your draft is saved. Retry uses the same report so it is not emailed twice.'};
function ReportContent({report}){return <><h2>{report.subject}</h2>{distinctReportText(report.subject,report.message)&&<p className="feedback-message">{report.message}</p>}
  {report.usefulness&&distinctReportText(report.message,report.usefulness)&&<><h3>How it helps</h3><p className="feedback-message">{report.usefulness}</p></>}
  {report.severity&&<p>Severity: {report.severity}</p>}
  <p>Diagnostics: {report.diagnosticsIncluded?'Included':'Not included'} · Screenshot: {report.screenshotIncluded?'Included':'Not included'}</p></>;}
export default function FeedbackPage({onBack,initialError}){
  const [state,setState]=useState(null),[error,setError]=useState(initialError||''),[busy,setBusy]=useState(false),[mode,setMode]=useState('form'),[receipt,setReceipt]=useState(null),[preview,setPreview]=useState(null),[discard,setDiscard]=useState(false),[copied,setCopied]=useState(false),[showGuide,setShowGuide]=useState(false);
  const serial=useRef(Promise.resolve()),latest=useRef(null),alive=useRef(true),sending=useRef(false);
  useEffect(()=>{alive.current=true;window.electron?.feedbackState?.().then(result=>{if(!alive.current)return;if(result.ok){setState(result.data);latest.current=result.data.draft;}else setError(result.error);});return()=>{alive.current=false;};},[]);
  function apply(result){if(!alive.current)return result;if(result?.ok){setState(result.data);latest.current=result.data.draft;setError('');}else setError(result?.error||'UNCONFIRMED');return result;}
  function change(patch){
    if(!latest.current||latest.current.frozen)return;
    const next={...latest.current,...patch};latest.current=next;setState(value=>({...value,draft:next}));
    const input=Object.fromEntries(['type','area','subject','message','usefulness','severity','replyEmail','includeDiagnostics','includePrevious'].map(key=>[key,next[key]]));
    serial.current=serial.current.catch(()=>{}).then(()=>window.electron.feedbackSaveDraft(input)).then(result=>{if(!result.ok&&alive.current)setError(result.error);return result;});
  }
  async function saved(){const result=await serial.current;if(result?.ok===false){setError(result.error||'STORAGE_UNAVAILABLE');return false;}return true;}
  async function action(fn){if(busy||sending.current)return;setBusy(true);try{if(!await saved())return;return apply(await fn());}catch{setError('UNCONFIRMED');}finally{setBusy(false);}}
  async function restoreSendState(error){try{const result=await window.electron.feedbackState();if(result.ok&&alive.current){setState(result.data);latest.current=result.data.draft;}}catch{}if(alive.current)setError(error||'UNCONFIRMED');}
  async function send(){if(sending.current||busy)return;sending.current=true;setBusy(true);try{if(!await saved())return;const result=apply(await window.electron.feedbackSend());if(result?.ok&&result.data.sent){setReceipt(result.data.sent);setMode('sent');}else await restoreSendState(result?.error);}catch{await restoreSendState('UNCONFIRMED');}finally{sending.current=false;setBusy(false);}}
  async function showPreview(){if(!await saved())return;const result=await window.electron.feedbackPreview();if(result.ok)setPreview(result.data);else setError(result.error);}
  async function newReport(){const result=await action(()=>window.electron.feedbackBegin({area:'Other',online:navigator.onLine}));if(result?.ok){setMode('form');setReceipt(null);}}
  async function addInformation(id){const result=await action(()=>window.electron.feedbackFollowup(id));if(result?.ok){setMode('form');setReceipt(null);}}
  const draft=state?.draft,locked=busy||draft?.frozen;
  return <div className="feedback-page" onKeyDownCapture={event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'&&['INPUT','TEXTAREA'].includes(event.target.tagName))event.stopPropagation();}}><header className="feedback-page-header"><div><span className="eyebrow">Your voice</span><h1>{mode==='sent'?'Feedback sent':mode==='history'?'Feedback History':'Feedback Center'}</h1></div><div style={{display:'flex',gap:8,alignItems:'center'}}><button type="button" className="orion-guide-trigger" aria-label="Feedback Guide" title="Feedback Guide" onClick={()=>setShowGuide(true)}>?</button><button className="btn btn-secondary" onClick={onBack}>Back</button></div></header>{showGuide&&<OrionGuideModal guideId="feedback" onClose={()=>setShowGuide(false)}/>}
    {error&&<p role="alert" className="feedback-error">{errors[error]||'Feedback is unavailable. Please try again.'}</p>}
    {!state&&!error&&<p role="status">Opening Feedback…</p>}
    {mode==='sent'&&receipt&&<section className="feedback-card"><h2>Thanks for helping improve Orion.</h2><p>Orion Feedback ID</p><p className="feedback-id">{receipt.feedbackId}</p>
      <button className="btn btn-secondary" onClick={async()=>{await navigator.clipboard.writeText(receipt.feedbackId);setCopied(true);}}>{copied?'Copied':'Copy ID'}</button>
      <p>{TYPE_LABELS[receipt.type]} · {receipt.area} · {new Date(receipt.at).toLocaleString()}</p><ReportContent report={receipt}/>
      <div className="feedback-actions"><button className="btn btn-secondary" disabled={busy} onClick={()=>addInformation(receipt.feedbackId)}>Add more information</button><button className="btn btn-primary" onClick={onBack}>Done</button><button className="btn btn-secondary" onClick={newReport}>Send another report</button><button className="btn btn-secondary" onClick={()=>setMode('history')}>View Feedback History</button></div></section>}
    {mode==='history'&&<section className="feedback-card"><p>Your last 50 sent reports stay on this device. An Orion Feedback ID lets you refer to a report and add information later.</p>
      {!state?.receipts.length&&<p>No sent Feedback yet.</p>}{state?.receipts.map(report=><article className="feedback-history-item" key={report.feedbackId}><p>{TYPE_LABELS[report.type]} · {report.area} · {new Date(report.at).toLocaleString()}</p><p className="feedback-id">{report.feedbackId}</p><ReportContent report={report}/>
        {report.parentId&&<p>About {report.parentId}</p>}<button className="btn btn-secondary" onClick={()=>addInformation(report.feedbackId)}>Add more information</button></article>)}<button className="btn btn-secondary" onClick={()=>setMode('form')}>Back to report</button></section>}
    {mode==='form'&&state&&<><p>Report a problem, suggest an idea, or share your experience. Nothing is sent until you choose Send.</p>
      <div className="feedback-actions"><button className="btn btn-secondary" onClick={()=>setMode('history')}>Feedback History</button>{!draft&&<button className="btn btn-primary" onClick={newReport}>Start a report</button>}</div>
      {draft&&<form className="feedback-card" onSubmit={event=>{event.preventDefault();send();}}>
        {draft.frozen&&<p role="status">This report is waiting for confirmation. Retry keeps the original report and attachments.</p>}
        <fieldset disabled={locked}><legend>What would you like to share?</legend><div className="feedback-type-options">{draft.type==='followup'?<p>Add more information about {draft.parentId}</p>:['problem','idea','general'].map(type=><button type="button" key={type} className={'btn '+(draft.type===type?'btn-primary':'btn-secondary')} aria-pressed={draft.type===type} onClick={()=>change({type})}>{TYPE_LABELS[type]}</button>)}</div>
          <label>Area<select aria-label="Area" value={draft.area} onChange={event=>change({area:event.target.value})}>{FEEDBACK_AREAS.map(area=><option key={area}>{area}</option>)}</select></label>
          <label>Title<input required maxLength={120} value={draft.subject} onChange={event=>change({subject:event.target.value})}/></label>
          <label>{draft.type==='problem'?'What happened?':draft.type==='idea'?'Your idea':'Your message'}<textarea aria-label={draft.type==='problem'?'What happened?':draft.type==='idea'?'Your idea':'Your message'} required rows={6} maxLength={6000} value={draft.message} onChange={event=>change({message:event.target.value})}/></label>
          {draft.type==='idea'&&<label>How would this help?<textarea aria-label="How would this help?" required rows={3} maxLength={3000} value={draft.usefulness} onChange={event=>change({usefulness:event.target.value})}/></label>}
          {draft.type==='problem'&&<><label>Severity<select aria-label="Severity" value={draft.severity} onChange={event=>change({severity:event.target.value})}>{['Minor','Annoying','Blocking'].map(value=><option key={value}>{value}</option>)}</select></label>
            <label className="feedback-check"><input type="checkbox" checked={draft.includeDiagnostics} onChange={event=>change({includeDiagnostics:event.target.checked})}/>Orion Diagnostics</label><p>Include safe technical details that may help identify the problem. Recommended.</p>
            <button type="button" className="btn btn-secondary" onClick={showPreview}>View included information</button>
            {draft.includeDiagnostics&&<label className="feedback-check"><input type="checkbox" checked={draft.includePrevious} onChange={event=>change({includePrevious:event.target.checked})}/>Include previous-session diagnostics</label>}</>}
          <label>Reply email · optional<input type="email" maxLength={254} value={draft.replyEmail} onChange={event=>change({replyEmail:event.target.value})}/></label>
        </fieldset>
        <section><h2>Screenshot · optional</h2><p>Choose and review one image. Orion does not capture your screen automatically.</p>{draft.screenshot&&<img className="feedback-screenshot" src={'data:image/jpeg;base64,'+draft.screenshot} alt="Screenshot selected for this report"/>}
          <div className="feedback-actions"><button type="button" className="btn btn-secondary" disabled={locked} onClick={()=>action(()=>window.electron.feedbackChooseScreenshot())}>{draft.screenshot?'Replace screenshot':'Choose screenshot'}</button>{draft.screenshot&&<button type="button" className="btn btn-secondary" disabled={locked} onClick={()=>action(()=>window.electron.feedbackRemoveScreenshot())}>Remove screenshot</button>}</div></section>
        <div className="feedback-actions"><button className="btn btn-primary" type="submit" disabled={busy||!state.available}>{busy?'Sending…':draft.frozen?'Retry sending':'Send'}</button><button type="button" className="btn btn-secondary" disabled={busy} onClick={()=>setDiscard(true)}>Discard draft</button></div>
        {!state.available&&<p>Sending is not available yet. Your draft stays on this device.</p>}
      </form>}</>}
    {preview&&<FeedbackDialog title="Included information" onClose={()=>setPreview(null)}><h3>Report</h3><p>Severity: {preview.severity}</p><h3>App and device</h3><p>Orion {preview.diagnostics.app.version}<br/>{preview.diagnostics.app.device}</p><h3>Current context</h3><p>{preview.diagnostics.context.area}<br/>{preview.diagnostics.context.online?'Online':'Offline'}<br/>Performance: {preview.diagnostics.context.profile}<br/>Reduced Motion: {preview.diagnostics.context.reducedMotion?'On':'Off'}</p><h3>Recent Orion events</h3><p>{preview.included===false?'Diagnostics are turned off. These events will not be attached.':`${preview.diagnostics.events.length} relevant events will be shared.`}</p>{preview.diagnostics.events.map((event,index)=><p key={index}>{event.code}</p>)}<p>No passwords, authentication tokens, private files, viewing or listening history, or precise location are included. Nothing is shared until you choose Send.</p></FeedbackDialog>}
    {discard&&<FeedbackDialog title="Discard this draft?" onClose={()=>setDiscard(false)}><p>The text and selected screenshot will be removed from this device.</p>{draft?.frozen&&<p>An earlier delivery may already have succeeded. Discarding does not withdraw a sent report.</p>}<button className="btn btn-primary" onClick={async()=>{await action(()=>window.electron.feedbackDiscard());setDiscard(false);}}>Discard draft</button></FeedbackDialog>}
  </div>;
}
