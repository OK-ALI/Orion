export function isAnimeIdentityHold(value){return value?.animeIdentityPending===true&&['aniembed','anilink'].includes(value.sourceId)&&['movie','tv'].includes(value.mediaType)&&Number.isSafeInteger(Number(value.mediaId))&&Number(value.mediaId)>0;}
export function holdAnimeSession(current,request){
  return isAnimeIdentityHold(request)&&current?.mode==='embedded'&&current.mediaType===request.mediaType&&Number(current.mediaId)===Number(request.mediaId)?null:current;
}
