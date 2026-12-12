/** Ephemeral UI request, never stored in a URL, on disk or in diagnostics. */
export type LibraryExchangeRequest = {kind:'menu';filteredKeys?:readonly string[];filterLabel?:string;collection?:'my-list'|'shared'}|{kind:'title';keys:readonly string[]}|{kind:'selected';keys:readonly string[]};
let pending:LibraryExchangeRequest|null=null;
const listeners=new Set<()=>void>();
export function requestLibraryExchange(request:LibraryExchangeRequest):void {
  if(!listeners.size)return;
  pending=request.kind==='menu'?{kind:'menu',filteredKeys:request.filteredKeys&&[...request.filteredKeys],filterLabel:request.filterLabel,collection:request.collection}:{kind:request.kind,keys:[...request.keys]};
  for(const listener of [...listeners])listener();
}
export function takeLibraryExchangeRequest():LibraryExchangeRequest|null {const value=pending;pending=null;return value;}
export function subscribeLibraryExchangeRequests(listener:()=>void):()=>void {listeners.add(listener);return()=>{listeners.delete(listener);if(!listeners.size)pending=null;};}

// Manual selection is screen-local; events carry no titles or IDs.
type SelectionEvent = 'start'|'shared';
const selectionListeners = new Set<(event:SelectionEvent)=>void>();
let pendingSelectionStart = false;
export function signalLibrarySelection(event:SelectionEvent):void {
  if(event==='start'&&!selectionListeners.size){pendingSelectionStart=true;return;}
  for(const listener of [...selectionListeners])listener(event);
}
export function subscribeLibrarySelection(listener:(event:SelectionEvent)=>void):()=>void {
  selectionListeners.add(listener);
  if(pendingSelectionStart){pendingSelectionStart=false;listener('start');}
  return ()=>{selectionListeners.delete(listener);};
}
export function clearPendingLibrarySelection():void {pendingSelectionStart=false;}

// Only the current Library selection toolbar owns this ephemeral layout hint.
let selectionToolbar: {owner:object;height:number}|null=null;
const toolbarListeners=new Set<(height:number)=>void>();
export function publishLibrarySelectionToolbar(owner:object,height:number):void {
  if(!Number.isFinite(height)||height<0)return;
  if(height===0){if(selectionToolbar?.owner!==owner)return;selectionToolbar=null;}
  else {if(selectionToolbar?.owner===owner&&selectionToolbar.height===height)return;selectionToolbar={owner,height};}
  for(const listener of [...toolbarListeners])listener(selectionToolbar?.height??0);
}
export function subscribeLibrarySelectionToolbar(listener:(height:number)=>void):()=>void {
  toolbarListeners.add(listener);listener(selectionToolbar?.height??0);
  return()=>{toolbarListeners.delete(listener);};
}
