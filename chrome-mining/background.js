importScripts('data/mining.js','data/sites.js','data/translation.js','data/smart-merge.js','data/smart-merge-cache.js');
const durableMerge=SubtitleMineSmartMergeCache.create(chrome.storage.local);
const mergeSessions=new Map();
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  // The original document URL may precede a History API navigation. Trust
  // our own top-level content script on an explicitly supported origin only.
  const source=SubtitleMineSites.url(sender.url), watch=SubtitleMineSites.url(message?.watchUrl);
  if(sender.id!==chrome.runtime.id||sender.frameId!==0||!source||
     sender.origin!==source.origin||!watch||watch.origin!==source.origin||
     !SubtitleMineSites.watchId(watch.href)||!sender.tab||!Number.isInteger(sender.tab.id)||
     (sender.documentLifecycle&&sender.documentLifecycle!=='active')){
    reply({status:'invalid_context'});return;
  }
  // Smart Merge consent is scoped to one current video/document. It is not a
  // global or saved preference. Only an explicit trusted UI choice starts a
  // session; a later generation invalidates any queued/late native response.
  if(Object.keys(message).length===3&&typeof message.smartMergeSession==='string'&&/^[a-z0-9-]{8,100}$/i.test(message.smartMergeSession)&&watch.origin==='https://www.youtube.com'){
    const token=message.smartMergeSession,payload=message.payload,key=sender.tab.id+':'+(sender.documentId||sender.url),videoId=SubtitleMineSites.watchId(watch.href);
    // Chrome may omit tab.url without tabs permission; when available, it must
    // agree with the live SPA video in addition to the trusted sender origin.
    if(sender.tab.url&&SubtitleMineSites.watchId(sender.tab.url)!==videoId){reply({status:'invalid_context'});return}
    if(payload?.type==='smart_merge_end'&&Object.keys(payload).length===1){if(mergeSessions.get(key)?.token===token)mergeSessions.delete(key);reply({status:'ok'});return}
    // These local-only operations never contact the native host or provider.
    // Reads require the fresh effective model receipt for the active video.
    // Result/review writes and clear are from our trusted content script; the
    // clear token prevents an older async run from resurrecting deleted data.
    if(payload?.type==='smart_merge_cache_get'&&Object.keys(payload).length===4){
      const session=mergeSessions.get(key);
      if(!session||session.token!==token||session.videoId!==videoId||session.fingerprint!==payload.fingerprint){reply({status:'invalid_context'});return}
      durableMerge.get(payload.key,payload.fingerprint,payload.lang).then(reply);return true;
    }
    if(payload?.type==='smart_merge_cache_put'&&Object.keys(payload).length===5){durableMerge.put(payload.key,payload.fingerprint,payload.result,payload.clearToken).then(reply);return true}
    if(payload?.type==='smart_merge_cache_clear'&&Object.keys(payload).length===1){durableMerge.clear().then(reply);return true}
    if(!SubtitleMineSmartMerge.validNative(payload)){reply({status:'invalid'});return}
    if(payload.type==='smart_merge_context'){
      const session={token,videoId,fingerprint:null};if(mergeSessions.size>=32)mergeSessions.delete(mergeSessions.keys().next().value);mergeSessions.set(key,session);
      chrome.runtime.sendNativeMessage('io.vocabularycapture.subtitle_mine',payload).then(result=>{
        if(mergeSessions.get(key)!==session){reply({status:'cancelled'});return}
        if(result?.status==='ok'&&typeof result.fingerprint==='string'&&/^[0-9a-f]{32}$/.test(result.fingerprint))session.fingerprint=result.fingerprint;
        else mergeSessions.delete(key);
        reply(result);
      },()=>{if(mergeSessions.get(key)===session)mergeSessions.delete(key);reply({status:'bridge_missing'})});return true;
    }
    const session=mergeSessions.get(key);
    if(!session||session.token!==token||session.videoId!==videoId||session.fingerprint!==payload.fingerprint){reply({status:'invalid_context'});return}
    chrome.runtime.sendNativeMessage('io.vocabularycapture.subtitle_mine',payload).then(result=>reply(mergeSessions.get(key)===session?result:{status:'cancelled'}),()=>reply({status:'bridge_missing'}));return true;
  }
  // The exact mining protocol is unchanged. Online translation is separate,
  // bounded, and must be explicitly enabled in extension-owned storage.
  const capability=message.payload?.type==='translation_capabilities'&&Object.keys(message.payload).length===1;
  if(Object.keys(message).length===2&&(capability||SubtitleMineTranslation.validOnline(message.payload))){
    chrome.storage.local.get('subtitleMineTranslation').then(values=>{
      const prefs=SubtitleMineTranslation.settings(values.subtitleMineTranslation);
      if(prefs.mode!=='online'||(!capability&&prefs.target!==message.payload.target))return {status:'disabled'};
      return chrome.runtime.sendNativeMessage('io.vocabularycapture.subtitle_mine',message.payload);
    }).then(reply,()=>reply({status:'bridge_missing'}));
    return true;
  }
  if(Object.keys(message).length!==2||!SubtitleMine.validPayload(message.payload)){
    reply({status:'invalid'});return;
  }
  chrome.runtime.sendNativeMessage('io.vocabularycapture.subtitle_mine',message.payload).then(reply,
    ()=>reply({status:'bridge_missing'}));
  return true;
});
