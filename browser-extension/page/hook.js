// Runs in the page's own world: copies each caption track YouTube's player downloads (the player's
// request already carries the cookies and proof-of-origin token YouTube demands). Never changes a request.
(() => {
  // A caption track address on YouTube; [translated] true for one YouTube translates (it carries tlang).
  const trackUrl = (value, translated = false) => {
    try {
      const url = new URL(String(value), location.href);
      const ok = url.protocol === 'https:' && /(^|\.)youtube\.com$/.test(url.hostname) &&
        url.pathname === '/api/timedtext' && !url.username && !url.password && url.searchParams.get('v') && Boolean(url.searchParams.get('tlang')) === translated;
      return ok ? url : null;
    } catch {
      return null;
    }
  };

  const baseKey = url => JSON.stringify(['v','lang','kind','name','id'].map(key=>(url.searchParams.get(key)||'').slice(0,100)));
  const currentId = () => location.pathname==='/watch'?new URL(location.href).searchParams.get('v'):null;
  let original=null,originalText=null,originalProof=null,version=0,requestOrder=0,activeOrder=0;
  const sourceKey=()=>original?JSON.stringify([baseKey(original),version]):'';
  const translations=new Map(),inFlight=new Map(),failedTargets=new Set();
  let queued=null;
  const targets=new Set(['en','de','vi','es','fr','it','pt','nl','ja','ko','zh','ru','pl','ar','tr']);
  function clearTranslations(){
    for(const controller of inFlight.values())controller.abort();
    inFlight.clear();translations.clear();failedTargets.clear();queued=null;
  }
  // The content parser consumes JSON3. Never retire a usable source on
  // request dispatch, a failed HTTP response or malformed/empty caption data.
  function validTrack(text){
    if(typeof text!=='string'||!text.trim()||text.length>8*1024*1024)return false;
    try{
      const events=JSON.parse(text).events;
      if(!Array.isArray(events))return false;
      let usable=false;
      for(const event of events){
        if(!event||typeof event!=='object')return false;
        if(!event.segs||event.tStartMs==null)continue; // non-caption metadata
        if(!Array.isArray(event.segs)||event.segs.some(seg=>!seg||typeof seg!=='object'||
          (seg.utf8!=null&&typeof seg.utf8!=='string')))return false;
        if(usable)continue;
        const line=event.segs.map(seg=>seg.utf8||'').join('').replace(/\s+/g,' ').trim();
        if(Number.isFinite(event.tStartMs)&&Number.isFinite(event.dDurationMs)&&event.dDurationMs>0&&
          line&&line.length<=4000)usable=true;
      }
      return usable;
    }catch{return false}
  }
  const provenance=url=>{try{return window.SubtitleMineCaptionProvenance?.(url)||null}catch{return null}};
  const sameProof=(a,b)=>a?.audioKey===b?.audioKey&&a?.trackKey===b?.trackKey;
  function remember(url,text,order,proof){
    if(url.searchParams.get('v')!==currentId()||order<activeOrder)return false;
    if(!original||baseKey(original)!==baseKey(url)||originalText!==text||!sameProof(originalProof,proof)){
      clearTranslations();version++;
    }
    activeOrder=order;originalText=text;originalProof=proof;original=new URL(url.href);original.searchParams.delete('tlang');
    return true;
  }
  const send = (url, text, order=0, validated=false,observed=null) => {
    if(url.searchParams.get('v')!==currentId()||(!validated&&!validTrack(text)))return false;
    if(url.searchParams.get('tlang')){
      const key=sourceKey(),target=url.searchParams.get('tlang');
      if(original&&baseKey(url)===baseKey(original)){
        const cacheKey=key+'|'+target;
        failedTargets.delete(cacheKey);
        translations.set(cacheKey,text);
        if(translations.size>2)translations.delete(translations.keys().next().value);
      }else return false;
      window.postMessage({dualsub:'translated-track',videoId:url.searchParams.get('v'),lang:url.searchParams.get('lang')||'',target,trackKey:key,text},location.origin);
      return true;
    }
    // A previous successful response may be used while a later request is
    // pending. Once a newer valid response wins, an older one cannot replace it.
    const live=provenance(url),proof=observed&&sameProof(observed,live)?observed:null;
    try{if(window.SubtitleMineObserveCaption?.(url,text,proof,order))return true}catch{}
    if(!remember(url,text,order,proof))return false;
    window.postMessage({ dualsub: 'track', videoId: url.searchParams.get('v'), lang: url.searchParams.get('lang') || '', trackKey:sourceKey(), audioProof:proof,text }, location.origin);
    return true;
  };

  const pageFetch = window.fetch;

  // With YouTube's auto-translate on, the player downloads only the translated track. The original is the same
  // address without tlang (same host, cookies and token, nothing leaves YouTube); it is asked for once.
  const asked = new Set();
  const originalOf = (value) => {
    const url = trackUrl(value, true);
    if (!url) return;
    url.searchParams.delete('tlang');
    if (asked.has(url.href)) return;
    asked.add(url.href);
    if(asked.size>16)asked.delete(asked.values().next().value);
    const order=++requestOrder,observed=provenance(url);
    pageFetch(url.href, { credentials: 'include' }).then((r) => r.ok && r.text().then((t) => send(url, t, order,false,observed)), () => {}).catch(()=>{});
  };

  const open = XMLHttpRequest.prototype.open,sendRequest=XMLHttpRequest.prototype.send;
  const xhrContexts=new WeakMap();
  XMLHttpRequest.prototype.open = function (method, address) {
    const translated=trackUrl(address,true),url = trackUrl(address)||translated;
    const order=url&&!translated?++requestOrder:0,record={url,translated,opened:url&&!translated?provenance(url):null,observed:null};
    xhrContexts.set(this,record);
    if(translated)originalOf(address);
    if (url) {
      this.addEventListener('load', () => {
        if(xhrContexts.get(this)!==record||this.status < 200 || this.status >= 300)return;
        if (this.responseType === '' || this.responseType === 'text') send(url, this.responseText, order,false,record.observed);
        else if (this.responseType === 'json') send(url, JSON.stringify(this.response), order,false,record.observed);
        else if (this.responseType === 'arraybuffer' && this.response) send(url, new TextDecoder().decode(this.response), order,false,record.observed);
      },{once:true});
    }
    return open.apply(this, arguments);
  };
  // open() binds the configured URL to its source; send() must confirm
  // that same association at actual dispatch. A previously configured URL
  // may otherwise acquire the new audio's proof after an audio switch.
  if(typeof sendRequest==='function')XMLHttpRequest.prototype.send=function(){
    const record=xhrContexts.get(this);
    if(record?.url&&!record.translated){const live=provenance(record.url);record.observed=record.opened&&sameProof(record.opened,live)?live:null}
    return sendRequest.apply(this,arguments);
  };

  // The mining extension may request a translated text track, using only
  // the caption URL that the current player actually supplied. No video
  // or audio, additional hosts, arbitrary URLs or CC setting changes.
  const matchesSource=d=>original&&d.videoId===currentId()&&original.searchParams.get('v')===d.videoId&&d.trackKey===sourceKey();
  const notify=(kind,request)=>window.postMessage({dualsub:kind,videoId:request.videoId,
    trackKey:request.trackKey,target:request.target},location.origin);
  function cancelQueued(d){
    if(queued&&matchesSource(d)){const old=queued;queued=null;notify('translation-deferred',old)}
  }
  function requestTranslation(d){
    if(!matchesSource(d)||!targets.has(d.target))return;
    if(queued&&queued.target!==d.target)cancelQueued(d);
    const cacheKey=d.trackKey+'|'+d.target, existing=translations.get(cacheKey);
    const url=new URL(original.href);url.searchParams.set('tlang',d.target);
    if(typeof existing==='string'){send(url,existing,0,true);return}
    if(inFlight.has(cacheKey))return;
    const failed=()=>{
      if(original&&sourceKey()===d.trackKey&&currentId()===d.videoId){
        failedTargets.add(cacheKey);
        notify('translation-unavailable',d);
      }
    };
    if(failedTargets.has(cacheKey)){failed();return}
    if(inFlight.size>=2){
      // Wait with only the latest unstarted target. A superseded request did
      // not fail and must remain eligible when the user selects it again.
      queued=d;return;
    }
    // Bound successful tracks separately from outstanding requests and failures.
    // An evicted success can be fetched again; a failed target does not loop.
    const controller=new AbortController();inFlight.set(cacheKey,controller);
    const timeout=setTimeout(()=>controller.abort(),10000);
    pageFetch(url.href,{credentials:'include',redirect:'error',signal:controller.signal}).then(async response=>{
      if(!response.ok){failed();return}
      const text=await response.text();
      if(original&&sourceKey()===d.trackKey&&currentId()===d.videoId&&!send(url,text))failed();
    }).catch(failed).finally(()=>{
      clearTimeout(timeout);
      if(inFlight.get(cacheKey)!==controller)return;
      inFlight.delete(cacheKey);
      if(queued){const next=queued;queued=null;requestTranslation(next)}
    });
  }
  window.addEventListener?.('message',e=>{
    const d=e.data;
    if(e.source!==window||e.origin!==location.origin)return;
    if(d?.dualsub==='subtitle-mine-translation-cancel')cancelQueued(d);
    else if(d?.dualsub==='subtitle-mine-translation-request')requestTranslation(d);
  });

  window.fetch = function (input) {
    const address = input instanceof Request ? input.url : input;
    const translated=trackUrl(address,true),url=trackUrl(address)||translated;
    const order=url&&!translated?++requestOrder:0,observed=url&&!translated?provenance(url):null;
    const reply = pageFetch.apply(this, arguments);
    if(translated)originalOf(address);
    if(url)reply.then(r=>r.ok&&r.clone().text().then(t=>send(url,t,order,false,observed)),()=>{}).catch(()=>{});
    return reply;
  };
})();
