import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, DeviceEventEmitter, FlatList, Image, NativeModules, Platform, Text, View } from 'react-native';
import { Pressable } from '../../components/TouchFeedbackControls';
import { imgUrl, tmdbFetch } from '@orion/shared/api';
import type { PortableMyListItemV1 } from '@orion/shared/types';
import { useRouter } from 'expo-router';
import { useNetworkStatus } from '../../context/NetworkContext';
import { resolveMotionPolicy } from '../../services/motionPolicy';
import { Ionicons } from '@expo/vector-icons';
import { OrionDialog, type OrionDialogAction } from '../../components/OrionDialog';
import { useOrionTheme } from '../../context/ThemeContext';
import { useLibrary } from '../../context/LibraryContext';
import { filterMobileLibraryItems, filterMobileLibraryCollection, type MobileLibraryCollection, type MobileLibraryMediaFilter } from './librarySort';
import { savedItemWatchState } from './watchedState';
import { useOrionLibraryProfile } from '../account/LibraryProfileContext';
import { isLibraryRuntimeTransitionActiveV1 } from './libraryRuntimeTransitionCoordinator';
import { captureExchangeRaw, captureExchangeExportRaw, createLibraryExchangeV1, libraryExchangeReference, exchangeFilename, type ExchangeShareScope, decodeLibraryExchangeV1, exchangeCounts, planLibraryExchangeImportV1,
  EXCHANGE_DOMAINS, type ExchangeDomain, type ExchangeImportPlan, type ExchangeCounts, type ExchangeRaw } from './libraryExchangeFormat';
import { exchangeProgressAt, exchangeProgressDeadline } from './libraryExchangeProgress';
import { subscribeLibraryExchangeRequests, takeLibraryExchangeRequest, signalLibrarySelection, clearPendingLibrarySelection } from './libraryExchangeRequest';

interface NativeExchange {
  pick():Promise<string|null>;
  save(text:string,name:string):Promise<boolean|null>;
  share(text:string,name:string):Promise<boolean>;
  takeIncoming():Promise<string|null>;
}
const native=():NativeExchange|null=>Platform.OS==='android'?(NativeModules.OrionLibraryExchange??null):null;
const labels:Record<ExchangeDomain,string>={myList:'My List',watched:'Watched',viewingActivity:'Viewing history, progress & source preferences'};
const plural=(n:number,one:string,many=one+'s')=>`${n} ${n===1?one:many}`;
const rawCount=(raw:ExchangeRaw,key:keyof ExchangeRaw)=>Object.keys(JSON.parse(raw[key]??'{}')).length;
const changeSummary=(p:ExchangeImportPlan)=>p.selected.flatMap(d=>(d==='myList'?['saved']:d==='watched'?['watched']:['history','progress','sourceAffinityV1']) as (keyof ExchangeRaw)[]).map(k=>`${k==='saved'?'Saved titles':k==='sourceAffinityV1'?'Source preferences':k[0].toUpperCase()+k.slice(1)}: ${rawCount(p.before,k)} → ${rawCount(p.after,k)}`).join('\n');
type Page='closed'|'menu'|'share'|'filters'|'export-review'|'import-review'|'confirm'|'message'|'progress'|'complete'|'backup-share-review';
type WatchFilter='all'|'watched'|'unwatched';
type Completion={sharedAvailable?:boolean;kind:'received'|'restored'|'backup';added:number;existing:number;received:PortableMyListItemV1[]};
const pause=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,Math.max(0,ms)));
const progressHold=(deadline:number)=>pause(deadline-Date.now());
const catalogPath=(v:unknown):string|null=>typeof v==='string'&&/^\/[A-Za-z0-9_./-]+$/.test(v)&&!v.startsWith('//')&&!v.includes('..')?v:null;
async function titleDetails(item:PortableMyListItemV1,online:boolean):Promise<Record<string,any>|null>{
  if(!online)return null;
  const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
  try{return await Promise.race([
    tmdbFetch<Record<string,any>>(`/${item.mediaType}/${item.mediaId}`,{signal:controller.signal}).then(value=>value?.id===item.mediaId?value:null).catch(()=>null),
    new Promise<null>(resolve=>{timer=setTimeout(()=>{controller.abort();resolve(null);},3200);}),
  ]);}finally{if(timer!==undefined)clearTimeout(timer);controller.abort();}
}
function ExchangeProgress({shown,label}:{shown:number;label:string}){
  const {theme,preferences,systemReducedMotion}=useOrionTheme();
  const reduced=resolveMotionPolicy(preferences?.reducedMotion===true,systemReducedMotion).reduceMotion;
  const animated=useRef(new Animated.Value(shown)).current;
  useEffect(()=>{const a=Animated.timing(animated,{toValue:shown,duration:reduced?0:50,useNativeDriver:false});a.start();return()=>a.stop();},[animated,shown,reduced]);
  return <View style={{gap:10,marginTop:16}}><View accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{min:0,max:100,now:shown}} style={{height:8,borderRadius:4,backgroundColor:theme.surface,overflow:'hidden'}}><Animated.View style={{height:8,borderRadius:4,backgroundColor:theme.accent,width:animated.interpolate({inputRange:[0,100],outputRange:['0%','100%']})}}/></View><View style={{flexDirection:'row',justifyContent:'center',flexWrap:'wrap',gap:4}}><Text style={{color:theme.textSecondary}}>{shown}% ·</Text><Text accessibilityLiveRegion="polite" style={{color:theme.textSecondary}}>{label}</Text></View></View>;
}
function ExchangePoster({uri,title,width,height}:{uri:string|null|undefined;title:string;width:number;height:number}){
  const {theme,preferences,systemReducedMotion}=useOrionTheme();
  const reduced=resolveMotionPolicy(preferences?.reducedMotion===true,systemReducedMotion).reduceMotion;
  const [failed,setFailed]=useState(false);useEffect(()=>setFailed(false),[uri]);
  return <View style={{width,height,borderRadius:9,overflow:'hidden',backgroundColor:theme.surface,alignItems:'center',justifyContent:'center'}} accessible accessibilityLabel={title}>
    <Ionicons accessible={false} name="film-outline" size={24} color={theme.textMuted}/>
    {!!uri&&!failed&&<Image accessible={false} source={{uri}} onError={()=>setFailed(true)} fadeDuration={reduced?0:200} style={{position:'absolute',width:'100%',height:'100%'}}/>}
  </View>;
}
function ExchangeStoryArt({items,details,expanded,onExpand}:{items:PortableMyListItemV1[];details?:Record<string,any>|null;expanded?:boolean;onExpand?:()=>void}){
  const {theme,preferences,systemReducedMotion}=useOrionTheme();const reduced=resolveMotionPolicy(preferences?.reducedMotion===true,systemReducedMotion).reduceMotion;if(!items.length)return null;
  const first=items[0];const single=items.length===1;const poster=imgUrl(catalogPath(details?.poster_path)??first.posterPath,'w342');const backdrop=imgUrl(catalogPath(details?.backdrop_path)??first.backdropPath,'w780');
  const overview=typeof details?.overview==='string'?details.overview.trim().slice(0,5000):'';
  const rating=typeof details?.vote_average==='number'&&details.vote_average>0&&details.vote_average<=10?`★ ${details.vote_average.toFixed(1)}`:null;
  const duration=first.mediaType==='movie'&&Number.isFinite(details?.runtime)&&details!.runtime>0?`${details!.runtime} min`:first.mediaType==='tv'&&Number.isFinite(details?.number_of_seasons)&&details!.number_of_seasons>0?plural(details!.number_of_seasons,'season'):null;
  const genres=Array.isArray(details?.genres)?details!.genres.filter((g:any)=>typeof g?.name==='string').slice(0,4).map((g:any)=>g.name).join(' · '):'';
  if(!single)return <View style={{marginTop:14,gap:6}}><FlatList horizontal nestedScrollEnabled data={items} keyExtractor={v=>`${v.mediaType}_${v.mediaId}`} initialNumToRender={6} maxToRenderPerBatch={6} windowSize={3} showsHorizontalScrollIndicator contentContainerStyle={{gap:6}} accessibilityLabel={`${items.length} stories, swipe to browse`} renderItem={({item:v})=><ExchangePoster uri={imgUrl(v.posterPath,'w185')} title={v.title} width={72} height={106}/>}/><Text style={{color:theme.textSecondary,fontSize:12}}>Swipe to browse</Text></View>;
  return <View style={{gap:10,marginTop:14}}>
    {!!backdrop&&!!details&&<Image source={{uri:backdrop}} fadeDuration={reduced?0:200} style={{width:'100%',aspectRatio:2.25,borderRadius:12,backgroundColor:theme.surface}} accessibilityIgnoresInvertColors/>}
    <View style={{flexDirection:'row',gap:12,alignItems:'center'}}><ExchangePoster uri={poster} title={first.title} width={64} height={96}/><View style={{flex:1,gap:5}}><Text style={{color:theme.text,fontWeight:'800',fontSize:17}}>{first.title}</Text><Text style={{color:theme.textSecondary}}>{[first.year,first.mediaType==='movie'?'Movie':'TV & Anime',rating,duration].filter(Boolean).join(' · ')}</Text>{!!genres&&<Text style={{color:theme.textSecondary}}>{genres}</Text>}</View></View>
    {!!overview&&<><Text numberOfLines={expanded?undefined:3} style={{color:theme.textSecondary,lineHeight:20}}>{overview}</Text>{onExpand&&<Pressable accessibilityRole="button" accessibilityState={{expanded:!!expanded}} onPress={onExpand} style={{minHeight:44,justifyContent:'center'}}><Text style={{color:theme.accent,fontWeight:'700'}}>{expanded?'Show less':'Show more'}</Text></Pressable>}</>}
  </View>;
}
function ExchangeCheck(){const {theme,preferences,systemReducedMotion}=useOrionTheme();const reduced=resolveMotionPolicy(preferences?.reducedMotion===true,systemReducedMotion).reduceMotion;const scale=useRef(new Animated.Value(reduced?1:0.6)).current;useEffect(()=>{const a=Animated.timing(scale,{toValue:1,duration:reduced?0:260,useNativeDriver:true});a.start();return()=>a.stop();},[scale,reduced]);return <Animated.View style={{alignSelf:'center',marginTop:12,transform:[{scale}]}}><Ionicons name="checkmark-circle" size={46} color={theme.accent}/></Animated.View>;}

interface Review {text:string;filename?:string;shareScope?:ExchangeShareScope;titleName?:string;kind:'my-list'|'personal-backup';counts:ExchangeCounts;omitted:number;supersededPositions?:number;metadataOmitted:number;epoch:ReturnType<typeof useOrionLibraryProfile>['session']}

/** Mounted with the root LibraryProvider, so Settings and direct file intents
 * use the same confirmation flow. No import occurs on receipt of a file. */
export function LibraryExchangeDialog(){
  const profile=useOrionLibraryProfile();const {theme,preferences,systemReducedMotion}=useOrionTheme();const {saved,savedOrder,watched}=useLibrary();const router=useRouter();const network=useNetworkStatus();
  const reducedMotion=resolveMotionPolicy(preferences?.reducedMotion===true,systemReducedMotion).reduceMotion;
  const latest=useRef(profile);latest.current=profile;
  const [page, setRenderedPage] = useState<Page>('closed');
  const pageRef = useRef<Page>('closed');
  const setPage = useCallback((next: Page) => {
    pageRef.current = next;
    setRenderedPage(next);
  }, []);const [busy,setBusy]=useState(false);const busyRef=useRef(false);
  const [message,setMessage]=useState('');const [messageTitle,setMessageTitle]=useState('Library');const [messageReference,setMessageReference]=useState<string|null>(null);
  const [filtered,setFiltered]=useState<readonly string[]|undefined>();const [filterLabel,setFilterLabel]=useState('');
  const [mediaFilter,setMediaFilter]=useState<MobileLibraryMediaFilter>('all');
  const [watchFilter,setWatchFilter]=useState<WatchFilter>('all');const [collection,setCollection]=useState<MobileLibraryCollection>('my-list');
  const [progressValue,setProgressValue]=useState(0);const [progressLabel,setProgressLabel]=useState('Preparing…');const [completion,setCompletion]=useState<Completion|null>(null);const [details,setDetails]=useState<Record<string,any>|null>(null);const [expanded,setExpanded]=useState(false);
  const [progressStarted,setProgressStarted]=useState(0);const [progressDeadline,setProgressDeadline]=useState<number|null>(null);
  // Keep presentation state at the operation owner, not the modal subtree.
  // A theme/layout/native-modal remount cannot restart the percentage clock.
  const shownRef=useRef(0);const progressEpoch=useRef(0);const [shown,setShown]=useState(0);
  const step=(value:number,label:string)=>{setProgressValue(value);setProgressLabel(label);};
  const startProgress=(started:number,label:string)=>{progressEpoch.current++;shownRef.current=0;setShown(0);setProgressStarted(started);setProgressDeadline(null);step(0,label);setPage('progress');};
  const completeProgress=(started:number,label:string)=>{const deadline=exchangeProgressDeadline(started,Date.now());setProgressDeadline(deadline);step(100,label);return progressHold(deadline);};
  useEffect(()=>{
    if(page!=='progress')return;
    const epoch=progressEpoch.current;
    const finish=progressValue===100&&progressDeadline!==null?{from:shownRef.current,at:Date.now(),end:progressDeadline-100}:undefined;
    const update=()=>{if(epoch!==progressEpoch.current)return;const next=exchangeProgressAt(Date.now(),progressStarted,progressValue,shownRef.current,finish);if(next!==shownRef.current){shownRef.current=next;setShown(next);}};
    update();const timer=setInterval(update,50);return()=>clearInterval(timer);
  },[page,progressValue,progressStarted,progressDeadline]);
  const [review,setReview]=useState<Review|null>(null);const [selected,setSelected]=useState<ExchangeDomain[]>([]);
  const [plan,setPlan]=useState<ExchangeImportPlan|null>(null);const generation=useRef(0);
  const [reviewBack,setReviewBack]=useState<Page>('share');const [reviewLabel,setReviewLabel]=useState('');
  const [exportKind,setExportKind]=useState<'share'|'save'>('share');
  const finish=useCallback(()=>{generation.current++;setPage('closed');setPlan(null);setReview(null);setSelected([]);setCompletion(null);setDetails(null);setExpanded(false);},[setPage]);
  const close=useCallback(()=>{if(!busyRef.current)finish();},[finish]);
  const showMessage=(text:string,title='Library',reference:string|null=null)=>{setMessage(text);setMessageTitle(title);setMessageReference(reference);setPage('message');};
  const current=()=>{const p=latest.current;if(!p.ready||!p.storage||!p.session||!p.isAdmissionOpen()||isLibraryRuntimeTransitionActiveV1())throw Error('LIBRARY_BUSY');return p;};
  useEffect(()=>{clearPendingLibrarySelection();generation.current++;setPage('closed');setPlan(null);setReview(null);setSelected([]);setCompletion(null);setDetails(null);setExpanded(false);},[profile.session]);
  useEffect(()=>()=>{generation.current++;},[]);
  const beginExport=(kind:Review['kind'],action:'save'|'share',keys?:readonly string[],scope:ExchangeShareScope='all',label='',returnTo:Page='share')=>{
    if(busyRef.current)return;
    const version=generation.current;const started=Date.now();
    void run(async()=>{
      setCompletion(null);setDetails(null);setExpanded(false);setExportKind(action);setReviewBack(returnTo);setReviewLabel(label);startProgress(started,action==='save'?'Gathering your library…':'Preparing your stories…');
      try{const p=current();await pause(80);if(version!==generation.current||current().session!==p.session)return;
        const raw=captureExchangeExportRaw(p.storage!,kind,keys);step(35,'Stories gathered');await pause(40);
        const data=createLibraryExchangeV1(raw,kind,keys);step(80,'Checking your file');const file=decodeLibraryExchangeV1(data.text);
        if(version!==generation.current||current().session!==p.session)return;
        const next={...data,kind,epoch:p.session,filename:exchangeFilename(file,scope,label),shareScope:scope,titleName:scope==='title'?file.myList[0]?.title??undefined:undefined};
        await completeProgress(started,action==='save'?'Preparing your backup…':'Preparing your stories…');
        if(version!==generation.current||current().session!==p.session)return;
        setReview(next);setExportKind(action);setPage('export-review');
      }catch(error){if(version!==generation.current)return;const reference=libraryExchangeReference(error);const large=['LX-LIMIT','LX-STORAGE-SIZE','LX-FILE-SIZE','LX-RECORD-LIMIT'].includes(reference);
        showMessage(large?'Your library is too large for one file. Nothing was changed.':'Your library hasn’t changed. Please try again.',action==='share'?'Couldn’t share stories':'Couldn’t prepare backup',reference);}
    });
  };
  const acceptFile=(text:string)=>{
    try{const p=current();const file=decodeLibraryExchangeV1(text);setCompletion(null);setDetails(null);setExpanded(false);setReview({text,kind:file.kind,counts:exchangeCounts(file),omitted:0,metadataOmitted:0,epoch:p.session});
      setSelected(file.kind==='my-list'?['myList']:[]);setPlan(null);setPage('import-review');}
    catch{showMessage('This file couldn’t be opened. Make sure it was saved by a compatible version of Orion. Nothing was imported.');}
  };
  const callbacks=useRef({beginExport,acceptFile});callbacks.current={beginExport,acceptFile};
  useEffect(()=>{
    const open=()=>{const r=takeLibraryExchangeRequest();if(!r||busyRef.current||!latest.current.ready)return;
      generation.current++;setPlan(null);setReview(null);setSelected([]);
      if(r.kind==='title'||r.kind==='selected')callbacks.current.beginExport('my-list','share',r.keys,r.kind==='title'?'title':'selected');else{setFiltered(r.filteredKeys);setFilterLabel(r.filterLabel??'');setMediaFilter('all');setWatchFilter('all');setCollection(r.collection??'my-list');setPage('menu');}};
    const unsubscribe=subscribeLibraryExchangeRequests(open);open();return unsubscribe;
  },[profile.ready]);
  const incomingCheck=useRef<(()=>void)|null>(null);
  useEffect(()=>{
    if(!profile.ready||!native())return;
    let alive=true,reading=false;
    let held:{text:string;epoch:typeof profile.session}|null=null;
    const idle=()=>!busyRef.current&&pageRef.current==='closed'&&latest.current.ready;
    const present=(text:string)=>{generation.current++;callbacks.current.acceptFile(text);};
    const check=async()=>{if(!alive||reading||!idle())return;
      if(held){const value=held;held=null;if(latest.current.session===value.epoch)present(value.text);return;}
      reading=true;const epoch=latest.current.session;
      try{const text=await native()!.takeIncoming();if(alive&&latest.current.session===epoch&&text!==null){if(idle())present(text);else held={text,epoch};}}
      catch{if(alive&&latest.current.session===epoch&&idle()){pageRef.current='message';showMessage('Open Import Library to choose the file again. Nothing was imported.','Couldn’t open your file','LX-NATIVE');}}
      finally{reading=false;}
    };
    const events=DeviceEventEmitter.addListener('OrionLibraryIncoming',()=>void check());
    const app=AppState.addEventListener('change',state=>{if(state==='active')void check();});incomingCheck.current=()=>void check();void check();
    return()=>{alive=false;held=null;incomingCheck.current=null;events.remove();app.remove();};
  },[profile.ready,profile.session]);
  useEffect(()=>{if(page==='closed'&&!busy)incomingCheck.current?.();},[page,busy]);
  const run=async(work:()=>Promise<void>)=>{if(busyRef.current)return;busyRef.current=true;setBusy(true);try{await work();}finally{busyRef.current=false;setBusy(false);}};
  const pick=()=>void run(async()=>{
    const module=native();if(!module){showMessage('Library files aren’t available on this device.');return;}
    let p;try{p=current();}catch{showMessage('Your library is busy. Please try again in a moment.');return;}
    const version=generation.current;
    try{const text=await module.pick();if(version!==generation.current||latest.current.session!==p.session)return;if(text!==null)acceptFile(text);}
    catch{if(version===generation.current)showMessage('The file could not be read. Nothing was imported.');}
  });
  const exportFile=(shareBackup=false)=>void run(async()=>{
    const module=native();if(!review||!module){showMessage('Library files aren’t available on this device.');return;}
    const version=generation.current;const sharing=shareBackup||exportKind==='share';
    try{if(current().session!==review.epoch)throw Error('LIBRARY_CHANGED');const name=review.filename;if(!name)throw Error('LIBRARY_CHANGED');
      // The preparation was verified before review. Retire Orion's modal before native UI.
      setPage('closed');await pause(reducedMotion?80:320);
      if(version!==generation.current||current().session!==review.epoch)return;
      const result=sharing?await module.share(review.text,name):await module.save(review.text,name);
      if(version!==generation.current||latest.current.session!==review.epoch)return;
      if(result===null){setPage(shareBackup?'complete':'export-review');return;}
      if(result!==true)throw Error('LIBRARY_FILE_UNAVAILABLE');
      if(sharing){if(review.shareScope==='selected')signalLibrarySelection('shared');finish();return;}
      if(version!==generation.current||current().session!==review.epoch)return;
      setCompletion({kind:'backup',added:0,existing:0,received:decodeLibraryExchangeV1(review.text).myList});setPage('complete');}
    catch{if(version===generation.current)showMessage('Your library hasn’t changed. Please try again.',sharing?'Couldn’t share stories':'Couldn’t save backup','LX-NATIVE');}
  });
  const prepare=(mode:'merge'|'replace')=>{
    if(!review||!selected.length)return;
    try{const p=current();if(p.session!==review.epoch)throw Error('LIBRARY_CHANGED');setPlan(planLibraryExchangeImportV1(captureExchangeRaw(p.storage!),review.text,selected,mode));setPage('confirm');}
    catch{showMessage('Nothing was imported. Try again.','Couldn’t prepare import','LX-IMPORT');}
  };
  const apply=(sharedStory=false)=>void run(async()=>{
    if(!review||(!plan&&!sharedStory))return;const version=generation.current;const started=Date.now();
    startProgress(started,sharedStory?'Checking your stories…':'Checking your backup…');
    let dispatched=false;
    try{const p=current();if(p.session!==review.epoch)throw Error('LIBRARY_CHANGED');await pause(80);if(version!==generation.current||current().session!==p.session)return;
      const selectedPlan=sharedStory?planLibraryExchangeImportV1(captureExchangeRaw(p.storage!),review.text,['myList'],'merge'):plan!;
      const file=decodeLibraryExchangeV1(review.text);const previous=JSON.parse(selectedPlan.before.saved??'{}');const received=file.myList.filter(v=>selectedPlan.selected.includes('myList'));
      const added=received.filter(v=>!Object.prototype.hasOwnProperty.call(previous,`${v.mediaType}_${v.mediaId}`)).length;
      step(25,'Stories checked');
      if(version!==generation.current||current().session!==p.session)return;
      step(50,sharedStory?'Adding to My List…':'Restoring your library…');dispatched=true;
      const result=await p.importLibrary(selectedPlan);if(version!==generation.current)return;
      if(result!=='committed'&&result!=='unchanged'){
        showMessage(result==='stale'?'Your library changed. Open the file again.':result==='blocked'?'Your library is busy. Nothing was imported.':'Reopen Orion before trying again. Don’t clear app data.','Import needs attention','LX-IMPORT');return;
      }
      step(80,sharedStory?'Getting title details…':'Library saved');
      const fetched=sharedStory&&received.length===1?await titleDetails(received[0],network.remoteReady):null;
      if(version!==generation.current)return;
      await completeProgress(started,'Finishing up…');
      if(version!==generation.current)return;setDetails(fetched);setExpanded(false);
      setCompletion({kind:sharedStory?'received':'restored',added,existing:received.length-added,received,sharedAvailable:sharedStory&&received.some(v=>!Object.prototype.hasOwnProperty.call(previous,`${v.mediaType}_${v.mediaId}`)||previous[`${v.mediaType}_${v.mediaId}`]?.sharedFromOrion===true)});setPage('complete');}
    catch{if(version===generation.current)showMessage(dispatched?'Reopen Orion before trying again. Don’t clear app data.':'Nothing was imported. Please try again.', 'Import needs attention','LX-IMPORT');}
  });
  const action=(label:string,onPress:()=>void,role:OrionDialogAction['role']='secondary',disabled=false,icon?:OrionDialogAction['icon']):OrionDialogAction=>({label,onPress,role,disabled:disabled||busy,icon});
  const cancel=action('Cancel',close,'cancel');const back=(target:Page)=>action('Back',()=>setPage(target),'cancel',false,'chevron-back-outline');
  let title='',copy='',actions:OrionDialogAction[]=[],icon:OrionDialogAction['icon']='folder-open-outline';
  const ordered=useMemo(()=>savedOrder.map(k=>saved[k]).filter(Boolean),[saved,savedOrder]);
  const chosenRows=useMemo(()=>filterMobileLibraryItems(filterMobileLibraryCollection(ordered,collection),mediaFilter).filter(item=>watchFilter==='all'||savedItemWatchState(watched,item)===watchFilter),[ordered,collection,mediaFilter,watchFilter,watched]);
  const chosenKeys=chosenRows.map(item=>`${item.media_type||'movie'}_${item.id}`);
  const label=[collection==='shared'?'Shared':'',mediaFilter==='movie'?'Movies':mediaFilter==='tv'?'TV & Anime':'',watchFilter==='watched'?'Watched':watchFilter==='unwatched'?'Unwatched':''].filter(Boolean).join(' - ')||'All';
  const file=useMemo(()=>review?decodeLibraryExchangeV1(review.text):null,[review]);
  const startManual=()=>{finish();router.navigate({pathname:'/library',params:{tab:'saved'}});signalLibrarySelection('start');};
  const navigate=(shared:boolean)=>{finish();if(shared)router.navigate({pathname:'/library',params:{tab:'saved',collection:'shared',mediaFilter:'all',watchedFilter:'all'}});else if(completion?.received[0]){const first=completion.received[0];router.push({pathname:'/media/[id]',params:{id:String(first.mediaId),type:first.mediaType}});}};
  const rows=(c:ExchangeCounts)=>[['Saved stories',c.myList],['Watched',c.watched],['Watch history',c.history],['Resume positions',c.progress],['Source preferences',c.affinity]] as const;
  const stats=(c:ExchangeCounts)=> <View style={{marginTop:12,gap:6}}>{rows(c).map(([name,value])=><View key={name} style={{flexDirection:'row',justifyContent:'space-between',gap:8}}><Text style={{color:theme.textSecondary,flex:1}}>{name}</Text><Text style={{color:theme.text,fontWeight:'700'}}>{value}</Text></View>)}{file?.kind==='personal-backup'&&<View style={{flexDirection:'row',justifyContent:'space-between'}}><Text style={{color:theme.textSecondary}}>Shared (in My List)</Text><Text style={{color:theme.text,fontWeight:'700'}}>{file.myList.filter(v=>v.shared===true).length}</Text></View>}</View>;
  const chips=<T extends string>(heading:string,values:readonly {id:T;label:string}[],value:T,select:(value:T)=>void)=><View style={{gap:6,marginTop:12}}><Text style={{color:theme.text,fontWeight:'700'}}>{heading}</Text><View accessibilityRole="radiogroup" style={{flexDirection:'row',flexWrap:'wrap',gap:6}}>{values.map(v=><Pressable key={v.id} accessibilityRole="radio" accessibilityState={{checked:v.id===value,disabled:busy}} disabled={busy} onPress={()=>select(v.id)} style={{minHeight:44,paddingHorizontal:10,justifyContent:'center',borderRadius:18,borderWidth:1,borderColor:v.id===value?theme.accent:theme.border,backgroundColor:v.id===value?theme.accentSoft:theme.surface}}><Text style={{color:theme.text,fontWeight:v.id===value?'700':'500'}}>{v.label}</Text></Pressable>)}</View></View>;
  if(page==='menu'){title='Library management';actions=[action('Share stories',()=>setPage('share'),'secondary',false,'share-social-outline'),action('Export Library',()=>beginExport('personal-backup','save'),'secondary',false,'download-outline'),action('Import Library',pick,'secondary',false,'document-outline'),cancel];}
  if(page==='share'){title='Share stories';icon='share-social-outline';actions=[action(collection==='shared'?'Share received stories':'Share My List',()=>collection==='shared'?beginExport('my-list','share',filterMobileLibraryCollection(ordered,'shared').map(v=>`${v.media_type||'movie'}_${v.id}`),'filtered','Shared'):beginExport('my-list','share'),'primary',collection==='shared'?!ordered.some(v=>v.sharedFromOrion===true):!ordered.length,'share-social-outline'),...(filtered!==undefined&&filterLabel!=='All'?[action('Share current filters',()=>beginExport('my-list','share',filtered,'filtered',filterLabel),'secondary',!filtered.length,'filter-outline')]:[]),action('Choose filters',()=>setPage('filters'),'secondary',false,'filter-outline'),action('Select titles',startManual,'secondary',!ordered.length,'checkbox-outline'),back('menu')];}
  if(page==='filters'){title='Choose stories';icon='filter-outline';actions=[action('Continue',()=>beginExport('my-list','share',chosenKeys,'filtered',label,'filters'),'primary',!chosenKeys.length),back('share')];}
  if(page==='export-review'&&review){const sharing=exportKind==='share';title=sharing?(review.shareScope==='title'?'Share story':'Share stories'):'Back up your Library';icon=sharing?'share-social-outline':'download-outline';copy=sharing?(review.shareScope==='title'?'':review.shareScope==='selected'?`${review.counts.myList} selected titles`:reviewLabel&&reviewLabel!=='All'?`${review.counts.myList} titles · ${reviewLabel.split(' - ').join(' · ')}`:plural(review.counts.myList,'story','stories')):'Keep this personal backup private.';actions=[action(sharing?'Share':'Save backup',()=>exportFile(),'primary',false,sharing?'share-social-outline':'download-outline'),review.shareScope==='title'?cancel:review.shareScope==='selected'?action('Back',close,'cancel',false,'chevron-back-outline'):back(sharing?reviewBack:'menu')];}
  if(page==='import-review'&&review){const sharing=review.kind==='my-list';title=sharing?(review.counts.myList===1?'A story shared with you':'Stories shared with you'):'Restore your Library';icon=sharing?'people-outline':'document-outline';copy=sharing?(review.counts.myList===1?'':plural(review.counts.myList,'story','stories')):'Choose what to restore.';actions=sharing?[action('Add to My List',()=>apply(true),'primary',!review.counts.myList),cancel]:[action('Review merge',()=>prepare('merge'),'primary',!selected.length),action('Review replacement',()=>prepare('replace'),'secondary',!selected.length),cancel];}
  if(page==='confirm'&&plan){title=plan.mode==='replace'?'Replace selected collections?':'Merge your libraries?';icon=plan.mode==='replace'?'alert-circle-outline':'albums-outline';copy=plan.mode==='replace'?'Selected collections in this library will be replaced. Save a backup first.':'Keep existing saved and watched titles; add newer viewing activity.';actions=[action(plan.mode==='replace'?'Replace selected collections':'Merge selected collections',()=>apply(),plan.mode==='replace'?'destructive':'primary'),back('import-review'),cancel];}
  if(page==='message'){title=messageTitle;copy=message;icon='information-circle-outline';actions=[action('Done',close,'primary')];}
  if(page==='progress'){title=progressLabel.includes('backup')||progressLabel.includes('Backup')||exportKind==='save'&&review?.kind==='personal-backup'?'Your library backup':'Your stories';icon='sparkles-outline';}
  if(page==='complete'&&completion){title=completion.kind==='backup'?'Backup saved':completion.kind==='restored'?'Library restored':completion.added?'Added to your Library':'Already in your Library';icon='checkmark-circle-outline';actions=completion.kind==='received'?[...(completion.received.length===1?[action('View title',()=>navigate(false),'primary')]:[]),...(completion.sharedAvailable?[action('View Shared titles',()=>navigate(true),completion.received.length===1?'secondary':'primary')]:[]),action('Done',close,'cancel')]:completion.kind==='backup'?[action('Share backup',()=>setPage('backup-share-review'),'secondary'),action('Done',close,'primary')]:[action('Done',close,'primary')];}
  if(page==='backup-share-review'){title='Share your backup?';copy='This includes private viewing activity. Share only with someone you trust.';actions=[action('Share backup',()=>exportFile(true),'primary'),back('complete')];}
  const bullet=(text:string)=><Text key={text} style={{color:theme.textSecondary,lineHeight:20}}>•  {text}</Text>;
  return <OrionDialog visible={page!=='closed'} title={title} message={copy} icon={icon} accessibleReviewLayout themedCollectionLayout pinCollectionActions={page==='complete'} hideCollectionIcon={page==='complete'} collectionPage={page==='closed'||page==='progress'?undefined:page} actions={actions} onDismiss={close} dismissible={!busy}>
    {page==='message'&&messageReference&&<Text style={{color:theme.textSecondary,fontSize:12,marginTop:10}}>Reference: {messageReference}</Text>}
    {page==='filters'&&<>{chips<MobileLibraryCollection>('Collection',[{id:'my-list',label:'My List'},{id:'shared',label:'Shared'}],collection,setCollection)}{chips<MobileLibraryMediaFilter>('Media',[{id:'all',label:'All'},{id:'movie',label:'Movies'},{id:'tv',label:'TV & Anime'}],mediaFilter,setMediaFilter)}{chips<WatchFilter>('Watched status',[{id:'all',label:'All'},{id:'unwatched',label:'Unwatched'},{id:'watched',label:'Watched'}],watchFilter,setWatchFilter)}<Text accessibilityLiveRegion="polite" style={{color:theme.accent,fontWeight:'700',marginTop:12}}>{plural(chosenKeys.length,'story','stories')} selected</Text></>}
    {(page==='export-review'||page==='import-review')&&review&&file&&<><ExchangeStoryArt items={file.myList}/>{file.kind==='personal-backup'&&stats(review.counts)}{page==='export-review'&&file.kind==='personal-backup'&&<View style={{gap:4,marginTop:12}}>{bullet('Downloads and account details are not included.')}{!!review.supersededPositions&&bullet(`${plural(review.supersededPositions,'older resume position')} skipped because ${review.supersededPositions===1?'its story is':'their stories are'} already watched.`)}{review.omitted>(review.supersededPositions??0)&&bullet(`${plural(review.omitted-(review.supersededPositions??0),'item')} couldn’t be included. Your original library is unchanged.`)}{!!review.metadataOmitted&&bullet('Some artwork or title details couldn’t be included.')}</View>}{page==='export-review'&&file.kind==='my-list'&&!!review.metadataOmitted&&bullet('Some artwork couldn’t be included.')}</>}
    {page==='import-review'&&review?.kind==='my-list'&&<Text style={{color:theme.textSecondary,marginTop:12}}>Adds to My List. May sync to your other devices.</Text>}
    {page==='import-review'&&review?.kind==='personal-backup'&&<View style={{gap:8,marginTop:12}}>{EXCHANGE_DOMAINS.map(d=><Pressable key={d} accessibilityRole="checkbox" accessibilityState={{checked:selected.includes(d),disabled:busy}} disabled={busy} onPress={()=>setSelected(s=>s.includes(d)?s.filter(x=>x!==d):[...s,d])} style={{minHeight:48,padding:12,flexDirection:'row',alignItems:'center',gap:10,borderWidth:1,borderColor:theme.border,borderRadius:12}}><Ionicons name={selected.includes(d)?'checkbox-outline':'square-outline'} size={23} color={selected.includes(d)?theme.accent:theme.textSecondary}/><Text style={{color:theme.text,flex:1}}>{labels[d]}</Text></Pressable>)}</View>}
    {page==='confirm'&&plan&&<View style={{gap:6,marginTop:12}}>{bullet(`Selected: ${plan.selected.map(d=>labels[d]).join(', ')}`)}{changeSummary(plan).split('\n').map(bullet)}{bullet('Other collections stay as they are.')}{bullet('If Orion Cloud sync is on, changes may also appear there.')}</View>}
    {page==='progress'&&<ExchangeProgress shown={shown} label={progressLabel}/>}
    {page==='complete'&&completion&&review&&<><ExchangeCheck/><ExchangeStoryArt items={completion.received} details={details} expanded={expanded} onExpand={()=>setExpanded(v=>!v)}/>{completion.kind==='received'?<View style={{gap:5,marginTop:12}}>{completion.received.length>1&&bullet(`${plural(completion.added,'story','stories')} added`)}{!!completion.existing&&bullet(`${completion.existing} already saved`)}</View>:completion.kind==='backup'?<>{stats(review.counts)}<Text style={{color:theme.textSecondary,marginTop:10}}>{review.filename}</Text></>:<View style={{gap:5,marginTop:12}}>{plan&&changeSummary(plan).split('\n').map(bullet)}</View>}</>}
  </OrionDialog>;
}
