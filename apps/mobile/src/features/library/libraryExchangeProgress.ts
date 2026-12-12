/** Presentation clock, not a measurement of bytes or transfer delivery. */
export const EXCHANGE_PROGRESS_WINDOW_MS=5000;
export function exchangeProgressDeadline(start:number, verifiedAt:number):number {
  const elapsed=Math.max(0,verifiedAt-start);
  return start+Math.max(EXCHANGE_PROGRESS_WINDOW_MS,Math.ceil((elapsed+250)/EXCHANGE_PROGRESS_WINDOW_MS)*EXCHANGE_PROGRESS_WINDOW_MS);
}
export function exchangeProgressAt(now:number,start:number,cap:number,previous:number,finish?:{from:number;at:number;end:number}):number {
  const bounded=Math.max(0,Math.min(100,cap));
  if(bounded===100&&finish){
    const fraction=Math.max(0,Math.min(1,(now-finish.at)/Math.max(1,finish.end-finish.at)));
    return Math.max(previous,Math.min(100,Math.floor(finish.from+(100-finish.from)*fraction)));
  }
  return Math.max(previous,Math.min(bounded,Math.floor(Math.max(0,now-start)/50),previous+2));
}
