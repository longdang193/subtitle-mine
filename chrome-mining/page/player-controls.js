// Only ordinary playback controls, not media access or DRM.
(() => {
  const netflix=location.origin==='https://www.netflix.com';
  const disney=location.origin==='https://www.disneyplus.com';
  if(!netflix&&!disney)return;
  function player(){
    try{
      if(netflix){
        const vp=window.netflix.appContext.state.playerApp.getAPI().videoPlayer;
        const ids=vp.getAllPlayerSessionIds()||[];
        return ids.length?vp.getVideoPlayerBySessionId(ids.at(-1)):null;
      }
      const all=[...document.querySelectorAll('disney-web-player video')].filter(v=>v.readyState>0);
      const video=all.find(v=>v.classList.contains('hive-video'))||all.find(v=>!v.paused)||all[0];
      return video?.closest('disney-web-player')?.mediaPlayer||null;
    }catch{return null}
  }
  document.addEventListener('subtitle-mine:player-control',event=>{
    const action=event.detail?.action, seconds=event.detail?.seconds;
    const eligible=netflix?/^\/watch\/\d+\/?$/.test(location.pathname):
      /^\/(?:[a-z]{2,3}(?:-[a-z0-9]{2,4})?\/)?(?:play|video)\/[-\w]+\/?$/i.test(location.pathname);
    if(!eligible)return;
    const p=player();
    if(!p)return;
    try{
      let pending;
      if(netflix&&action==='seek'&&Number.isFinite(seconds)&&seconds>=0&&typeof p.seek==='function'){
        pending=p.seek(Math.round(seconds*1000));
      }else if(disney&&(action==='play'||action==='pause')&&typeof p[action]==='function'){
        pending=p[action]();
      }else return;
      event.preventDefault();
      pending?.catch?.(()=>{});
    }catch{}
  });
})();
