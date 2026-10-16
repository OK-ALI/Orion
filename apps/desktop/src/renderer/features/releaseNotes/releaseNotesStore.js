import {NOTE_LIMIT} from './releaseNotesModel';
import {BUNDLED_MOBILE_NOTES} from './bundledMobileNotes';
const KEY='orion.desktop.releaseNotes.v1';
const validVersion=v=>typeof v==='string'&&/^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+)?$/.test(v);
function key(platform,channel,version){return ['desktop','mobile'].includes(platform)&&['stable','preview'].includes(channel)&&validVersion(version)?[platform,channel,version].join(':'):null;}
function read(){try{const value=JSON.parse(localStorage.getItem(KEY)||'null');return value?.schema===1&&value.documents&&typeof value.documents==='object'?value.documents:{};}catch{return {};}}
export function cacheReleaseNotes(platform,channel,version,notes){
  const id=key(platform,channel,version);if(!id||typeof notes!=='string'||!notes.trim()||notes.length>NOTE_LIMIT)return;
  const document={platform,channel,version,notes,at:Date.now()};
  const all={...read(),[id]:document};try{localStorage.setItem(KEY,JSON.stringify({schema:1,documents:Object.fromEntries(Object.entries(all).sort(([,a],[,b])=>b.at-a.at).slice(0,12))}));}catch{}
}
export function releaseDocument(platform,channel,version,notes){
  const id=key(platform,channel,version);if(!id)return null;
  if(typeof notes==='string'&&notes.trim())return {platform,channel,version,notes:notes.slice(0,NOTE_LIMIT),source:'official'};
  const cached=read()[id];if(cached?.platform===platform&&cached.channel===channel&&cached.version===version&&typeof cached.notes==='string'&&cached.notes.length<=NOTE_LIMIT&&cached.notes.trim())return {...cached,source:'cached'};
  if(platform==='mobile'&&version==='4.0.0')return {platform,channel,version,notes:BUNDLED_MOBILE_NOTES,source:'bundled'};
  if(platform==='desktop')return {platform,channel,version,source:'bundled',notes:version==='4.0.0'?
    '# Orion Desktop 4.0.0\n\n## Your voice in Orion\n- Report a Problem, Suggest a Feature or share General Feedback from the Feedback Center.\n- Review safe diagnostics and an optional screenshot before sending. Your Feedback ID connects follow-ups with your report.\n\n## Anime sources\n- Separate Anime and General sources, with verified catalog matching and Sub/Dub choices.\n- AniLink is a manual source; availability and incoming Resume may vary. Anime sources support streaming only.\n\n## Welcome to Orion\n- A one-time introduction adapts to new users and people updating Orion.\n- Read release notes in an Orion dialog, including Mobile notes in Get Orion Mobile.\n\n## Still Orion\nCinema, Music Planet, your Library, downloads, Account, Orion Cloud and connected devices remain part of Orion.\n\nOrion 4.0 is the final major feature release. Bug fixes, compatibility work, essential maintenance and feedback-driven improvements may still follow.':
    '# Orion Desktop '+version+'\n\nCinema and Music Planet bring your stories, music, Library and connected devices together.\n\n## Your Orion\n- Discover movies, series and Anime.\n- Continue your stories and listen in Music Planet.\n- Keep saved downloads available offline.\n\n[Official Orion releases](https://github.com/OK-ALI/Orion/releases)'};
  return null;
}
