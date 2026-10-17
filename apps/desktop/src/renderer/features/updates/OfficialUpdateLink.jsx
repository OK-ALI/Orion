import {useState} from 'react';
const OFFICIAL_RELEASES='https://github.com/OK-ALI/Orion/releases';
export function officialDesktopUpdateUrl(version){
  const normalized=typeof version==='string'&&version.length<=100?version.replace(/^v/,''):'';
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(normalized)?OFFICIAL_RELEASES+'/tag/v'+normalized:OFFICIAL_RELEASES;
}
export default function OfficialUpdateLink({version}){
  const url=officialDesktopUpdateUrl(version),[failed,setFailed]=useState(false);
  const open=event=>{if(!window.electron?.openExternal)return;event.preventDefault();try{Promise.resolve(window.electron.openExternal(url)).then(result=>{if(result?.ok===false)setFailed(true);}).catch(()=>setFailed(true));}catch{setFailed(true);}};
  return <div style={{minWidth:0,marginTop:12,lineHeight:1.5}}>
    <a className="btn btn-secondary" href={url} onClick={open} style={{display:'inline-flex',whiteSpace:'normal',overflowWrap:'anywhere',minHeight:40}}>Open official update page ↗</a>
    {failed&&<p role="status" style={{fontSize:12,color:'var(--text2)',overflowWrap:'anywhere'}}>Your browser could not open. You can copy this link: {url}</p>}
  </div>;
}
