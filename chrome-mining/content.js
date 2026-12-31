(() => {
  let videoId=null, playerVideo=null, panel=null, line=null, status=null, previous=null, replay=null, next=null;
  let cues=[], language='', active=-1, drag=null, busy=false, requestGeneration=0, ccAttempt=0, queued=false;
  let trackText=null, captionTimer=null, mountedPlayer=null, selection=null;
  const watchId=()=>location.pathname==='/watch'?new URLSearchParams(location.search).get('v'):null;
  const video=()=>document.querySelector('#movie_player video');
  const node=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};
  const announce=(message,error=false)=>{if(status){status.textContent=message;status.classList.toggle('sm-error',error)}};
  function activeCaption(){
    return playerVideo&&!document.querySelector('#movie_player.ad-showing')?DualSub.activeLine(cues,playerVideo.currentTime):-1;
  }
  function draw(){
    if(!line)return;
    const cue=cues[active];line.replaceChildren();
    if(!cue){line.textContent=cues.length?'Waiting for the next subtitle…':'Waiting for YouTube captions…';return}
    for(const word of SubtitleMine.words(cue.text,language)){
      if(!word.word){line.append(document.createTextNode(word.text));continue}
      const span=node('span','sm-word',word.text);
      span.dataset.from=word.start;span.dataset.to=word.end;span.tabIndex=0;
      span.setAttribute('role','button');span.setAttribute('aria-label','Mine '+word.text);
      if(selection&&word.start<selection.end&&word.end>selection.start)span.classList.add('sm-picked');
      line.append(span);
    }
  }
  function refresh(){
    if(!panel)return;
    const fullscreen=!!document.fullscreenElement;
    panel.hidden=fullscreen||!watchId()||!playerVideo;
    const index=activeCaption();
    if(index!==active){active=index;drag=null;selection=null;draw()}
    document.documentElement.classList.toggle('subtitle-mine-active',!panel.hidden&&active>=0);
    previous.disabled=!cues.length;next.disabled=!cues.length;replay.disabled=!cues.length;
    const player=document.querySelector('#movie_player');
    if(player && player!==mountedPlayer){mountedPlayer=player;ccAttempt=0;tryCC()}
  }
  function changeVideo(id){
    if(id===videoId)return;
    videoId=id;cues=[];trackText=null;active=-1;language='';drag=null;selection=null;ccAttempt=0;busy=false;requestGeneration++;
    document.documentElement.classList.remove('subtitle-mine-active');
    if(panel){draw();announce('Click a word or drag a phrase')}
    if(captionTimer){clearTimeout(captionTimer);captionTimer=null}
  }
  function tryCC(){
    if(!watchId()||!playerVideo||cues.length||ccAttempt>=2)return;
    const cc=document.querySelector('#movie_player .ytp-subtitles-button');
    if(!cc||cc.disabled)return;
    if(ccAttempt===0){
      ccAttempt=1;
      if(cc.getAttribute('aria-pressed')!=='true')cc.click();
      captionTimer=setTimeout(()=>{captionTimer=null;tryCC()},3500);
    }else{
      ccAttempt=2;
      if(!cues.length)announce('No captions loaded. Enable or change CC in YouTube.',true);
    }
  }
  function playback(toggle=true){
    if(!playerVideo)return;
    if(toggle&&!playerVideo.paused){playerVideo.pause();return}
    playerVideo.play().catch(()=>announce('Press Play in YouTube.',true));
  }
  function seek(step){
    if(!playerVideo||!cues.length)return;
    const index=DualSub.stepLine(cues,playerVideo.currentTime,step);
    if(index<0)return;playerVideo.currentTime=cues[index].start;playback(false);refresh();
  }
  async function mine(from,to){
    if(busy||videoId!==watchId()||!playerVideo||panel.hidden||activeCaption()!==active)return;
    const payload=SubtitleMine.selectedPayload(cues[active],from,to);if(!payload)return;
    playerVideo.pause();selection={start:from,end:to};draw();panel.focus({preventScroll:true});
    busy=true;const generation=++requestGeneration;announce('Opening Vocabulary Capture…');
    try{
      const answer=await chrome.runtime.sendMessage(payload);
      if(generation!==requestGeneration)return;
      const messages={ok:'Captured · Space resumes playback',busy:'Vocabulary Capture is busy. Finish the current request and retry.',
        bridge_missing:'Install the Windows bridge, then retry.',not_running:'Start or reload the updated AI Tools script.',
        unavailable:'Vocabulary Capture did not respond. Retry.',invalid:'Invalid selection.',rejected:'Capture could not be opened.'};
      announce(messages[answer?.status]||'Vocabulary Capture unavailable. Retry.',answer?.status!=='ok');
    }catch{if(generation===requestGeneration)announce('Install the Windows bridge or reload the extension.',true)}
    finally{if(generation===requestGeneration)busy=false}
  }
  const wordAt=e=>{const w=document.elementFromPoint(e.clientX,e.clientY)?.closest('.sm-word');return w&&line.contains(w)?w:null};
  function build(){
    panel=node('section');panel.id='subtitle-mine-bar';panel.tabIndex=-1;panel.setAttribute('aria-label','Subtitle Mine');
    const head=node('div','sm-head'),title=node('span','sm-title','Subtitle Mine'),nav=node('div','sm-nav');
    const navButton=(text,label,step)=>{const b=node('button','',text);b.type='button';b.title=label;b.setAttribute('aria-label',label);
      b.addEventListener('click',e=>{if(e.isTrusted){seek(step);panel.focus({preventScroll:true})}});return b};
    previous=navButton('‹','Previous subtitle',-1);replay=navButton('↻','Replay subtitle',0);next=navButton('›','Next subtitle',1);
    nav.append(previous,replay,next);head.append(title,nav);
    line=node('div','sm-line');line.setAttribute('aria-label','Clickable subtitle');
    status=node('span','sm-status','Ready');status.setAttribute('role','status');
    const foot=node('div','sm-foot');foot.append(node('span','','Click a word or drag a phrase · Space: play/pause'),status);
    panel.append(head,line,foot);draw();
    line.addEventListener('pointerdown',e=>{
      const w=e.target.closest('.sm-word');if(!e.isTrusted||!w||e.button!==0||busy||activeCaption()!==active)return;
      playerVideo?.pause();e.preventDefault();drag={from:+w.dataset.from,to:+w.dataset.to,lastFrom:+w.dataset.from,lastTo:+w.dataset.to,id:e.pointerId};
    });
  }
  document.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId||!e.isTrusted)return;
    const w=wordAt(e);if(!w)return;drag.lastFrom=+w.dataset.from;drag.lastTo=+w.dataset.to;const from=Math.min(drag.from,+w.dataset.from),to=Math.max(drag.to,+w.dataset.to);
    for(const span of line.querySelectorAll('.sm-word'))span.classList.toggle('sm-picked',+span.dataset.from<to&&+span.dataset.to>from);
  });
  document.addEventListener('pointerup',e=>{
    if(!drag||drag.id!==e.pointerId||!e.isTrusted)return;
    const initial=drag;drag=null;const w=wordAt(e);
    if(!w&&!line.contains(document.elementFromPoint(e.clientX,e.clientY))){draw();return}
    mine(Math.min(initial.from,w?+w.dataset.from:initial.lastFrom),Math.max(initial.to,w?+w.dataset.to:initial.lastTo));
  });
  document.addEventListener('pointercancel',()=>{if(drag){drag=null;draw()}});
  document.addEventListener('keydown',e=>{
    if(!e.isTrusted||!panel||panel.hidden||!playerVideo||watchId()!==videoId||e.isComposing||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
    const target=e.target instanceof Element?e.target:null;
    const word=target?.closest('#subtitle-mine-bar .sm-word');
    if(word&&(e.code==='Enter'||e.code==='Space')){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)mine(+word.dataset.from,+word.dataset.to);return}
    if(e.code!=='Space'||target?.closest('input,textarea,select,button,[contenteditable]:not([contenteditable=false]),[role=button]'))return;
    // Native YouTube handles Space elsewhere; only own panel focus is intercepted.
    if(!panel.contains(target))return;
    e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)playback();
  },true);
  function mount(){
    queued=false;const id=watchId();changeVideo(id);
    const current=id?video():null;
    if(current!==playerVideo){
      if(playerVideo)for(const e of ['timeupdate','seeked','loadedmetadata','play','pause'])playerVideo.removeEventListener(e,refresh);
      playerVideo=current;mountedPlayer=null;
      if(current)for(const e of ['timeupdate','seeked','loadedmetadata','play','pause'])current.addEventListener(e,refresh);
    }
    if(!id||!current){if(panel)panel.hidden=true;return}
    if(!panel)build();
    const below=document.querySelector('ytd-watch-flexy #below')||document.querySelector('#below');
    const anchor=document.querySelector('#player');
    if(below){if(panel.parentElement!==below||below.firstElementChild!==panel)below.prepend(panel)}
    else if(anchor?.parentElement&&panel.previousElementSibling!==anchor)anchor.after(panel);
    if(!panel.isConnected)return;
    refresh();tryCC();
  }
  function schedule(){if(!queued){queued=true;requestAnimationFrame(mount)}}
  window.addEventListener('message',e=>{
    const d=e.data,id=watchId();if(e.source!==window||e.origin!==location.origin||!id||d?.dualsub!=='track'||d.videoId!==id||
       typeof d.text!=='string'||d.text.length>8*1024*1024||typeof d.lang!=='string'||d.lang.length>40)return;
    changeVideo(id);
    if(d.text===trackText&&language===d.lang)return;
    try{
      const parsed=SubtitleMine.miningCues(DualSub.parseCaptions(d.text),d.lang);if(!parsed.length)return;
      trackText=d.text;cues=parsed;language=d.lang;active=-1;drag=null;selection=null;
      if(captionTimer){clearTimeout(captionTimer);captionTimer=null}
      announce('Click a word or drag a phrase');draw();schedule();
    }catch{}
  });
  document.addEventListener('yt-navigate-finish',schedule);
  document.addEventListener('fullscreenchange',schedule);
  const observe=()=>{
    new MutationObserver(records=>{
      if(!panel?.isConnected || !playerVideo?.isConnected || watchId()!==videoId) schedule();
    }).observe(document.documentElement,{childList:true,subtree:true});
    schedule();
  };
  if(document.documentElement)observe();else document.addEventListener('DOMContentLoaded',observe,{once:true});
})();
