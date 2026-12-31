importScripts('data/mining.js','data/sites.js','data/translation.js');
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
  // The exact mining protocol is unchanged. Online translation is separate,
  // bounded, and must be explicitly enabled in extension-owned storage.
  if(Object.keys(message).length===2&&SubtitleMineTranslation.validOnline(message.payload)){
    chrome.storage.local.get('subtitleMineTranslation').then(values=>{
      const prefs=SubtitleMineTranslation.settings(values.subtitleMineTranslation);
      if(prefs.mode!=='online'||prefs.target!==message.payload.target)return {status:'disabled'};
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
