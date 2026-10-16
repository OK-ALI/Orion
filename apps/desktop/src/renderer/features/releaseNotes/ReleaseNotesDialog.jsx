import {useMemo} from 'react';
import FeedbackDialog from '../feedback/FeedbackDialog';
import {parseReleaseNotes,safeNoteLink} from './releaseNotesModel';
import '../feedback/feedback.css';
import './release-notes.css';
function Inline({parts}){return parts.map((part,index)=>part.href&&safeNoteLink(part.href)?<a key={index} href={part.href} onClick={event=>{event.preventDefault();window.electron?.openExternal?.(part.href);}}>{part.text}</a>:part.emphasis?<strong key={index}>{part.text}</strong>:<span key={index}>{part.text}</span>);}
export default function ReleaseNotesDialog({document,onClose}){
  const blocks=useMemo(()=>parseReleaseNotes(document.notes),[document.notes]);
  const title=blocks[0]?.kind==='heading'?blocks[0].parts.map(part=>part.text).join('').slice(0,200):'Release Notes';
  const content=blocks[0]?.kind==='heading'?blocks.slice(1):blocks;
  const rendered=[];
  for(let index=0;index<content.length;index++){
    const block=content[index];
    if(block.kind==='bullet'){const items=[];while(content[index]?.kind==='bullet'){items.push(<li key={index}><Inline parts={content[index].parts}/></li>);index++;}index--;rendered.push(<ul key={'list'+index}>{items}</ul>);}
    else if(block.kind==='heading'){const Heading='h'+Math.min(4,(block.level||1)+1);rendered.push(<Heading key={index}><Inline parts={block.parts}/></Heading>);}
    else rendered.push(<p key={index}><Inline parts={block.parts}/></p>);
  }
  return <FeedbackDialog title="Release Notes" onClose={onClose} headerContent={<><p className="eyebrow">Orion {document.platform==='mobile'?'Mobile':'Desktop'} {document.version}</p><h3>{title}</h3></>}><article className="orion-release-notes">
    {document.source!=='official'&&<p className="release-notes-source">{document.source==='cached'?'Saved official release notes · Available offline':'Included with Orion · Available offline'}</p>}
    {rendered}</article></FeedbackDialog>;
}
