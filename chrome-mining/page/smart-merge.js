// YouTube Smart Merge acquires only caption URLs actually advertised by the
// active player. Runs BEFORE the ordinary timedtext observation hook so these
// supporting requests cannot replace the player's actual original CC track.
(() => {
  const pageFetch=window.fetch,origin=location.origin,limit=8*1024*1024;
  const id=()=>location.pathname==='/watch'?new URL(location.href).searchParams.get('v'):null;
  const baseLanguage=x=>typeof x==='string'&&/^[a-z]{2}(?:[-_][a-z0-9]{2,8})*$/i.test(x)?x.slice(0,2).toLowerCase():'';
  const bounded=(x,n)=>typeof x==='string'?x.slice(0,n):'';
  const sourceIdentity=url=>JSON.stringify(['v','lang','kind','name','id'].map(k=>(url.searchParams.get(k)||'').slice(0,100)));
  // The five-field key is useful for translation/cache compatibility but
  // is not proof of track identity: audio-specific query fields can differ.
  // Match the complete advertised URL, excluding only the requested format
  // and proof-of-origin authentication token. Unknown parameters stay bound.
  function trackBinding(url){
    const bound=new URL(url.href);bound.hash='';bound.searchParams.delete('fmt');bound.searchParams.delete('pot');bound.searchParams.sort();
    return bound.href;
  }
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
      const indices=Array.isArray(activeAudio?.captionTrackIndices)&&activeAudio.captionTrackIndices.every(i=>Number.isInteger(i)&&i>=0&&i<raw.length)?new Set(activeAudio.captionTrackIndices):null;
      const nonDialogue=t=>/commentary|kommentar|audiodescription|audio description|h[oö]rfilm|descriptive audio/i.test([typeof t?.name==='string'?t.name:visibleName(t?.name),typeof t?.displayName==='string'?t.displayName:visibleName(t?.displayName),t?.kind,t?.vssId,t?.audioTrackId,t?.id].filter(Boolean).join(' '));
      let associationBlocked=multi&&(!indices||!audioLanguage)||audioTracks.some(t=>t?.audioTrackId||t?.id)&&(!activeAudio||!indices)||nonDialogue(audio)||nonDialogue(activeAudio);
      const tracks=[],identityCounts=new Map();for(const t of raw){try{const u=new URL(t.baseUrl);if(u.origin!==origin||u.pathname!=='/api/timedtext'||u.username||u.password||u.searchParams.has('tlang')||u.searchParams.get('v')!==videoId)continue;const key=sourceIdentity(u);identityCounts.set(key,(identityCounts.get(key)||0)+1)}catch{}}
      for(const [i,t] of raw.entries()){
        if(associationBlocked||indices&&!indices.has(i)||nonDialogue(t))continue;
        if(baseLanguage(t?.languageCode)!==language||typeof t.baseUrl!=='string')continue;
        let url;try{url=new URL(t.baseUrl)}catch{continue}
        if(url.origin!==origin||url.pathname!=='/api/timedtext'||url.username||url.password||url.searchParams.get('v')!==videoId||url.searchParams.has('tlang')||baseLanguage(url.searchParams.get('lang'))!==language)continue;
        const key=JSON.stringify([bounded(t.vssId,100),bounded(t.languageCode,40),bounded(t.kind,20),bounded(url.searchParams.get('name'),100),i]);
        const identity=sourceIdentity(url);
        url.searchParams.set('fmt','json3');
        tracks.push({key,sourceIdentity:identity,label:visibleName(t.name)||t.languageCode+(t.kind==='asr'?' (auto-generated)':''),auto:t.kind==='asr',lang:language,url:url.href});
      }
      if(!tracks.length&&(multi||indices||raw.some(nonDialogue)))associationBlocked=true;
      const title=bounded(response.videoDetails.title,250),audioKey=JSON.stringify([audioLanguage,audioId,language,!!associationBlocked,indices?[...indices].sort((a,b)=>a-b):null]);
      return {videoId,audioKey,audioLanguage,language,title,tracks,associationBlocked:!!associationBlocked,audioVerified:!!audioId&&!!audioLanguage&&!associationBlocked,multi,identityCounts};
    }catch{return null}
  }
  // Synchronous MAIN-world observation shared with the ordinary caption hook.
  // Only an actual verified active audio and an unambiguous exact track
  // association can authorize reuse. Captured before network dispatch and
  // compared again at response time; no signed URLs or payloads are exported.
  window.SubtitleMineCaptionProvenance=url=>{
    const context=playerContext(url.searchParams.get('lang'));if(!context?.audioVerified||url.origin!==origin||url.searchParams.get('v')!==context.videoId||baseLanguage(url.searchParams.get('lang'))!==context.language)return null;
    const identity=sourceIdentity(url),matches=context.tracks.filter(t=>t.sourceIdentity===identity);
    if(matches.length===1&&context.identityCounts.get(identity)===1&&trackBinding(url)===trackBinding(new URL(matches[0].url)))return {audioKey:context.audioKey,trackKey:matches[0].key};
    // The existing original fallback is safe only when a known single audio
    // is active and no advertised track identity is available at all.
    if(!context.multi&&!context.tracks.length&&!context.identityCounts.size)return {audioKey:context.audioKey,trackKey:'current'};
    return null;
  };
  let session=null,watchTimer=null;const jobs=new Map();
  function stop(){clearTimeout(watchTimer);watchTimer=null;session=null;for(const c of jobs.values())c.abort();jobs.clear()}
  function post(kind,d,extra={}){window.postMessage({dualsub:kind,videoId:d.videoId,session:d.session,requestId:d.requestId,...extra},origin)}
  function monitor(){clearTimeout(watchTimer);if(!session)return;watchTimer=setTimeout(()=>{
    const s=session,live=playerContext(s.fallback);
    if(!live||live.videoId!==s.videoId||live.audioKey!==s.audioKey){post('smart-merge-invalidated',s);stop();return}monitor();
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
      const context=playerContext(d.fallback);if(!context){post('smart-merge-catalog-result',d,{status:'unavailable'});return}
      if(session?.session!==d.session){stop();session={...d,audioKey:context.audioKey}}
      else if(session.audioKey!==context.audioKey){post('smart-merge-invalidated',d);stop();return}
      monitor();post('smart-merge-catalog-result',d,{status:'ok',audioKey:context.audioKey,audioLanguage:context.audioLanguage,language:context.language,title:context.title,associationBlocked:context.associationBlocked,tracks:context.tracks.map(({url,...t})=>t)});return;
    }
    if(d.dualsub!=='smart-merge-fetch'||session?.session!==d.session||jobs.size>=2||jobs.has(d.requestId))return;
    const context=playerContext(session.fallback),t=context?.tracks.find(x=>x.key===d.key);
    if(!context||context.audioKey!==session.audioKey||!t){post('smart-merge-fetch-result',d,{status:'unavailable'});return}
    const c=new AbortController();jobs.set(d.requestId,c);let timedOut=false;const timeout=setTimeout(()=>{timedOut=true;c.abort()},12000);
    pageFetch(t.url,{credentials:'include',redirect:'error',signal:c.signal}).then(boundedText).then(text=>{
      if(session?.session===d.session&&!c.signal.aborted&&id()===d.videoId&&playerContext(session.fallback)?.audioKey===context.audioKey)post('smart-merge-fetch-result',d,{status:'ok',key:t.key,text});
    }).catch(error=>{if(session?.session===d.session)post('smart-merge-fetch-result',d,{status:timedOut?'track_timeout':['track_access','track_unavailable','track_too_large'].includes(error?.message)?error.message:'track_unavailable'})}).finally(()=>{clearTimeout(timeout);jobs.delete(d.requestId)});
  });
  document.addEventListener('yt-navigate-finish',()=>{if(session&&session.videoId!==id()){post('smart-merge-invalidated',session);stop()}});
})();
