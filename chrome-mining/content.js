(() => {
  let videoId=null, playerVideo=null, panel=null, line=null, status=null, title=null, previous=null, replay=null, next=null;
  let cues=[], language='', active=-1, drag=null, busy=false, requestGeneration=0, ccAttempt=0, queued=false;
  let trackText=null, captionTimer=null, ccDeadline=0, ccUserTouched=false, selection=null;
  let observedPlayer=null, adObserver=null, boundaryTimer=null, adWasShowing=false;
  const watchId=()=>location.pathname==='/watch'?new URLSearchParams(location.search).get('v'):null;
  const video=()=>document.querySelector('#movie_player video');
  const node=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};
  const announce=(message,error=false)=>{if(status){status.textContent=message;status.classList.toggle('sm-error',error)}};
  // Extension-owned preference, shared across YouTube tabs without changing
  // the player's actual CC switch. Default preserves the existing layout.
  const nativeCaptionKey='showNativeYoutubeCaptions';
  let nativeCaptionControl=null, showNativeCaptions=false, preferenceReady=false, preferenceSaving=false, preferenceRevision=0;
  function applyNativeCaptionPreference(value){
    showNativeCaptions=value===true;
    document.documentElement?.classList.toggle('subtitle-mine-show-native',showNativeCaptions);
    if(nativeCaptionControl){
      nativeCaptionControl.checked=showNativeCaptions;
      nativeCaptionControl.disabled=!preferenceReady||preferenceSaving;
    }
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area!=='local'||!Object.hasOwn(changes,nativeCaptionKey))return;
    preferenceRevision++;
    applyNativeCaptionPreference(changes[nativeCaptionKey].newValue);
  });
  const initialRevision=preferenceRevision;
  chrome.storage.local.get({[nativeCaptionKey]:false}).then(values=>{
    preferenceReady=true;
    applyNativeCaptionPreference(initialRevision===preferenceRevision?values[nativeCaptionKey]:showNativeCaptions);
  }).catch(()=>{
    if(nativeCaptionControl)nativeCaptionControl.title='Could not load caption preference. Reload the page.';
  });
  async function saveNativeCaptionPreference(event){
    if(!event.isTrusted||!preferenceReady||preferenceSaving){
      applyNativeCaptionPreference(showNativeCaptions);return;
    }
    const value=nativeCaptionControl.checked, revision=preferenceRevision;
    preferenceSaving=true;nativeCaptionControl.disabled=true;
    try{
      await chrome.storage.local.set({[nativeCaptionKey]:value});
      if(revision===preferenceRevision)applyNativeCaptionPreference(value);
    }catch{
      announce('Could not save caption preference. Retry.',true);
    }finally{
      preferenceSaving=false;applyNativeCaptionPreference(showNativeCaptions);
    }
  }
  const adShowing=()=>!!document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting');
  function liveContext(){
    return playerVideo?.isConnected&&playerVideo===video()&&videoId===watchId()&&videoId&&!adShowing()&&!document.fullscreenElement;
  }
  function displayedCaption(){
    return liveContext()?SubtitleMine.displayedLine(cues,playerVideo.currentTime):-1;
  }
  function idleText(){
    if(adShowing())return 'Captions resume after the ad.';
    return cues.length?'Captions ready. Waiting for the first subtitle.':'Waiting for YouTube captions.';
  }
  function draw(){
    if(!line)return;
    const cue=cues[active];line.replaceChildren();
    if(!cue){line.textContent=idleText();return}
    for(const word of SubtitleMine.words(cue.text,language)){
      if(!word.word){line.append(document.createTextNode(word.text));continue}
      const span=node('span','sm-word',word.text);
      span.dataset.from=word.start;span.dataset.to=word.end;span.tabIndex=0;
      span.setAttribute('role','button');span.setAttribute('aria-label','Mine '+word.text);
      if(selection&&word.start<selection.end&&word.end>selection.start)span.classList.add('sm-picked');
      line.append(span);
    }
  }
  function cancelBoundary(){
    if(boundaryTimer!==null){clearTimeout(boundaryTimer);boundaryTimer=null}
  }
  function scheduleBoundary(index,playing,time){
    cancelBoundary();
    if(playerVideo.paused||playerVideo.seeking||playerVideo.readyState<3||playerVideo.playbackRate<=0)return;
    const boundary=playing>=0?Math.min(cues[playing].end,cues[index+1]?.start??Infinity):cues[index+1]?.start;
    if(!Number.isFinite(boundary)||boundary<=time)return;
    const delay=(boundary-time)*1000/playerVideo.playbackRate;
    // timeupdate resynchronizes the clock. There is no polling during silence,
    // a paused video or playback stalled before this deadline.
    if(delay<=1000)boundaryTimer=setTimeout(()=>{
      boundaryTimer=null;
      refresh(false);
    },Math.max(1,delay+10));
  }
  function refresh(reschedule=true){
    if(!panel)return;
    const fullscreen=!!document.fullscreenElement, ad=adShowing();
    if(ad!==adWasShowing){
      adWasShowing=ad;requestGeneration++;busy=false;drag=null;selection=null;
      announce('Click a word or drag a phrase');
    }
    panel.hidden=fullscreen||!watchId()||!playerVideo;
    const valid=liveContext(), time=playerVideo?.currentTime,
      index=valid?SubtitleMine.displayedLine(cues,time):-1, playing=valid?DualSub.activeLine(cues,time):-1;
    if(index!==active){active=index;drag=null;selection=null;draw()}
    else if(index<0&&line.textContent!==idleText())draw();
    const held=active>=0&&playing!==active;
    const label=held?'Previous clickable subtitle':'Clickable subtitle';
    if(line.getAttribute('aria-label')!==label)line.setAttribute('aria-label',label);
    const heading=held?'Subtitle Mine · Previous subtitle':'Subtitle Mine';
    if(title.textContent!==heading)title.textContent=heading;
    document.documentElement.classList.toggle('subtitle-mine-active',!panel.hidden&&playing>=0);
    const unavailable=!valid||!cues.length;
    previous.disabled=unavailable;next.disabled=unavailable;replay.disabled=unavailable;
    if(unavailable||playerVideo.paused)cancelBoundary();
    else if(reschedule!==false)scheduleBoundary(index,playing,time);
  }
  function changeVideo(id){
    if(id===videoId)return;
    cancelBoundary();videoId=id;cues=[];trackText=null;active=-1;language='';drag=null;selection=null;ccAttempt=0;ccDeadline=0;busy=false;requestGeneration++;
    document.documentElement.classList.remove('subtitle-mine-active');
    if(panel){draw();announce('Click a word or drag a phrase')}
    if(captionTimer){clearTimeout(captionTimer);captionTimer=null}
  }
  function tryCC(){
    if(captionTimer||!liveContext()||cues.length||ccAttempt>=2||ccUserTouched)return;
    if(!ccDeadline)ccDeadline=performance.now()+8000;
    const cc=document.querySelector('#movie_player .ytp-subtitles-button');
    if(ccAttempt===0&&cc&&!cc.disabled&&cc.getAttribute('aria-disabled')!=='true'){
      // Exactly one initial activation; never turn CC back on after a user action.
      ccAttempt=1;
      if(cc.getAttribute('aria-pressed')!=='true')cc.click();
      captionTimer=setTimeout(()=>{captionTimer=null;tryCC()},3500);
    }else if(ccAttempt===1||performance.now()>=ccDeadline){
      ccAttempt=2;
      if(!cues.length)announce('No captions loaded. Enable or change CC in YouTube.',true);
    }else captionTimer=setTimeout(()=>{captionTimer=null;tryCC()},250);
  }
  function respectCC(){
    ccUserTouched=true;
    if(captionTimer){clearTimeout(captionTimer);captionTimer=null}
  }
  document.addEventListener('click',e=>{
    if(e.isTrusted&&e.target instanceof Element&&e.target.closest('#movie_player .ytp-subtitles-button'))respectCC();
  },true);

  function playback(toggle=true){
    if(!liveContext())return;
    if(toggle&&!playerVideo.paused){playerVideo.pause();return}
    playerVideo.play().catch(()=>announce('Press Play in YouTube.',true));
  }
  function seek(step){
    if(!liveContext()||!cues.length)return;
    const index=DualSub.stepLine(cues,playerVideo.currentTime,step);
    if(index<0)return;playerVideo.currentTime=cues[index].start;playback(false);refresh();
  }
  async function mine(from,to){
    if(busy||!liveContext()||panel.hidden||active<0||displayedCaption()!==active)return;
    const payload=SubtitleMine.selectedPayload(cues[active],from,to);if(!payload)return;
    playerVideo.pause();selection={start:from,end:to};draw();panel.focus({preventScroll:true});
    busy=true;const generation=++requestGeneration;announce('Opening Vocabulary Capture…');
    try{
      const answer=await chrome.runtime.sendMessage({watchUrl:location.href,payload});
      if(generation!==requestGeneration)return;
      const messages={ok:'Captured · Space resumes playback',busy:'Vocabulary Capture is busy. Finish the current request and retry.',
        bridge_missing:'Install the Windows bridge, then retry.',not_running:'Start or reload the updated AI Tools script.',
        unavailable:'Vocabulary Capture did not respond. Retry.',invalid_context:'Open a YouTube video and retry.',invalid:'Invalid selection.',rejected:'Capture could not be opened.'};
      announce(messages[answer?.status]||'Vocabulary Capture unavailable. Retry.',answer?.status!=='ok');
    }catch{if(generation===requestGeneration)announce('Install the Windows bridge or reload the extension.',true)}
    finally{if(generation===requestGeneration)busy=false}
  }
  const wordAt=e=>{const w=document.elementFromPoint(e.clientX,e.clientY)?.closest('.sm-word');return w&&line.contains(w)?w:null};
  function build(){
    panel=node('section');panel.id='subtitle-mine-bar';panel.tabIndex=-1;panel.setAttribute('aria-label','Subtitle Mine');
    const head=node('div','sm-head'),nav=node('div','sm-nav');title=node('span','sm-title','Subtitle Mine');
    const navButton=(text,label,step)=>{const b=node('button','',text);b.type='button';b.title=label;b.setAttribute('aria-label',label);
      b.addEventListener('click',e=>{if(e.isTrusted){seek(step);panel.focus({preventScroll:true})}});return b};
    previous=navButton('‹','Previous subtitle',-1);replay=navButton('↻','Replay subtitle',0);next=navButton('›','Next subtitle',1);
    nativeCaptionControl=node('input');nativeCaptionControl.type='checkbox';
    nativeCaptionControl.addEventListener('change',saveNativeCaptionPreference);
    const captionSetting=node('label','sm-native-caption');
    captionSetting.title='Show native YouTube captions as well as the mining panel';
    captionSetting.append(nativeCaptionControl,node('span','','Show native captions'));
    applyNativeCaptionPreference(showNativeCaptions);
    const controls=node('div','sm-head-controls');
    nav.append(previous,replay,next);controls.append(captionSetting,nav);head.append(title,controls);
    line=node('div','sm-line');line.setAttribute('aria-label','Clickable subtitle');
    status=node('span','sm-status','Ready');status.setAttribute('role','status');
    const foot=node('div','sm-foot');foot.append(node('span','','Click a word or drag a phrase · Space: play/pause'),status);
    panel.append(head,line,foot);draw();
    line.addEventListener('pointerdown',e=>{
      const w=e.target.closest('.sm-word');if(!e.isTrusted||!w||e.button!==0||busy||!liveContext()||active<0||displayedCaption()!==active)return;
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
    if(e.isTrusted&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&e.key?.toLowerCase()==='c'&&watchId()&&
      !e.target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable=false])'))respectCC();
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
    const player=current?.closest('#movie_player')||null;
    if(player!==observedPlayer){
      adObserver?.disconnect();observedPlayer=player;
      if(player){
        adObserver=new MutationObserver(schedule);
        adObserver.observe(player,{attributes:true,attributeFilter:['class']});
      }
    }
    if(current!==playerVideo){
      cancelBoundary();requestGeneration++;busy=false;drag=null;selection=null;
      if(panel)announce('Click a word or drag a phrase');
      if(playerVideo)for(const e of ['timeupdate','seeking','seeked','loadedmetadata','play','pause','ended','ratechange','waiting','playing'])playerVideo.removeEventListener(e,refresh);
      playerVideo=current;
      if(current)for(const e of ['timeupdate','seeking','seeked','loadedmetadata','play','pause','ended','ratechange','waiting','playing'])current.addEventListener(e,refresh);
    }
    if(!id||!current){if(panel)panel.hidden=true;document.documentElement.classList.remove('subtitle-mine-active');return}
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
      trackText=d.text;cues=parsed;language=d.lang;active=-1;drag=null;selection=null;requestGeneration++;busy=false;
      if(captionTimer){clearTimeout(captionTimer);captionTimer=null}
      announce('Click a word or drag a phrase');if(panel)refresh();schedule();
    }catch{}
  });
  document.addEventListener('yt-navigate-finish',schedule);
  document.addEventListener('fullscreenchange',schedule);
  const observe=()=>{
    new MutationObserver(()=>{
      if(!panel?.isConnected || !playerVideo?.isConnected || watchId()!==videoId) schedule();
    }).observe(document.documentElement,{childList:true,subtree:true});
    schedule();
  };
  if(document.documentElement)observe();else document.addEventListener('DOMContentLoaded',observe,{once:true});
})();
