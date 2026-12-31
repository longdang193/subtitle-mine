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
  let original=null,originalText=null,version=0;
  const sourceKey=()=>original?JSON.stringify([baseKey(original),version]):'';
  const translations=new Map(),inFlight=new Map(),attempted=new Set();
  const targets=new Set(['en','de','vi','es','fr','it','pt','nl','ja','ko','zh','ru','pl','ar','tr']);
  function clearTranslations(){
    for(const controller of inFlight.values())controller.abort();
    inFlight.clear();translations.clear();attempted.clear();
  }
  function remember(url,text){
    if(url.searchParams.get('v')!==currentId())return;
    if(!original||baseKey(original)!==baseKey(url)){
      clearTranslations();originalText=null;version++;
    }
    if(typeof text==='string'){
      if(originalText!==null&&originalText!==text){clearTranslations();version++}
      originalText=text;
    }
    original=new URL(url.href);original.searchParams.delete('tlang');
  }
  const send = (url, text) => {
    if (typeof text !== 'string' || !text.trim() || text.length > 8 * 1024 * 1024) return;
    if(url.searchParams.get('tlang')){
      if(url.searchParams.get('v')!==currentId())return;
      const key=sourceKey(),target=url.searchParams.get('tlang');
      if(original&&baseKey(url)===baseKey(original)){
        const cacheKey=key+'|'+target;
        translations.set(cacheKey,text);
        if(translations.size>2)translations.delete(translations.keys().next().value);
      }else return;
      window.postMessage({dualsub:'translated-track',videoId:url.searchParams.get('v'),lang:url.searchParams.get('lang')||'',target,trackKey:key,text},location.origin);
      return;
    }
    if(url.searchParams.get('v')===currentId()&&original?.searchParams.get('v')===currentId()&&baseKey(original)!==baseKey(url))return;
    remember(url,text);
    window.postMessage({ dualsub: 'track', videoId: url.searchParams.get('v'), lang: url.searchParams.get('lang') || '', trackKey:sourceKey(), text }, location.origin);
  };

  const pageFetch = window.fetch;

  // With YouTube's auto-translate on, the player downloads only the translated track. The original is the same
  // address without tlang (same host, cookies and token, nothing leaves YouTube); it is asked for once.
  const asked = new Set();
  const originalOf = (value) => {
    const url = trackUrl(value, true);
    if (!url) return;
    url.searchParams.delete('tlang');
    remember(url);
    if (asked.has(url.href)) return;
    asked.add(url.href);
    if(asked.size>16)asked.delete(asked.values().next().value);
    pageFetch(url.href, { credentials: 'include' }).then((r) => r.ok && r.text().then((t) => send(url, t)), () => {});
  };

  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, address) {
    const translated=trackUrl(address,true),url = trackUrl(address)||translated;
    if(translated)originalOf(address);else if(url)remember(url);
    if (url) {
      this.addEventListener('load', () => {
        if (this.status < 200 || this.status >= 300) return;
        if (this.responseType === '' || this.responseType === 'text') send(url, this.responseText);
        else if (this.responseType === 'json') send(url, JSON.stringify(this.response));
        else if (this.responseType === 'arraybuffer' && this.response) send(url, new TextDecoder().decode(this.response));
      });
    }
    return open.apply(this, arguments);
  };

  // The mining extension may request a translated text track, using only
  // the caption URL that the current player actually supplied. No video
  // or audio, additional hosts, arbitrary URLs or CC setting changes.
  window.addEventListener?.('message',e=>{
    const d=e.data;
    if(e.source!==window||e.origin!==location.origin||d?.dualsub!=='subtitle-mine-translation-request'||
      !original||d.videoId!==currentId()||original.searchParams.get('v')!==d.videoId||
      d.trackKey!==sourceKey()||!targets.has(d.target))return;
    const cacheKey=d.trackKey+'|'+d.target, existing=translations.get(cacheKey);
    const url=new URL(original.href);url.searchParams.set('tlang',d.target);
    if(typeof existing==='string'){send(url,existing);return}
    if(existing===null||inFlight.has(cacheKey))return;
    const failed=()=>{
      if(original&&sourceKey()===d.trackKey&&currentId()===d.videoId){
        translations.set(cacheKey,false);
        window.postMessage({dualsub:'translation-unavailable',videoId:d.videoId,trackKey:d.trackKey,target:d.target},location.origin);
      }
    };
    if(existing===false||attempted.has(cacheKey)||inFlight.size>=2){failed();return}
    // Keep at most two target tracks. Do not retry repeatedly during playback.
    if(translations.size>=2)translations.delete(translations.keys().next().value);
    translations.set(cacheKey,null);attempted.add(cacheKey);
    const controller=new AbortController();inFlight.set(cacheKey,controller);
    pageFetch(url.href,{credentials:'include',redirect:'error',signal:controller.signal}).then(async response=>{
      if(!response.ok){failed();return}
      const text=await response.text();
      if(!text.trim()||text.length>8*1024*1024){failed();return}
      if(original&&sourceKey()===d.trackKey&&currentId()===d.videoId)send(url,text);
    }).catch(failed).finally(()=>{if(inFlight.get(cacheKey)===controller)inFlight.delete(cacheKey)});
  });

  window.fetch = function (input) {
    const reply = pageFetch.apply(this, arguments);
    const address = input instanceof Request ? input.url : input;
    const translated=trackUrl(address,true),url=trackUrl(address)||translated;
    if(translated)originalOf(address);else if(url)remember(url);
    if(url)reply.then(r=>r.ok&&r.clone().text().then(t=>send(url,t)),()=>{}).catch(()=>{});
    return reply;
  };
})();
