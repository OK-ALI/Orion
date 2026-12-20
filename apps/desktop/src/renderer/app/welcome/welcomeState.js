export const WELCOME_KEY='orion.desktop.welcome.major.v1';
let destination=null;
export function snapshotWelcomeAudience(store=localStorage){
  try{
    if(store.getItem('orion_whats_new_seen_version'))return 'upgrader';
    for(const key of ['orion_history','orion_saved','orion_progress','orion_music_favorites','orion_music_playlists']){
      const raw=store.getItem(key);if(!raw)continue;
      try{const value=JSON.parse(raw);if(value&&typeof value==='object'&&Object.keys(value).length)return 'upgrader';}catch{}
    }
    if(store.getItem('orion_google_auth_skipped')==='true')return 'upgrader';
  }catch{}
  return 'new';
}
export function welcomeCompleted(store=localStorage){try{return JSON.parse(store.getItem(WELCOME_KEY)||'null')?.major===5;}catch{return false;}}
export function finishWelcome(target,store=localStorage){
  const value=JSON.stringify({schema:1,major:5,completedAt:Date.now()});store.setItem(WELCOME_KEY,value);
  if(store.getItem(WELCOME_KEY)!==value)throw Error('WELCOME_NOT_SAVED');
  destination=target==='music-home'?'music-home':null;
}
export const getWelcomeDestination=()=>destination;
