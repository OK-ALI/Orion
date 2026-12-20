import {storage,STORAGE_KEYS} from '../../services/settingsStore';
export const FEEDBACK_AREAS=['Home','Discovery','Search','Movies','TV','Anime','Media Details','Player','Downloads','Library','Orion Connect','Account','Settings','Update','Music Planet','Other'];
export const TYPE_LABELS={problem:'Report a Problem',idea:'Suggest a Feature',general:'General Feedback',followup:'Add more information'};
export function feedbackArea(page){
  if(String(page).startsWith('music-'))return 'Music Planet';
  return {home:'Home',discover:'Discovery',search:'Search',movie:'Movies',tv:'TV',downloads:'Downloads',library:'Library',connect:'Orion Connect',settings:'Settings','get-mobile':'Update'}[page] || 'Other';
}
export function distinctReportText(subject,message){
  const normalize=value=>String(value||'').replace(/\s+/g,' ').trim().toLowerCase();
  return normalize(subject)===normalize(message)?'':message;
}

export async function captureFeedbackContext(page,online){
  try{const result=await window.electron?.feedbackBegin?.({area:feedbackArea(page),online,
    profile:storage.get(STORAGE_KEYS.PERFORMANCE_PROFILE)||'automatic',reducedMotion:!!storage.get(STORAGE_KEYS.REDUCE_ANIMATIONS)});
    return result?.ok?null:result?.error||'UNCONFIRMED';}catch{return 'UNCONFIRMED';}
}
