importScripts('data/mining.js');
const youtubeOrigin='https://www.youtube.com';
function youtubeUrl(value){
  if(typeof value!=='string')return null;
  try{
    const url=new URL(value);
    return url.origin===youtubeOrigin&&!url.username&&!url.password?url:null;
  }catch{return null}
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  // sender.url is the original document URL, not necessarily the current URL
  // after YouTube's History API navigation. Trust only our own top-level
  // YouTube content script, which checks the current watch page before sending.
  if(sender.id!==chrome.runtime.id||sender.frameId!==0||sender.origin!==youtubeOrigin||
     !youtubeUrl(sender.url)||!sender.tab||!Number.isInteger(sender.tab.id)||
     (sender.documentLifecycle&&sender.documentLifecycle!=='active')){
    reply({status:'invalid_context'});return;
  }
  const watch=youtubeUrl(message?.watchUrl);
  if(!watch||watch.pathname!=='/watch'||!/^[-\w]{1,128}$/.test(watch.searchParams.get('v')||'')){
    reply({status:'invalid_context'});return;
  }
  // The native protocol stays exactly the original five-field payload.
  if(Object.keys(message).length!==2||!SubtitleMine.validPayload(message.payload)){
    reply({status:'invalid'});return;
  }
  chrome.runtime.sendNativeMessage('io.vocabularycapture.subtitle_mine',message.payload).then(reply,
    ()=>reply({status:'bridge_missing'}));
  return true;
});
