import {useEffect,useRef} from 'react';
import '../welcome/welcome.css';
const NEW_FEATURES=[
  {id:'cinema',title:'Cinema',copy:'Find movies, series, and Anime. Discover clips in Glimpse, keep your Library, and take saved downloads offline.'},
  {id:'music',title:'Music Planet',copy:'Search and play music, build playlists, follow lyrics, and make the living Orb your own.'},
  {id:'icons',title:'Icons & Guides',copy:'Choose from six borderless App Icons under Settings → Interface, and tap ? on major screens for step-by-step help.'},
];
const UPGRADE_FEATURES=[
  {id:'glimpse',title:'Glimpse & Scene Hubs',copy:'Explore TMDB-backed scenes with Ambient Glow, filters, and 9 official YouTube Scene Hubs. Customize picks under Settings → Glimpse (or Jump to section).'},
  {id:'icons',title:'App Icon Studio',copy:'Refreshed borderless Orion Classic plus Nebula, Minimal, Layer, Orbit, and Infinity under Settings → Interface → App Icon.'},
  {id:'guides',title:'Guides & Library Exchange',copy:'Open rich ? Guides on Discover, Glimpse, Library, Downloads, Feedback, and Settings, and share .orion.json recommendations with Mobile.'},
];
function FeatureIcon({id}){
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {id==='music'?<><circle cx="12" cy="12" r="8"/><path d="M5 12h14M12 5c3 3 3 11 0 14"/></>:
     id==='glimpse'?<><circle cx="12" cy="12" r="8"/><path d="m10 8 6 4-6 4Z"/></>:
     id==='icons'?<><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/></>:
     id==='guides'?<><circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.4 2.4 0 1 1 3.7 2c-.8.5-1.3 1-1.3 1.9"/><circle cx="12" cy="17" r=".6" fill="currentColor"/></>:
     <><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m8 5 3 4 3-4 3 4"/></>}
  </svg>;
}
export default function WhatsNewModal({version,audience='upgrader',restrained=false,error,onEnterMusic,onContinueCinema}){
  const ref=useRef(null);
  const features=audience==='new'?NEW_FEATURES:UPGRADE_FEATURES;
  useEffect(()=>{ref.current?.focus();const key=event=>{if(event.key!=='Tab')return;const buttons=[...ref.current.querySelectorAll('button')],first=buttons[0],last=buttons.at(-1);
    if(event.shiftKey&&(document.activeElement===first||document.activeElement===ref.current)){event.preventDefault();last?.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}};
    document.addEventListener('keydown',key,true);return()=>document.removeEventListener('keydown',key,true);},[]);
  return <div className={'whats-new-overlay v4-welcome'+(restrained?' welcome-restrained':'')} role="dialog" aria-modal="true" aria-labelledby="whats-new-title"><section ref={ref} tabIndex={-1} className="whats-new-modal">
    <div className="whats-new-orbit" aria-hidden="true"><span/><i/><i/></div><div className="whats-new-badge">Orion Desktop · v{version}</div>
    <header><p>A universe made to be felt.</p><h1 id="whats-new-title">{audience==='new'?'Two worlds. One Orion.':'Welcome to Orion 5.0'}</h1><span>{audience==='new'?'Cinema carries the stories. Music Planet carries their pulse.':'Glimpse, Scene Hubs, borderless App Icons, Library sharing, and rich Guides—all right at home on Desktop.'}</span></header>
    <div className="whats-new-features">{features.map(feature=><article key={feature.id}><span className={'whats-new-feature-icon is-'+feature.id}><FeatureIcon id={feature.id}/></span><div><h2>{feature.title}</h2><p>{feature.copy}</p></div></article>)}</div>
    <section className="welcome-copy"><h2>Also refined in 5.0</h2><p>Select multiple movies, episodes, or whole series in <strong>Downloads → Select</strong>, see completed TV and Anime episodes grouped under expandable cards in <strong>My Library → Downloads</strong>, enjoy automatic recovery after brief connection drops, and spot the new <strong>Halo Orb</strong> pointer with <strong>Orion Connect</strong>.</p></section>
    <section className="welcome-copy"><h2>Still Orion</h2><p>Home, Discovery and Search, Music Planet, your Library, downloads, Account, Orion Cloud, Feedback Center, and connected devices stay right where you know them—along with the refreshed <strong>Google Sign-In</strong> confirmation screen.</p></section>
    {error&&<p role="alert">Orion could not save your choice. Please try again; your introduction remains available.</p>}
    <footer><button className="whats-new-cinema" onClick={onContinueCinema}>Continue to Orion</button><button className="whats-new-music" onClick={onEnterMusic}><span aria-hidden="true">♪</span> Enter Music Planet</button></footer>
  </section></div>;
}
