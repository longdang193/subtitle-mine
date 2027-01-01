// YouTube Smart Merge acquires only caption URLs actually advertised by the
// active player. Runs BEFORE the ordinary timedtext observation hook so these
// supporting requests cannot replace the player's actual original CC track.
(() => {
  const pageFetch=window.fetch,origin=location.origin,limit=8*1024*1024;
  const id=()=>location.pathname==='/watch'?new URL(location.href).searchParams.get('v'):null;
  const baseLanguage=x=>typeof x==='string'&&/^[a-z]{2}(?:[-_][a-z0-9]{2,8})*$/i.test(x)?x.slice(0,2).toLowerCase():'';
  const bounded=(x,n)=>typeof x==='string'?x.slice(0,n):'';
  const sourceIdentity=url=>JSON.stringify(['v','lang','kind','name','id'].map(k=>(url.searchParams.get(k)||'').slice(0,100)));
  // Native YouTube adds player client context and proof-of-origin fields to
  // the advertised signed URL. Admit only the observed successful response:
  // every advertised parameter/value stays exact, additional parameters may
  // only be the verified native context keys. Never copy or synthesize tokens.
  const nativeExtras=new Set(['fmt','pot','potc','c','cbr','cbrver','cos','cosver','cplatform','cplayer','cver','xobt','xorb','xovt']);
  function matchesAdvertised(observed,advertised){
    if(observed.origin!==advertised.origin||observed.pathname!==advertised.pathname||observed.username||observed.password)return false;
    for(const k of new Set(advertised.searchParams.keys()))if(k!=='fmt'&&JSON.stringify(observed.searchParams.getAll(k))!==JSON.stringify(advertised.searchParams.getAll(k)))return false;
    for(const k of new Set(observed.searchParams.keys()))if(!advertised.searchParams.has(k)&&(!nativeExtras.has(k)||observed.searchParams.getAll(k).length!==1))return false;
    return true;
  }
  function trackBinding(url){const u=new URL(url.href);u.hash='';u.searchParams.delete('fmt');u.searchParams.sort();return u.href}
  const visibleName=x=>bounded(x?.simpleText||x?.runs?.map(r=>r?.text||'').join(''),150);
  function playerContext(fallback){
    const videoId=id(),player=document.querySelector('#movie_player');if(!videoId||!player||player.matches('.ad-showing,.ad-interrupting'))return null;
    try{
      const response=player.getPlayerResponse?.()||window.ytInitialPlayerResponse;
      if(response?.videoDetails?.videoId!==videoId)return null;
      const list=response.captions?.playerCaptionsTracklistRenderer,raw=list?.captionTracks;
      if(!Array.isArray(raw)||raw.length>100)return null;
      const audio=player.getAudioTrack?.();
      const audioLanguage=baseLanguage(audio?.languageCode||audio?.getLanguageCode?.()||audio?.id?.split('.')[0]||'');
      const audioId=bounded(audio?.id,150),language=audioLanguage||baseLanguage(fallback);if(!language)return null;
      const audioTracks=Array.isArray(list?.audioTracks)?list.audioTracks:[],available=player.getAvailableAudioTracks?.();
      const multi=audioTracks.length>1||Array.isArray(available)&&available.length>1;
      const matches=audioId?audioTracks.filter(t=>t.audioTrackId===audioId||t.id===audioId):[];
      const activeAudio=matches.length===1?matches[0]:null;
      // Actual private-video metadata: one anonymous caption group with exact
      // caption indices, an active audio ID, and no competing audio inventory.
      // This verifies the association, not the spoken language.
      const offeredId=Array.isArray(available)&&available.length===1?(available[0]?.id||available[0]?.audioTrackId):null;
      const sole=audioId&&!multi&&(!offeredId||offeredId===audioId)&&audioTracks.length===1&&!audioTracks[0]?.audioTrackId&&!audioTracks[0]?.id?audioTracks[0]:null;
      const associated=activeAudio||sole;
      const indices=Array.isArray(associated?.captionTrackIndices)&&associated.captionTrackIndices.length>0&&associated.captionTrackIndices.every(i=>Number.isInteger(i)&&i>=0&&i<raw.length)?new Set(associated.captionTrackIndices):null;
      const nonDialogue=t=>/commentary|kommentar|audiodescription|audio description|h[oö]rfilm|descriptive audio/i.test([typeof t?.name==='string'?t.name:visibleName(t?.name),typeof t?.displayName==='string'?t.displayName:visibleName(t?.displayName),t?.kind,t?.vssId,t?.audioTrackId,t?.id].filter(Boolean).join(' '));
      let associationBlocked=multi&&(!indices||!audioLanguage)||audioTracks.some(t=>t?.audioTrackId||t?.id)&&(!activeAudio||!indices)||nonDialogue(audio)||nonDialogue(associated);
      const tracks=[],identityCounts=new Map();for(const t of raw){try{const u=new URL(t.baseUrl);if(u.origin!==origin||u.pathname!=='/api/timedtext'||u.username||u.password||u.searchParams.has('tlang')||u.searchParams.get('v')!==videoId)continue;const key=sourceIdentity(u);identityCounts.set(key,(identityCounts.get(key)||0)+1)}catch{}}
      for(const [i,t] of raw.entries()){
        if(associationBlocked||indices&&!indices.has(i)||nonDialogue(t))continue;
        if(baseLanguage(t?.languageCode)!==language||typeof t.baseUrl!=='string')continue;
        let url;try{url=new URL(t.baseUrl)}catch{continue}
        if(url.origin!==origin||url.pathname!=='/api/timedtext'||url.username||url.password||url.searchParams.get('v')!==videoId||url.searchParams.has('tlang')||baseLanguage(url.searchParams.get('lang'))!==language)continue;
        const key=JSON.stringify([bounded(t.vssId,100),bounded(t.languageCode,40),bounded(t.kind,20),bounded(url.searchParams.get('name'),100),i]);
        const identity=sourceIdentity(url);
        url.searchParams.set('fmt','json3');
        tracks.push({key,sourceIdentity:identity,label:visibleName(t.name)||t.languageCode+(t.kind==='asr'?' (auto-generated)':''),auto:t.kind==='asr',lang:language,url:url.href,selector:{languageCode:t.languageCode,kind:t.kind||'',vss_id:bounded(t.vssId,100),...(url.searchParams.get('name')?{name:bounded(url.searchParams.get('name'),100)}:{})}});
      }
      if(!tracks.length&&(multi||indices||raw.some(nonDialogue)))associationBlocked=true;
      const title=bounded(response.videoDetails.title,250),audioKey=JSON.stringify([audioLanguage,audioId,language,!!associationBlocked,indices?[...indices].sort((a,b)=>a-b):null]);
      return {videoId,audioKey,audioLanguage,language,title,player,media:player.querySelector?.('video')||null,tracks,associationBlocked:!!associationBlocked,audioVerified:!!audioId&&(!!audioLanguage||!!sole&&!!indices)&&!associationBlocked,multi,identityCounts};
    }catch{return null}
  }
  // Synchronous MAIN-world observation shared with the ordinary caption hook.
  // Only an actual verified active audio and an unambiguous exact track
  // association can authorize reuse. Captured before network dispatch and
  // compared again at response time; no signed URLs or payloads are exported.
  window.SubtitleMineCaptionProvenance=url=>{
    const context=playerContext(url.searchParams.get('lang'));if(!context?.audioVerified||url.origin!==origin||url.searchParams.get('v')!==context.videoId||baseLanguage(url.searchParams.get('lang'))!==context.language)return null;
    const identity=sourceIdentity(url),matches=context.tracks.filter(t=>t.sourceIdentity===identity);
    if(matches.length===1&&context.identityCounts.get(identity)===1&&matchesAdvertised(url,new URL(matches[0].url)))return {audioKey:context.audioKey,trackKey:matches[0].key};
    // The existing original fallback is safe only when a known single audio
    // is active and no advertised track identity is available at all.
    if(!context.multi&&!context.tracks.length&&!context.identityCounts.size)return {audioKey:context.audioKey,trackKey:'current'};
    return null;
  };
  const observedTracks=new Map();let observedContext='',observedPlayer=null,observedMedia=null,nativeCapture=null;
  function syncObserved(context){const k=context?context.videoId+'|'+context.audioKey:'';if(k!==observedContext||context?.player!==observedPlayer||(context?.media||null)!==observedMedia){observedTracks.clear();observedContext=k;observedPlayer=context?.player||null;observedMedia=context?.media||null}}
  const nativeSelection=player=>{try{return player.getOption?.('captions','track')||null}catch{return null}};
  const snapshotSelection=player=>{const current=nativeSelection(player);if(!current)return null;try{return structuredClone(current)}catch{return {...current}}};
  const kind=x=>x==='manual'?'':x||'';
  function selectionMatches(selection,selector){
    if(!selection||!selector||selection.languageCode!==selector.languageCode||kind(selection.kind)!==kind(selector.kind))return false;
    const a=selection.vss_id||selection.vssId,b=selector.vss_id||selector.vssId;
    if(a&&b&&a!==b)return false;
    return !selector.name||selection.name===selector.name;
  }
  function cachedObserved(context,t){syncObserved(context);const r=observedTracks.get(t.key);return r&&r.binding===trackBinding(new URL(t.url))?r.text:null}
  // Ordinary hook invokes this only for its validated, successfully received
  // caption text. Recheck exact provenance in the current player before use.
  // Suppress only our own target/restoration responses, not unrelated user CC.
  window.SubtitleMineObserveCaption=(url,text,proof,order)=>{
    const context=playerContext(url.searchParams.get('lang'));syncObserved(context);
    if(!context||!proof||proof.audioKey!==context.audioKey||typeof text!=='string'||text.length>limit||!Number.isSafeInteger(order)||order<1)return false;
    const t=context.tracks.find(x=>x.key===proof.trackKey);
    if(!t||!matchesAdvertised(url,new URL(t.url)))return false;
    const binding=trackBinding(new URL(t.url)),previous=observedTracks.get(t.key);
    if(!previous||previous.binding!==binding||previous.order<=order){observedTracks.delete(t.key);observedTracks.set(t.key,{binding,text,order});while(observedTracks.size>2||[...observedTracks.values()].reduce((n,r)=>n+r.text.length,0)>limit)observedTracks.delete(observedTracks.keys().next().value)}
    else text=previous.text;
    const capture=nativeCapture;
    if(!capture||context.videoId!==capture.videoId||context.audioKey!==capture.audioKey)return false;
    if(capture.stage==='reading'&&t.key===capture.key){if(sameContext(capture)&&selectionMatches(nativeSelection(capture.player),t.selector))capture.resolve(text);else capture.reject?.(Error('track_empty'));return true}
    if(capture.stage==='restoring'&&t.key===capture.restoreKey){capture.restoreDone?.();return true}
    return false;
  };
  function sameContext(c){const live=playerContext(c.language);return live&&live.videoId===c.videoId&&live.audioKey===c.audioKey&&live.player===c.player&&live.media===c.media}
  // Called at most once per empty advertised response; serialize temporary
  // native selection (no seeks/play/pause), then restore exact prior CC object.
  async function acquireNative(context,t,signal,initialSelection){
    if(nativeCapture||!context.audioVerified||signal.aborted)throw Error('track_empty');
    const player=document.querySelector('#movie_player'),current=nativeSelection(player);
    if(typeof player?.setOption!=='function'||!current?.languageCode||!selectionMatches(current,initialSelection)||player.querySelector?.('.ytp-subtitles-button')?.getAttribute('aria-pressed')==='false')throw Error('track_empty');
    const original=snapshotSelection(player);
    const restoreMatches=context.tracks.filter(x=>selectionMatches(original,x.selector));
    if(restoreMatches.length!==1)throw Error('track_empty');
    const restoreKey=restoreMatches[0].key,capture={videoId:context.videoId,audioKey:context.audioKey,language:context.language,player,media:context.media,key:t.key,restoreKey,stage:'reading',resolve:null,reject:null,restoreDone:null};
    nativeCapture=capture;let timeout,abort,result,restoredOK=true;
    try{
      const data=new Promise((resolve,reject)=>{capture.resolve=resolve;capture.reject=reject;abort=()=>reject(Error('track_empty'));signal.addEventListener('abort',abort,{once:true});timeout=setTimeout(abort,8000)});
      if(selectionMatches(original,t.selector)){
        if(!player.getOptions?.('captions')?.includes('reload'))throw Error('track_empty');
        player.setOption('captions','reload',true);
      }else player.setOption('captions','track',t.selector);
      if(!selectionMatches(nativeSelection(player),t.selector))throw Error('track_empty');
      result=await data;if(!sameContext(capture)||!selectionMatches(nativeSelection(player),t.selector))throw Error('track_empty');
    }finally{
      clearTimeout(timeout);if(abort)signal.removeEventListener('abort',abort);
      // User may have navigated or changed audio/CC mid-request. Never restore
      // over another video or a user-selected, different native caption.
      if(restoreKey!==t.key&&sameContext(capture)&&selectionMatches(nativeSelection(player),t.selector)){
        capture.stage='restoring';let doneTimer;
        try{await new Promise(resolve=>{capture.restoreDone=resolve;doneTimer=setTimeout(resolve,2000);player.setOption('captions','track',original)})}catch{}finally{clearTimeout(doneTimer)}
      }
      if(!sameContext(capture)||!selectionMatches(nativeSelection(player),original))restoredOK=false;
      if(nativeCapture===capture)nativeCapture=null;
    }
    if(!restoredOK)throw Error('track_empty');return result;
  }
  let session=null,watchTimer=null,bindingMemo=null,bindingSequence=0;const jobs=new Map();
  // Exact advertised bindings stay inside MAIN; expose only ephemeral
  // revisions. Keep one bounded (<=100 tracks) current-video memo across
  // consent/Retry/continuation sessions. A counter reset per session would
  // falsely identify revision B as revision A after starting a new window.
  // Never reuse across a different video, active audio, player or media.
  function syncBindings(context){
    const same=bindingMemo&&bindingMemo.videoId===context.videoId&&bindingMemo.audioKey===context.audioKey&&bindingMemo.audioVerified===context.audioVerified&&bindingMemo.player===context.player&&bindingMemo.media===context.media;
    const previous=same?bindingMemo.bindings:new Map(),next=new Map();
    for(const t of context.tracks){
      const binding=trackBinding(new URL(t.url)),old=previous.get(t.key);
      next.set(t.key,old?.binding===binding?old:{binding,revision:String(++bindingSequence)});
    }
    bindingMemo={videoId:context.videoId,audioKey:context.audioKey,audioVerified:context.audioVerified,player:context.player,media:context.media,bindings:next};
    session.bindings=next;
    return [...session.fetched].every(([key,revision])=>next.get(key)?.revision===revision);
  }
  function stop(){clearTimeout(watchTimer);watchTimer=null;session=null;for(const c of jobs.values())c.abort();jobs.clear()}
  function post(kind,d,extra={}){window.postMessage({dualsub:kind,videoId:d.videoId,session:d.session,requestId:d.requestId,...extra},origin)}
  function monitor(){clearTimeout(watchTimer);if(!session)return;watchTimer=setTimeout(()=>{
    const s=session,live=playerContext(s.fallback);syncObserved(live);
    if(!live||live.videoId!==s.videoId||live.audioKey!==s.audioKey||s.audioVerified&&!live.audioVerified||live.player!==s.player||live.media!==s.media||!syncBindings(live)){post('smart-merge-invalidated',s);stop();return}monitor();
  },2000)}
  async function boundedText(response){
    if(response.status===401||response.status===403)throw Error('track_access');
    if(!response.ok||response.redirected)throw Error('track_unavailable');
    if(Number(response.headers.get('content-length'))>limit)throw Error('track_too_large');
    const reader=response.body?.getReader();if(!reader)throw Error('track_unavailable');
    let size=0;const chunks=[];try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();throw Error('track_too_large')}chunks.push(value)}}finally{reader.releaseLock()}
    const all=new Uint8Array(size);let offset=0;for(const chunk of chunks){all.set(chunk,offset);offset+=chunk.length}return new TextDecoder().decode(all);
  }
  window.addEventListener('message',e=>{
    const d=e.data;if(e.source!==window||e.origin!==origin||!d||!/^[-\w]{1,128}$/.test(d.videoId||'')||typeof d.session!=='string'||d.session.length>100||typeof d.requestId!=='string'||d.requestId.length>100)return;
    if(d.dualsub==='smart-merge-cancel'){if(session?.session===d.session)stop();return}
    if(d.videoId!==id())return;
    if(d.dualsub==='smart-merge-catalog'){
      const context=playerContext(d.fallback);syncObserved(context);if(!context){bindingMemo=null;post('smart-merge-catalog-result',d,{status:'unavailable'});return}
      if(session?.session!==d.session){stop();session={...d,audioKey:context.audioKey,audioVerified:context.audioVerified,player:context.player,media:context.media,nativeSelection:snapshotSelection(context.player),bindings:new Map(),fetched:new Map()}}
      else if(session.audioKey!==context.audioKey||session.audioVerified&&!context.audioVerified||session.player!==context.player||session.media!==context.media){post('smart-merge-invalidated',d);stop();return}
      if(!syncBindings(context)){post('smart-merge-invalidated',d);stop();return}
      monitor();post('smart-merge-catalog-result',d,{status:'ok',audioKey:context.audioKey,audioLanguage:context.audioLanguage,audioVerified:context.audioVerified,language:context.language,title:context.title,associationBlocked:context.associationBlocked,tracks:context.tracks.map(({url,selector,...t})=>({...t,bindingRevision:session.bindings.get(t.key).revision,observed:!!cachedObserved(context,{...t,url})}))});return;
    }
    if(d.dualsub!=='smart-merge-fetch'||session?.session!==d.session||jobs.size>=2||jobs.has(d.requestId))return;
    const context=playerContext(session.fallback),t=context?.tracks.find(x=>x.key===d.key);
    if(!context||context.audioKey!==session.audioKey||session.audioVerified&&!context.audioVerified||context.player!==session.player||context.media!==session.media||!t){post('smart-merge-fetch-result',d,{status:'unavailable'});return}
    if(!syncBindings(context)){post('smart-merge-invalidated',d);stop();return}
    const revision=session.bindings.get(t.key).revision;
    if(d.bindingRevision!==revision){post('smart-merge-fetch-result',d,{status:'track_unavailable'});return}
    const c=new AbortController();jobs.set(d.requestId,c);let timedOut=false;const timeout=setTimeout(()=>{timedOut=true;c.abort()},24000);
    (async()=>{
      const cached=cachedObserved(context,t);if(cached)return cached;
      const directTimeout=setTimeout(()=>{timedOut=true;c.abort()},12000);let text;try{text=await pageFetch(t.url,{credentials:'include',redirect:'error',signal:c.signal}).then(boundedText)}finally{clearTimeout(directTimeout)}
      // Do not bypass access errors. A successful response with no body is the
      // observed YouTube problem: let its native selected track acquire itself.
      if(!text.trim()||text.length<4096&&(()=>{try{const data=JSON.parse(text);return Array.isArray(data?.events)&&!data.events.length}catch{return false}})()){if(context.audioVerified)post('smart-merge-native-progress',d,{key:t.key});return await acquireNative(context,t,c.signal,session?.nativeSelection)}
      return text;
    })().then(text=>{
      if(session?.session!==d.session||c.signal.aborted||id()!==d.videoId)return;
      const live=playerContext(context.language),selected=live?.tracks.find(x=>x.key===t.key);
      if(!live||live.audioKey!==context.audioKey||context.audioVerified&&!live.audioVerified||live.player!==context.player||live.media!==context.media)return;
      // A newer catalog can advertise a different track under the same key.
      // Never hand off bytes from a superseded request, even on the same audio.
      if(!selected||trackBinding(new URL(selected.url))!==trackBinding(new URL(t.url))){post('smart-merge-fetch-result',d,{status:'track_unavailable'});return}
      if(!syncBindings(live)||session.bindings.get(t.key)?.revision!==revision){post('smart-merge-fetch-result',d,{status:'track_unavailable'});return}
      session.fetched.set(t.key,revision);
      post('smart-merge-fetch-result',d,{status:'ok',key:t.key,bindingRevision:revision,text});
    }).catch(error=>{if(session?.session===d.session)post('smart-merge-fetch-result',d,{status:timedOut?'track_timeout':['track_access','track_unavailable','track_too_large','track_empty'].includes(error?.message)?error.message:'track_unavailable'})}).finally(()=>{clearTimeout(timeout);jobs.delete(d.requestId)});
  });
  document.addEventListener('yt-navigate-finish',()=>{if(!observedContext.startsWith(id()+'|'))syncObserved(null);if(bindingMemo&&bindingMemo.videoId!==id())bindingMemo=null;if(session&&session.videoId!==id()){post('smart-merge-invalidated',session);stop()}});
})();
