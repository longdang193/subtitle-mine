importScripts('data/mining.js');
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(sender.id!==chrome.runtime.id || sender.frameId!==0 || !sender.url) return;
  let url; try {url=new URL(sender.url)} catch{return}
  if(url.origin!=='https://www.youtube.com'||url.pathname!=='/watch'||!url.searchParams.get('v')||
    !SubtitleMine.validPayload(message)) return;
  chrome.runtime.sendNativeMessage('io.vocabularycapture.subtitle_mine',message).then(reply,
    ()=>reply({status:'bridge_missing'}));
  return true;
});
