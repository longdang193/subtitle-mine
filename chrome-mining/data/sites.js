(() => {
  const origins=new Map([
    ['https://www.youtube.com','youtube'],['https://www.netflix.com','netflix'],
    ['https://www.disneyplus.com','disney'],['https://www.tagesschau.de','tagesschau']
  ]);
  function url(value){
    if(typeof value!=='string')return null;
    try{
      const u=new URL(value);
      return origins.has(u.origin)&&!u.username&&!u.password?u:null;
    }catch{return null}
  }
  function site(value){return origins.get(url(value)?.origin)||null}
  function watchId(value){
    const u=url(value);
    if(!u)return null;
    switch(origins.get(u.origin)){
      case 'youtube': {
        const id=u.searchParams.get('v');
        return u.pathname==='/watch'&&/^[-\w]{1,128}$/.test(id||'')?id:null;
      }
      case 'netflix': return /^\/watch\/(\d{1,20})\/?$/.exec(u.pathname)?.[1]||null;
      case 'disney': return /^\/(?:[a-z]{2,3}(?:-[a-z0-9]{2,4})?\/)?(?:play|video)\/([-\w]{1,128})\/?$/i.exec(u.pathname)?.[1]||null;
      // A Tagesschau article or index can embed an inline MediaPlayer.
      // The content adapter additionally requires an actual selected video.
      case 'tagesschau': return u.pathname+u.search;
      default:return null;
    }
  }
  globalThis.SubtitleMineSites={url,site,watchId};
})();
