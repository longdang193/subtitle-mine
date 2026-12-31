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
  function isVisible(v){
    const r=v.getBoundingClientRect(), style=getComputedStyle(v);
    return r.width>0&&r.height>0&&style.visibility==='visible'&&
      (typeof v.checkVisibility!=='function'||v.checkVisibility({opacityProperty:true,visibilityProperty:true}))&&
      !v.closest('[hidden],[aria-hidden="true"]');
  }
  function video(site,preferred=null){
    if(site==='youtube')return document.querySelector('#movie_player video');
    if(site==='netflix')return document.querySelector('.watch-video video')||[...document.querySelectorAll('video')].find(v=>v.readyState>0&&v.getBoundingClientRect().width>0)||null;
    if(site==='disney'){
      const all=[...document.querySelectorAll('disney-web-player video')].filter(v=>v.readyState>0&&isVisible(v));
      return all.find(v=>!v.paused&&!v.ended&&v.classList.contains('hive-video'))||all.find(v=>!v.paused&&!v.ended)||
        (all.includes(preferred)?preferred:null)||all.find(v=>v.classList.contains('hive-video'))||all[0]||null;
    }
    const all=[...document.querySelectorAll('[data-v-type="MediaPlayer"] video,[data-v-type="MediaPlayerInlinePlay"] video')].filter(v=>v.readyState>0);
    const visible=all.filter(v=>{const rect=v.getBoundingClientRect();return rect.width>0&&rect.height>0});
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
    const inside=[...p.querySelectorAll(selectors[site])];
    if(inside.length||!['disney','netflix'].includes(site))return inside;
    return [...document.querySelectorAll(selectors[site])].filter(root=>{
      const owner=root.closest(site==='disney'?'disney-web-player':'.watch-video');
      return !owner||owner===p;
    });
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
    for(const t of v?.textTracks||[])if(t.mode==='showing'&&(t.kind==='captions'||t.kind==='subtitles'))return t;
    return null;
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
  // Nonoverlapping tracks retain ordinary sentence reconstruction. When cues
  // overlap, a sweep emits each set of simultaneous captions exactly once per
  // time interval. No simultaneous speaker is silently erased.
  function timeline(rows,lang){
    const groups=[];let group=[],end=-Infinity,overlap=false;
    for(const row of rows){
      if(row.start>=end&&group.length){groups.push({group,overlap});group=[];end=-Infinity;overlap=false;}
      if(group.length)overlap=true;
      group.push(row);end=Math.max(end,row.end);
    }
    if(group.length)groups.push({group,overlap});
    if(!groups.some(g=>g.overlap))return SubtitleMine.miningCues(rows,lang);
    const out=[];let ordinary=[];
    const flush=()=>{if(ordinary.length){out.push(...SubtitleMine.miningCues(ordinary,lang));ordinary=[]}};
    for(const g of groups){
      if(!g.overlap){ordinary.push(...g.group);continue}
      flush();
      const events=new Map();
      for(const row of g.group)for(const [time,add] of [[row.start,true],[row.end,false]]){
        if(!events.has(time))events.set(time,{add:[],remove:[]});
        events.get(time)[add?'add':'remove'].push(row);
      }
      const times=[...events.keys()].sort((a,b)=>a-b),active=new Set();
      for(let i=0;i<times.length-1;i++){
        const start=times[i],event=events.get(start);
        for(const row of event.remove)active.delete(row);
        for(const row of event.add)active.add(row);
        let text='';
        for(const row of active){text+=(text?' ':'')+row.text;if(text.length>4000)break}
        if(text&&text.length<=4000)out.push({start,end:times[i+1],text,sentence:text,offset:0});
        else if(text)out.push({start,end:times[i+1],text:'',sentence:'',offset:0,nativeOnly:true});
      }
    }
    flush();return out;
  }
  function command(action,seconds,v){
    return !(v||document).dispatchEvent(new CustomEvent('subtitle-mine:player-control',{detail:{action,seconds},cancelable:true,bubbles:true}));
  }
  function playback(site,v,play){
    if((site==='youtube'||site==='disney')&&command(play?'play':'pause',undefined,v))return Promise.resolve();
    if(play)return v.play();
    v.pause();return Promise.resolve();
  }
  function seek(site,v,time){
    if(site==='netflix')return command('seek',time);
    if(site==='youtube'&&command('seek',time,v))return true;
    // Disney's full programme clock can differ from its <video> clock;
    // don't expose seek until we have a verified mapping.
    if(site==='disney')return false;
    v.currentTime=time;return true;
  }
  globalThis.SubtitleMineStreams={video,player,ad,captionRoots,renderedCaption,selectedTrack,trackRows,timeline,playback,seek,normalize};
})();
