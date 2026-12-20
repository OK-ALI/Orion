import {useEffect,useRef} from 'react';
import '../welcome/welcome.css';
const FEATURES=[
  {id:'cinema',title:'Cinema',fresh:'Find movies, series and Anime. Keep your Library, continue your stories and take saved downloads offline.',upgrade:'Your Cinema, Library, downloads and playback controls remain familiar.'},
  {id:'music',title:'Music Planet',fresh:'Search and play music, build playlists, follow lyrics and make the living Orb your own.',upgrade:'Your music, playlists, lyrics and player dock stay together in their own world.'},
  {id:'anime',title:'Anime sources',fresh:'Choose dedicated Anime sources with Sub and Dub, alongside General sources.',upgrade:'Separate Anime and General sources now use verified catalog matching for seasons, split cours and films.'},
];
function FeatureIcon({id}){return <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{id==='music'?<><circle cx="12" cy="12" r="8"/><path d="M5 12h14M12 5c3 3 3 11 0 14"/></>:id==='anime'?<><circle cx="12" cy="12" r="8"/><path d="m10 8 6 4-6 4Z"/></>:<><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m8 5 3 4 3-4 3 4"/></>}</svg>;}
export default function WhatsNewModal({version,audience='upgrader',restrained=false,error,onEnterMusic,onContinueCinema}){
  const ref=useRef(null);
  useEffect(()=>{ref.current?.focus();const key=event=>{if(event.key!=='Tab')return;const buttons=[...ref.current.querySelectorAll('button')],first=buttons[0],last=buttons.at(-1);
    if(event.shiftKey&&(document.activeElement===first||document.activeElement===ref.current)){event.preventDefault();last?.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}};
    document.addEventListener('keydown',key,true);return()=>document.removeEventListener('keydown',key,true);},[]);
  return <div className={'whats-new-overlay v4-welcome'+(restrained?' welcome-restrained':'')} role="dialog" aria-modal="true" aria-labelledby="whats-new-title"><section ref={ref} tabIndex={-1} className="whats-new-modal">
    <div className="whats-new-orbit" aria-hidden="true"><span/><i/><i/></div><div className="whats-new-badge">Orion Desktop · v{version}</div>
    <header><p>A universe made to be felt.</p><h1 id="whats-new-title">{audience==='new'?'Two worlds. One Orion.':'Welcome to Orion 4.0'}</h1><span>{audience==='new'?'Cinema carries the stories. Music Planet carries their pulse.':'New ways to connect with Orion. The worlds you know remain yours.'}</span></header>
    <div className="whats-new-features">{FEATURES.map(feature=><article key={feature.id}><span className={'whats-new-feature-icon is-'+feature.id}><FeatureIcon id={feature.id}/></span><div><h2>{feature.title}</h2><p>{audience==='new'?feature.fresh:feature.upgrade}</p></div></article>)}</div>
    <section className="welcome-copy"><h2>Still Orion</h2><p>Home, Discovery and Search, your Library, downloads, Account, Orion Cloud and connected devices remain part of Orion. Your familiar playback controls and personal preferences stay with you.</p></section>
    <section className="welcome-copy welcome-feedback"><div className="welcome-feedback-card" aria-hidden="true"><span>◌</span><i/><i/><b>✓</b></div><div><p className="eyebrow">Stay connected to Orion</p><h2>Your voice has a place in Orion.</h2><p>Report a Problem, Suggest a Feature or share General Feedback from the Feedback utility in either world's sidebar footer.</p><p>Review safe technical diagnostics and an optional screenshot before sending. An Orion Feedback ID and local Feedback History help you find your report and add more information later.</p></div></section>
    <section className="welcome-copy"><h2>The Final Chapter of Orion</h2><p>Orion 4.0 is the final major feature release. Bug fixes, compatibility work, essential maintenance and improvements driven by feedback may still follow where necessary.</p></section>
    {error&&<p role="alert">Orion could not save your choice. Please try again; your introduction remains available.</p>}
    <footer><button className="whats-new-cinema" onClick={onContinueCinema}>Continue to Orion</button><button className="whats-new-music" onClick={onEnterMusic}><span aria-hidden="true">♪</span> Enter Music Planet</button></footer>
  </section></div>;
}
