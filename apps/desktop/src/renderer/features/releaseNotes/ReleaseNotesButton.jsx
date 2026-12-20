import {useEffect,useState} from 'react';
import ReleaseNotesDialog from './ReleaseNotesDialog';
import {cacheReleaseNotes,releaseDocument} from './releaseNotesStore';
export default function ReleaseNotesButton({platform='desktop',channel='stable',version,notes,label='View Release Notes'}){
  const [open,setOpen]=useState(false);
  useEffect(()=>{if(notes)cacheReleaseNotes(platform,channel,version,notes);},[platform,channel,version,notes]);
  const document=releaseDocument(platform,channel,version,notes);
  if(!document)return null;
  return <><button type="button" className="release-notes-row" onClick={()=>setOpen(true)}><span><strong>{label}</strong><small>See what's new in Orion {platform==='mobile'?'Mobile ':''}{version}</small></span><span aria-hidden="true">→</span></button>
    {open&&<ReleaseNotesDialog document={document} onClose={()=>setOpen(false)}/>}</>;
}
