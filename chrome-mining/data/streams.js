// Site-specific video selection, rendered captions, and normal playback.
// Selectors and player API constraints informed by LinguaMiner (MIT,
// https://github.com/thecopybookhare-cmd/lingua-miner, e5ea064d).
(() => {
  const normalize=value=>String(value||'').replace(/\s+/gu,' ').trim();
  const selectors={
    netflix:'.player-timedtext',
    disney:'timed-text-override-region, .hive-subtitle-renderer-wrapper',
    tagesschau:'.ardplayer-untertitel, .vjs-text-track-display, .jw-captions, .ttml-rendering-div, .bmpui-ui-subtitle-overlay'
  };
  function video(site,preferred=null){
    if(site==='youtube')return document.querySelector('#movie_player video');
    if(site==='netflix')return document.querySelector('.watch-video video')||[...document.querySelectorAll('video')].find(v=>v.readyState>0&&v.getBoundingClientRect().width>0)||null;
    if(site==='disney'){
      const all=[...document.querySelectorAll('disney-web-player video')].filter(v=>v.readyState>0);
      return all.find(v=>v.classList.contains('hive-video'))||all.find(v=>!v.paused)||all[0]||null;
    }
    const all=[...document.querySelectorAll('[data-v-type="MediaPlayer"] video,[data-v-type="MediaPlayerInlinePlay"] video')].filter(v=>v.readyState>0);
    const visible=all.filter(v=>v.getBoundingClientRect().width>0&&v.getBoundingClientRect().height>0);
    return visible.find(v=>!v.paused&&!v.ended)||(visible.includes(preferred)?preferred:null)||visible.find(v=>v.currentTime>0&&!v.ended)||visible[0]||null;
  }
  function player(site,v){
    if(!v)return null;
    if(site==='youtube')return v.closest('#movie_player');
    if(site==='netflix')return v.closest('.watch-video')||v.parentElement;
    if(site==='disney')return v.closest('disney-web-player')||v.parentElement;
    return v.closest('[data-v-type="MediaPlayer"],[data-v-type="MediaPlayerInlinePlay"]')||null;
  }
  function ad(site,p){
    if(site==='youtube')return !!document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting');
    if(site==='disney'){
      const badge=document.querySelector('ad-badge-overlay');
      return [...(badge?.shadowRoot?.children||[])].some(e=>e.tagName!=='STYLE'&&e.getBoundingClientRect().width>0);
    }
    if(site==='netflix')return [...(p?.querySelectorAll('[data-uia="ad-break"], [data-uia="ad-countdown"]')||[])].some(e=>e.getBoundingClientRect().width>0&&getComputedStyle(e).visibility!=='hidden');
    return false;
  }
  function captionRoots(site,p){
    if(!p||!selectors[site])return [];
    // Disney's caption renderer can be a sibling of the video branch.
    const scope=site==='disney'||(site==='netflix'&&!p.querySelector(selectors[site]))?document:p;
    return [...scope.querySelectorAll(selectors[site])];
  }
  function renderedCaption(site,p){
    const roots=captionRoots(site,p).filter(el=>el.getBoundingClientRect().width>0&&
      getComputedStyle(el).visibility!=='hidden'&&el.getAttribute('aria-hidden')!=='true');
    const outer=roots.filter(el=>!roots.some(other=>other!==el&&other.contains(el)));
    const texts=[...new Set(outer.map(el=>normalize(el.innerText||[...(el.shadowRoot?.children||[])].filter(n=>n.tagName!=='STYLE'&&n.tagName!=='SCRIPT').map(n=>n.innerText).join(' '))).filter(Boolean))];
    const text=normalize(texts.join(' '));
    return text.length<=4000?text:'';
  }
  function selectedTrack(v){
    return [...(v?.textTracks||[])].find(t=>t.mode==='showing'&&['captions','subtitles'].includes(t.kind))||null;
  }
  function trackRows(track){
    const rows=[];
    if((track?.cues?.length||0)>20000)return rows;
    for(const cue of track?.cues||[]){
      let text='';
      if(typeof cue.getCueAsHTML==='function'){
        const fragment=cue.getCueAsHTML();
        // Preserve word boundaries at line breaks without inserting markup.
        for(const br of fragment.querySelectorAll('br'))br.replaceWith(' ');
        text=normalize(fragment.textContent);
      }else text=normalize(cue.text);
      if(Number.isFinite(cue.startTime)&&Number.isFinite(cue.endTime)&&cue.endTime>cue.startTime&&text&&text.length<=4000)
        rows.push({start:cue.startTime,end:cue.endTime,text});
    }
    rows.sort((a,b)=>a.start-b.start);
    return rows;
  }
  function command(action,seconds){
    return !document.dispatchEvent(new CustomEvent('subtitle-mine:player-control',{detail:{action,seconds},cancelable:true}));
  }
  function playback(site,v,play){
    if(site==='disney'&&command(play?'play':'pause'))return Promise.resolve();
    if(play)return v.play();
    v.pause();return Promise.resolve();
  }
  function seek(site,v,time){
    if(site==='netflix')return command('seek',time);
    // Disney's full programme clock can differ from its <video> clock;
    // don't expose seek until we have a verified mapping.
    if(site==='disney')return false;
    v.currentTime=time;return true;
  }
  globalThis.SubtitleMineStreams={video,player,ad,captionRoots,renderedCaption,selectedTrack,trackRows,playback,seek,normalize};
})();
