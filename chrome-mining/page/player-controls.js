// Only ordinary playback controls, not media access or DRM.
(() => {
  const youtube=location.origin==='https://www.youtube.com';
  const netflix=location.origin==='https://www.netflix.com';
  const disney=location.origin==='https://www.disneyplus.com';
  if(!youtube&&!netflix&&!disney)return;
  function player(eventVideo){
    try{
      if(youtube){
        const p=eventVideo?.closest?.('#movie_player');
        return p&&p.querySelector('video')===eventVideo&&!p.matches('.ad-showing,.ad-interrupting')?p:null;
      }
      if(netflix){
        const vp=window.netflix.appContext.state.playerApp.getAPI().videoPlayer;
        const ids=vp.getAllPlayerSessionIds()||[];
        return ids.length?vp.getVideoPlayerBySessionId(ids.at(-1)):null;
      }
      const all=[...document.querySelectorAll('disney-web-player video')].filter(v=>{
        const r=v.getBoundingClientRect();
        return v.readyState>0&&r.width>0&&r.height>0&&getComputedStyle(v).visibility==='visible'&&
          (typeof v.checkVisibility!=='function'||v.checkVisibility({opacityProperty:true,visibilityProperty:true}))&&
          !v.closest('[hidden],[aria-hidden="true"]');
      });
      const video=all.includes(eventVideo)?eventVideo:null;
      return video?.closest('disney-web-player')?.mediaPlayer||null;
    }catch{return null}
  }
  document.addEventListener('subtitle-mine:player-control',event=>{
    const action=event.detail?.action, seconds=event.detail?.seconds;
    const eligible=youtube?location.pathname==='/watch'&&/^[-\w]{1,128}$/.test(new URLSearchParams(location.search).get('v')||''):
      netflix?/^\/watch\/\d+\/?$/.test(location.pathname):
      /^\/(?:[a-z]{2,3}(?:-[a-z0-9]{2,4})?\/)?(?:play|video)\/[-\w]+\/?$/i.test(location.pathname);
    if(!eligible)return;
    const p=player(event.target);
    if(!p)return;
    try{
      let pending;
      if(youtube){
        // Keep YouTube's own player/controller state in sync with its media clock.
        // Fall back to the HTML video only if the corresponding API is absent.
        if(action==='seek'&&Number.isFinite(seconds)&&seconds>=0&&typeof p.seekTo==='function')
          pending=p.seekTo(seconds,true);
        else if(action==='play'&&typeof p.playVideo==='function')pending=p.playVideo();
        else if(action==='pause'&&typeof p.pauseVideo==='function')pending=p.pauseVideo();
        else return;
      }else if(netflix&&action==='seek'&&Number.isFinite(seconds)&&seconds>=0&&typeof p.seek==='function'){
        pending=p.seek(Math.round(seconds*1000));
      }else if(disney&&(action==='play'||action==='pause')&&typeof p[action]==='function'){
        pending=p[action]();
      }else return;
      event.preventDefault();
      pending?.catch?.(()=>{});
    }catch{}
  });
})();
