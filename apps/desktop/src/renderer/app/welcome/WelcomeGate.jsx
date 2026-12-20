import {useEffect,useRef,useState} from 'react';
import WhatsNewModal from '../components/WhatsNewModal';
import WindowTitlebar from '../../components/layout/WindowTitlebar';
import {storage,STORAGE_KEYS} from '../../services/settingsStore';
import {finishWelcome,welcomeCompleted} from './welcomeState';
export default function WelcomeGate({audience,children}){
  const [phase,setPhase]=useState('pending'),[version,setVersion]=useState(''),[error,setError]=useState(false),[attempt,setAttempt]=useState(0);
  const completing=useRef(false);
  const restrained=!!storage.get(STORAGE_KEYS.REDUCE_ANIMATIONS)||storage.get(STORAGE_KEYS.PERFORMANCE_PROFILE)==='efficiency';
  useEffect(()=>{let alive=true;setPhase('pending');
    if(!window.electron?.getAppVersion){setPhase('ready');return;}
    const timeout=setTimeout(()=>{if(alive)setPhase('retry');},4000);
    Promise.resolve(window.electron.getAppVersion()).then(value=>{if(!alive)return;clearTimeout(timeout);setVersion(value||'');setPhase(/^4\./.test(value||'')&&!welcomeCompleted()?'welcome':'ready');}).catch(()=>{if(alive){clearTimeout(timeout);setPhase('retry');}});
    return()=>{alive=false;clearTimeout(timeout);};},[attempt]);
  const finish=target=>{if(completing.current)return;completing.current=true;try{finishWelcome(target);setPhase('ready');}catch{setError(true);completing.current=false;}};
  if(phase==='ready')return children;
  return <div className="app-root welcome-root"><WindowTitlebar/>{phase==='welcome'?<WhatsNewModal restrained={restrained} version={version} audience={audience} error={error} onEnterMusic={()=>finish('music-home')} onContinueCinema={()=>finish(null)}/>:phase==='retry'?<div className="welcome-pending" role="alert"><p>Orion could not finish starting.</p><button className="btn btn-primary" onClick={()=>setAttempt(v=>v+1)}>Try again</button></div>:<div className="welcome-pending" role="status" aria-label="Starting Orion"/>}</div>;
}
