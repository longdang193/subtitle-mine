(() => {
  let videoId=null, playerVideo=null, panel=null, line=null, status=null, title=null, previous=null, replay=null, next=null;
  let cues=[], language='', active=-1, drag=null, busy=false, requestGeneration=0, ccAttempt=0, queued=false;
  let sourceTrackKey='', streamRevision=0, transcriptEpoch=0,originalRaw=null,originalLang='',originalProof=null,mergedKey='';
  let history=null,historyRows=[],windowStart=-1,renderedSource=null;
  const sentencePanel=SubtitleMineListening.createPanel();
  const typography=SubtitleMineTypography.create();
  let transcript=null;
  const listening=SubtitleMineListening.create(), listeningKey='subtitleMineListening';
  let listeningMode='off', listeningPlan=null, listeningControl=null, listeningNote=null, listeningReady=false, listeningRevision=0, listeningHeld=null, listeningDisconnected=false;
  let trackText=null, captionTimer=null, ccDeadline=0, ccUserTouched=false, selection=null;
  let observedPlayer=null, adObserver=null, boundaryTimer=null, boundarySchedule=null, adWasShowing=false;
  let replayRequest=null,replayHint=null;
  const site=SubtitleMineSites.site(location.href), youtube=site==='youtube';
  const streams=globalThis.SubtitleMineStreams;
  const translation=SubtitleMineTranslationUI.create(translationState,()=>transcript?.translationChanged());
  const smartMerge=youtube?SubtitleMineSmartMergeUI.create({getState:()=>({id:watchId(),video:playerVideo,sourceKey:sourceTrackKey,lang:originalLang,raw:originalRaw,rawText:trackText,audioProof:originalProof,captionTime:cues[active]?.start,displayStart:cues[visibleStart()]?.start,displayEnd:cues[active]?.end,valid:!!liveContext()}),
    install:(raw,lang,key)=>setMergedTrack(raw,lang,key),restore:()=>{if(mergedKey&&originalRaw)setMergedTrack(originalRaw,originalLang,'')},seek:time=>{if(canSeek())seekIndex(SubtitleMine.displayedLine(cues,time))}}):null;
  function setMergedTrack(raw,lang,key){
    if(!youtube||!originalRaw)return;
    mergedKey=key;cues=key?streams.timeline(raw,lang):SubtitleMine.miningCues(raw,lang);language=lang;setListeningPlan(raw);transcriptEpoch++;active=-1;drag=null;selection=null;requestGeneration++;busy=false;
    if(panel)refresh();
  }
  let translationSeekGeneration=0;
  function translationState(live){
    return {site,id:watchId(),sourceKey:youtube?(mergedKey?'merged:'+mergedKey:sourceTrackKey):String(streamRevision),smartMerged:!!mergedKey,language,cue:cues[active],cues,active,validTrack,
      fragment:streamMode==='fragment',video:playerVideo,historyRows,seekGeneration:translationSeekGeneration,valid:!!panel&&!panel.hidden&&(live===undefined?!!liveContext():live)};
  }
  let lastWatchUrl, lastWatchId;
  // URL parsing is expensive on mutation/timeupdate hot paths; compare
  // the exact live href first, including query/hash changes.
  const watchId=()=>{
    const href=location.href;
    if(href!==lastWatchUrl){lastWatchUrl=href;lastWatchId=SubtitleMineSites.watchId(href)}
    return lastWatchId;
  };
  const video=()=>streams.video(site,playerVideo);
  let streamMode='none', streamShown=false, ignoredFragment='', streamTrack=null, streamTrackLength=-1, streamTrackFirst=null, streamTrackLast=null;
  let retiredVideo=null, retiredSrc='', retiredRoute=null, retiredCaption='', retiredLoad=false;
  const retiredTracks=new WeakMap();
  function retireTracks(v){
    for(const track of v?.textTracks||[])if(!retiredTracks.has(track))retiredTracks.set(track,new Set(track.cues||[]));
  }
  function validTrack(track){
    if(!track)return false;
    const old=retiredTracks.get(track);
    if(!old)return true;
    const list=track.cues;
    if(!list?.length||!old.size)return false;
    for(const cue of list)if(old.has(cue))return false;
    retiredTracks.delete(track);return true;
  }
  let captionObserver=null, observedCaptionRoots=[], observedTextTrack=null;
  let tagSourceKey=null, tagAbort=null, tagRows=null, tagMetadata=null, tagSource=null, streamObserver=null, streamError=false, badgeObserver=null, observedBadge=null;
  function resetStream(){
    streamRevision++;transcriptEpoch++;
    clearListeningPlan();
    tagAbort?.abort();tagAbort=null;tagSourceKey=null;tagRows=null;tagMetadata=null;tagSource=null;
    observedTextTrack?.removeEventListener('cuechange',schedule);observedTextTrack=null;
    streamMode='none';streamShown=false;ignoredFragment='';streamTrack=null;streamTrackLength=-1;
    streamTrackFirst=null;streamTrackLast=null;streamError=false;
  }
  function replaceStreamCues(raw,lang,mode){
    if(mode!==streamMode||lang!==language){streamRevision++;transcriptEpoch++}
    cues=mode==='fragment'?raw:streams.timeline(raw,lang);
    setListeningPlan(mode==='fragment'?null:raw);
    language=lang;streamMode=mode;active=-1;drag=null;selection=null;
    // syncStream runs only inside refresh; render the final current cue once.
  }
  function syncStream(){
    if(youtube||!playerVideo)return;
    const nativeTrack=streams.selectedTrack(playerVideo);
    if(nativeTrack!==observedTextTrack){
      observedTextTrack?.removeEventListener('cuechange',schedule);
      observedTextTrack=nativeTrack;
      observedTextTrack?.addEventListener('cuechange',schedule);
    }
    if(site==='tagesschau'){
      const metadata=observedPlayer?.getAttribute('data-v');
      if(metadata!==tagMetadata){tagMetadata=metadata;tagSource=SubtitleMineTagesschau.sourceFor(playerVideo)}
      const source=tagSource;
      if((source?.key??null)!==tagSourceKey){
        streamRevision++;
        tagAbort?.abort();tagAbort=null;tagSourceKey=source?.key??null;tagRows=null;streamError=false;
        if(streamMode==='tagesschau'||streamMode==='fragment'){
          ignoredFragment=streams.renderedCaption(site,observedPlayer);
          replaceStreamCues([], '', 'none');
        }
        if(source){
          const controller=new AbortController();tagAbort=controller;
          SubtitleMineTagesschau.load(source,controller.signal).then(rows=>{
            if(tagAbort!==controller||controller.signal.aborted)return;
            tagRows=rows;refresh();
          }).catch(()=>{
            if(tagAbort!==controller||controller.signal.aborted)return;
            streamError=true;refresh();
          });
        }
      }
      if(tagRows?.length){
        if(streamMode!=='tagesschau')replaceStreamCues(tagRows,source?.lang||'de','tagesschau');
        return;
      }
    }
    if(nativeTrack&&!validTrack(nativeTrack)){
      if(streamMode!=='none')replaceStreamCues([], '', 'none');
      streamShown=false;return;
    }
    const list=nativeTrack?.cues;
    if(list?.length){
      const size=list.length,first=list[0],last=list[size-1];
      if(streamMode!=='track'||nativeTrack!==streamTrack||size!==streamTrackLength||first!==streamTrackFirst||last!==streamTrackLast){
        if(streamTrack!==nativeTrack)streamRevision++;
        streamTrack=nativeTrack;streamTrackLength=size;streamTrackFirst=first;streamTrackLast=last;
        const rows=streams.trackRows(nativeTrack);
        if(rows.length)replaceStreamCues(rows,nativeTrack.language||'','track');
        else if(streamMode==='track')replaceStreamCues([], '', 'none');
      }
      if(streamMode==='track')return;
    }else if(streamMode==='track'){
      replaceStreamCues([], '', 'none');streamTrack=null;
    }
    const text=streams.renderedCaption(site,observedPlayer);
    if(ignoredFragment&&text===ignoredFragment)return;
    ignoredFragment='';retiredCaption='';
    if(text){
      if(streamMode!=='fragment'||cues[0]?.text!==text||!streamShown){
        replaceStreamCues([{start:0,end:1,text,sentence:text,offset:0}],nativeTrack?.language||'', 'fragment');
      }
      streamShown=true;
    }else streamShown=false;
  }
  const node=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};
  const announce=(message,error=false)=>{if(status){status.textContent=!error&&message==='Click a word or drag a phrase'?'':message;status.classList.toggle('sm-error',error)}transcript?.announce(message,error)};
  // Extension-owned preference, shared across supported tabs without changing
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
  function clearListeningPlan(){replayRequest=null;listeningPlan=null;listening.reset();sentencePanel.reset();listeningHeld=null}
  function setListeningPlan(raw){
    clearListeningPlan();
    if(raw?.length)listeningPlan=SubtitleMineListening.plan(raw,cues);
  }
  function resetListening(){listening.reset();sentencePanel.reset();listeningHeld=null}
  function applyListeningMode(value){
    const mode=SubtitleMineListening.mode(value);
    if(listeningMode!==mode){replayRequest=null;listeningMode=mode;resetListening()}
    if(replay)replay.title=mode==='sentence'?'Replay current sentence (Ctrl+Space)':'Replay subtitle (Ctrl+Space)';
    if(listeningControl){listeningControl.value=mode;listeningControl.disabled=!listeningReady;refresh()}
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area!=='local'||!Object.hasOwn(changes,listeningKey))return;
    listeningRevision++;applyListeningMode(changes[listeningKey].newValue);
  });
  const initialListeningRevision=listeningRevision;
  chrome.storage.local.get({[listeningKey]:'off'}).then(values=>{
    listeningReady=true;
    applyListeningMode(initialListeningRevision===listeningRevision?values[listeningKey]:listeningMode);
  }).catch(()=>{if(listeningControl)listeningControl.title='Could not load Listening mode. Reload the page.'});
  async function saveListeningMode(event){
    if(!event.isTrusted||!listeningReady){applyListeningMode(listeningMode);return}
    const mode=SubtitleMineListening.mode(listeningControl.value),revision=listeningRevision;
    try{
      await chrome.storage.local.set({[listeningKey]:mode});
      if(revision===listeningRevision)applyListeningMode(mode);
    }catch(error){
      // Chrome invalidates existing content-script contexts on extension
      // reload. Retrying storage in that context cannot succeed. Stop
      // automatic pauses in this stale document, but retain the saved
      // preference for the next fresh page.
      if(/extension context invalidated/i.test(String(error?.message||error))){
        listeningDisconnected=true;listeningReady=false;
        applyListeningMode('off');
        announce('Subtitle Mine was reloaded. Refresh this tab to reconnect.',true);
        return;
      }
      applyListeningMode(listeningMode);announce('Could not save Listening mode. Retry.',true);
    }
    if(panel?.isConnected&&!panel.hidden&&document.activeElement===listeningControl)panel.focus({preventScroll:true});
  }
  function listeningStatus(valid){
    if(!listeningNote)return;
    let message='';
    if(listeningDisconnected)message='Listening disconnected. Refresh this tab.';
    else if(replayRequest)message=listeningMode==='sentence'?'Replaying sentence\u2026':'Replaying subtitle\u2026';
    else if(listeningMode!=='off'){
      if(listeningHeld!==null)message='Paused after '+(listeningMode==='chunk'?'chunk':'sentence')+' · Space to resume';
      else if(valid&&streamMode==='fragment')message='Listening pauses need timed subtitles; live fragments have no reliable end time.';
      else if(valid&&listeningPlan&&!listeningPlan[listeningMode].length)message='No '+(listeningMode==='chunk'?'chunk':'complete sentence')+' boundaries available.';
      else if(valid&&!listeningPlan)message='Listening mode: waiting for timed subtitles.';
    }
    if(listeningNote.textContent!==message)listeningNote.textContent=message;
  }
  function heldListeningIndex(){return listeningHeld===null?-1:SubtitleMine.displayedLine(cues,listeningHeld-0.000001)}
  const adShowing=()=>streams.ad(site,observedPlayer);
  // A refresh is synchronous: resolve the player, route, ad and fullscreen
  // once. Independent user/event callbacks still obtain a fresh live check.
  function liveContext(snapshot=null){
    if(!playerVideo?.isConnected||!videoId||playerVideo!==(snapshot?snapshot.current:video())||videoId!==(snapshot?snapshot.id:watchId()))return false;
    const fullscreen=snapshot?snapshot.fullscreen:document.fullscreenElement;
    return (youtube||(playerVideo!==retiredVideo&&playerVideo.readyState>0))&&
      !(snapshot?snapshot.ad:adShowing())&&(!fullscreen||(!youtube&&fullscreen!==playerVideo));
  }
  function displayedCaption(live=liveContext()){
    return live?(listeningHeld!==null?heldListeningIndex():streamMode==='fragment'?(cues.length?0:-1):SubtitleMine.displayedLine(cues,playerVideo.currentTime)):-1;
  }
  function idleText(ad=adShowing()){
    if(ad)return 'Captions resume after the ad.';
    if(!youtube&&retiredVideo===playerVideo)return 'Waiting for the new video and its captions.';
    if(youtube)return cues.length?'Captions ready. Waiting for the first subtitle.':'Waiting for YouTube captions.';
    if(cues.length)return 'Captions ready. Waiting for the first subtitle.';
    if(streamError)return 'Subtitle track unavailable. Enable captions in the player.';
    return 'Enable captions in the player, then play to load subtitles.';
  }
  function drawSource(target,cue,index){
    for(const word of SubtitleMine.words(cue.text,language)){
      if(!word.word){target.append(document.createTextNode(word.text));continue}
      const span=node('span','sm-word',word.text);
      span.dataset.from=word.start;span.dataset.to=word.end;span.dataset.cueIndex=index;span.tabIndex=0;
      span.setAttribute('role','button');span.setAttribute('aria-label','Mine '+word.text);
      if(selection&&selection.sentence===cue.sentence&&cue.offset+word.start<selection.end&&cue.offset+word.end>selection.start)
        span.classList.add('sm-picked');
      target.append(span);
    }
  }
  function updateSourceSelection(target,cue){
    for(const word of target.querySelectorAll('.sm-word')){
      const picked=!!selection&&selection.sentence===cue.sentence&&cue.offset+ +word.dataset.from<selection.end&&cue.offset+ +word.dataset.to>selection.start;
      if(word.classList.contains('sm-picked')!==picked)word.classList.toggle('sm-picked',picked);
    }
  }
  function draw(ad){
    if(!line)return;
    const cue=cues[active];
    if(!cue||cue.nativeOnly){
      history.replaceChildren();historyRows=[];history.hidden=true;renderedSource=null;
      line.textContent=cue?.nativeOnly?'Overlapping captions: use the native player captions.':idleText(ad);return;
    }
    const sameSource=(item,source,index)=>item?.cue===source&&item.index===index&&item.lang===language;
    const nextRows=[];
    for(let i=visibleStart();i<active;i++){
      const prior=cues[i];let item=historyRows.find(r=>sameSource(r,prior,i));
      if(!item){
        const chunk=node('div','sm-sentence-chunk'),source=node('div','sm-sentence-line');
        // The formerly active words already carry the correct offsets and
        // cue index. Move them into history rather than segmenting/rendering
        // the same caption again. The active translation has its own row.
        if(sameSource(renderedSource,prior,i)){
          source.append(...line.childNodes);renderedSource=null;
        }else drawSource(source,prior,i);
        const row=node('div','sm-sentence-translation'),body=node('span','sm-sentence-translation-text'),origin=node('span','sm-translation-origin');
        row.setAttribute('aria-label','Earlier subtitle translation');row.hidden=true;
        row.append(body,origin);chunk.append(source,row);
        item={cue:prior,index:i,lang:language,chunk,source,row,body,origin};
      }
      updateSourceSelection(item.source,prior);nextRows.push(item);
    }
    for(const item of historyRows)if(!nextRows.includes(item))item.chunk.remove();
    let cursor=history.firstElementChild;
    for(const item of nextRows){if(item.chunk!==cursor)history.insertBefore(item.chunk,cursor);cursor=item.chunk.nextElementSibling}
    historyRows=nextRows;
    if(history.hidden!==!historyRows.length)history.hidden=!historyRows.length;
    if(!sameSource(renderedSource,cue,active)){
      line.replaceChildren();drawSource(line,cue,active);renderedSource={cue,index:active,lang:language};
    }else updateSourceSelection(line,cue);
  }
  function cancelBoundary(){
    if(boundaryTimer!==null){clearTimeout(boundaryTimer);boundaryTimer=null}
    boundarySchedule=null;
  }
  function scheduleBoundary(index,playing,time,listeningDeadline){
    const rate=playerVideo.playbackRate;
    if(playerVideo.paused||playerVideo.seeking||playerVideo.readyState<3||rate<=0){cancelBoundary();return}
    const captionBoundary=playing>=0?Math.min(cues[playing].end,cues[index+1]?.start??Infinity):cues[index+1]?.start;
    const boundary=Math.min(captionBoundary??Infinity,listeningDeadline??Infinity);
    if(!Number.isFinite(boundary)||boundary<=time){cancelBoundary();return}
    const delay=(boundary-time)*1000/rate;
    // timeupdate resynchronizes the clock. Small clock jitter does not require
    // repeatedly destroying the same timer; a stall, seek, rate change or a
    // different deadline still replaces/cancels it immediately.
    if(delay>1000){cancelBoundary();return}
    const listening=boundary===listeningDeadline,wait=Math.max(1,delay+(listening?2:10)),due=performance.now()+wait;
    // Listening's 2 ms deadline padding is smaller than the general jitter
    // budget. Never keep a timer more than 1 ms early, or it could fire before
    // the boundary and remain unarmed until the next media clock event.
    if(boundaryTimer!==null&&boundarySchedule?.boundary===boundary&&boundarySchedule.rate===rate&&
      boundarySchedule.listening===listening&&boundarySchedule.due>=due-1&&boundarySchedule.due<=due+6)return;
    cancelBoundary();boundarySchedule={boundary,rate,listening,due};
    boundaryTimer=setTimeout(()=>{
      boundaryTimer=null;boundarySchedule=null;refresh(false);
    },wait);
  }
  function awaitingReplay(valid,time,event){
    const request=replayRequest;
    if(!request)return false;
    if(!valid||request.video!==playerVideo||request.cues!==cues||request.mode!==listeningMode||
      ['loadedmetadata','ended'].includes(event)){
      replayRequest=null;cancelBoundary();return false;
    }
    const seekEvent=event==='seeking'||event==='seeked';
    if((time>=request.time&&time-request.time<=.1)||(seekEvent&&Math.abs(time-request.time)<=.1)){
      replayRequest=null;cancelBoundary();resetListening();
      // A held sentence stays silent until a delayed native seek actually
      // reaches its start. Never play the following sentence while waiting.
      playback(false);return false;
    }
    if(seekEvent){replayRequest=null;cancelBoundary();return false} // another seek superseded replay
    if(performance.now()>=request.expires){
      replayRequest=null;cancelBoundary();announce('Replay did not reach the subtitle. Retry or seek using the player.',true);return false;
    }
    // A native seek may acknowledge the command before moving the media
    // clock. Until that happens, don't arm a pause at the old cue or choose
    // the next sentence while a second replay gesture arrives.
    if(boundaryTimer===null)boundaryTimer=setTimeout(()=>{
      boundaryTimer=null;refresh();
    },Math.max(1,request.expires-performance.now()));
    return true;
  }
  function refresh(reschedule=true){
    if(!panel)return;
    if(reschedule?.type==='seeking'||reschedule?.type==='seeked')translationSeekGeneration++;
    const current=video(),id=watchId(),ad=adShowing(),fullscreen=document.fullscreenElement;
    if(!youtube&&current!==playerVideo)schedule();
    if(!youtube&&reschedule?.type==='seeking'&&streamMode==='fragment'){
      transcriptEpoch++;ignoredFragment=cues[0]?.text||ignoredFragment;cues=[];active=-1;streamShown=false;selection=null;drag=null;draw(ad);
    }
    if(ad!==adWasShowing){
      adWasShowing=ad;resetListening();transcriptEpoch++;requestGeneration++;busy=false;drag=null;selection=null;
      if(!youtube&&ad){
        const previous=streamMode==='fragment'?cues[0]?.text||'':'';
        resetStream();ignoredFragment=previous;cues=[];active=-1;draw(ad);
      }
      announce('Click a word or drag a phrase');
    }
    const hidden=!!(fullscreen&&(youtube||fullscreen===playerVideo))||!id||!playerVideo;
    if(panel.hidden!==hidden)panel.hidden=hidden;
    const valid=liveContext({current,id,ad,fullscreen}),previousCues=cues;
    if(valid&&!youtube&&!playerVideo.seeking)syncStream();
    const time=playerVideo?.currentTime;
    if(awaitingReplay(valid,time,reschedule?.type)){listeningStatus(valid);return}
    let listeningDeadline;
    if(listeningMode!=='off'){
      const resetClock=['seeking','seeked','loadedmetadata','ended'].includes(reschedule?.type);
      if(resetClock)sentencePanel.reset();
      if(!valid||playerVideo.seeking||playerVideo.ended||streamMode==='fragment')resetListening();
      else{
        const sample=listening.sample(listeningPlan?.[listeningMode],time,!playerVideo.paused&&playerVideo.playbackRate>0,{resetClock,resume:reschedule?.type==='play'});
        listeningHeld=sample.held??null;listeningDeadline=sample.deadline;
        if(sample.pause!==undefined){
          // Set the held row before pausing. The ensuing pause event must not
          // move the panel to the next contiguous subtitle.
          streams.playback(site,playerVideo,false).catch(()=>{resetListening();refresh();announce('Use the native player to pause.',true)});
        }
      }
      listeningStatus(valid);
    }else if(listeningDisconnected||listeningNote?.textContent)listeningStatus(valid);
    const index=valid?(listeningHeld!==null?heldListeningIndex():(streamMode==='fragment'?(cues.length?0:-1):SubtitleMine.displayedLine(cues,time))):-1,
      playing=valid?(streamMode==='fragment'?(streamShown?index:-1):(listeningHeld===null&&index>=0&&time<cues[index].end?index:-1)):-1;
    const start=sentencePanel.sample(cues,index,valid&&listeningMode==='sentence'&&streamMode!=='fragment');
    if(index!==active||previousCues!==cues||start!==windowStart){active=index;windowStart=start;drag=null;selection=null;draw(ad);smartMerge?.updateCoverage()}
    else if(index<0&&line.textContent!==idleText(ad))draw(ad);
    const held=active>=0&&playing!==active;
    const label=held?'Previous clickable subtitle':'Clickable subtitle';
    if(line.getAttribute('aria-label')!==label)line.setAttribute('aria-label',label);
    const heading=streamMode==='fragment'?(held?'Subtitle Mine · Previous live caption fragment':'Subtitle Mine · Live caption fragment'):
      (held?'Subtitle Mine · Previous subtitle':'Subtitle Mine');
    if(title.textContent!==heading)title.textContent=heading;
    document.documentElement.classList.toggle('subtitle-mine-active',!panel.hidden&&((playing>=0&&!cues[playing]?.nativeOnly)||(valid&&listeningHeld!==null&&active>=0&&!cues[active]?.nativeOnly)));
    const unavailable=!valid||!cues.length;
    const cannotSeek=unavailable||streamMode==='fragment'||site==='disney';
    for(const b of [previous,next,replay])if(b.disabled!==cannotSeek)b.disabled=cannotSeek;
    if(replayHint.hidden!==cannotSeek)replayHint.hidden=cannotSeek;
    if(unavailable||playerVideo.paused||streamMode==='fragment')cancelBoundary();
    else if(reschedule!==false)scheduleBoundary(index,playing,time,listeningDeadline);
    translation.update(false,translationState(valid));transcript?.update(false,transcriptState(valid));
  }
  function changeVideo(id){
    if(id===videoId)return;
    if(smartMerge){originalRaw=null;originalProof=null;mergedKey='';smartMerge.invalidate()}
    if(!youtube&&playerVideo&&videoId){
      retiredVideo=playerVideo;retireTracks(playerVideo);retiredSrc=playerVideo.currentSrc;retiredRoute=videoId;
      retiredCaption=streamMode==='fragment'?cues[0]?.text||'':'';
      retiredLoad=false;
    }
    cancelBoundary();resetStream();ignoredFragment=retiredCaption;videoId=id;cues=[];trackText=null;sourceTrackKey='';active=-1;language='';drag=null;selection=null;ccAttempt=0;ccDeadline=0;busy=false;requestGeneration++;
    document.documentElement.classList.remove('subtitle-mine-active');
    if(panel){draw();announce('Click a word or drag a phrase');translation.update();transcript?.update()}
    if(captionTimer){clearTimeout(captionTimer);captionTimer=null}
  }
  function tryCC(){
    if(!youtube||captionTimer||cues.length||ccAttempt>=2||ccUserTouched||!liveContext())return;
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
    streams.playback(site,playerVideo,!(toggle&&!playerVideo.paused)).catch(()=>announce('Use the player to resume playback.',true));
  }
  function canSeek(){
    return !!panel&&!panel.hidden&&!!liveContext()&&!!cues.length&&streamMode!=='fragment'&&site!=='disney';
  }
  function seekIndex(index,replaying=false){
    if(index<0)return;
    cancelBoundary();replayRequest=null;
    if(!replaying)resetListening();
    if(replaying)replayRequest={video:playerVideo,cues,mode:listeningMode,time:cues[index].start,expires:performance.now()+1500};
    if(!streams.seek(site,playerVideo,cues[index].start)){
      replayRequest=null;announce('Seek using the native player.',true);return;
    }
    if(!replaying)playback(false);
    refresh();
  }
  function replayCurrent(){
    if(!canSeek())return;
    // Coalesce separate key presses during an unacknowledged native seek.
    if(replayRequest&&replayRequest.video===playerVideo&&replayRequest.cues===cues&&
      replayRequest.mode===listeningMode&&performance.now()<replayRequest.expires)return;
    const displayed=active>=0&&active<cues.length?active:displayedCaption(true);
    const index=SubtitleMineListening.replayIndex(cues,displayed<0?0:displayed,listeningMode);
    seekIndex(index,true);
  }
  function seek(step){
    if(!canSeek())return;
    const index=listeningHeld!==null?Math.min(cues.length-1,Math.max(0,heldListeningIndex()+Math.sign(step))):DualSub.stepLine(cues,playerVideo.currentTime,step);
    seekIndex(index);
  }
  function transcriptState(live=!!liveContext()){
    const valid=!!panel&&!panel.hidden&&live&&!(streamMode==='fragment'&&playerVideo.seeking);
    return {valid,context:transcriptEpoch,cues,active,language,time:playerVideo?.currentTime||0,
      fragment:streamMode==='fragment',canSeek:valid&&streamMode!=='fragment'&&site!=='disney'};
  }
  function placeTranscript(){
    const side=transcript?.root;if(!side||!panel?.isConnected)return;
    const secondary=youtube&&window.innerWidth>=1000&&!document.querySelector('ytd-watch-flexy[theater]')?
      (document.querySelector('ytd-watch-flexy #secondary-inner')||document.querySelector('ytd-watch-flexy #secondary')):null;
    const overlay=panel.classList.contains('sm-stream-overlay');
    side.classList.toggle('sm-tr-overlay',overlay);
    if(secondary?.checkVisibility?.()!==false&&secondary?.getBoundingClientRect().width>0){if(side.parentElement!==secondary)secondary.prepend(side)}
    else if(overlay){if(side.parentElement!==panel.parentElement)panel.parentElement.append(side)}
    else if(side.previousElementSibling!==panel)panel.after(side);
  }
  function layoutTranscript(){
    const side=transcript?.root;if(!side||!panel)return;
    if(!side.hidden)placeTranscript();
    const overlay=panel.classList.contains('sm-stream-overlay')&&!side.hidden;
    panel.classList.toggle('sm-tr-open',overlay);
    if(overlay){
      const top=Math.max(8,Math.ceil(panel.getBoundingClientRect().bottom+8));
      if(side.style.getPropertyValue('--sm-tr-top')!==top+'px')side.style.setProperty('--sm-tr-top',top+'px');
    }
  }
  function transcriptSeek(cue){
    if(!transcriptState().canSeek||!cues.includes(cue))return;
    replayRequest=null;cancelBoundary();resetListening();
    if(!streams.seek(site,playerVideo,cue.start)){announce('Seek using the native player.',true);return}
    // The timestamp performs navigation once, then hands Space back to playback.
    panel.focus({preventScroll:true});
    playback(false);refresh();
  }
  function visibleStart(){return windowStart>=0?Math.max(active-2,windowStart):active}
  function panelCue(index){return Number.isInteger(index)&&index>=visibleStart()&&index<=active?cues[index]:null}
  function wordRange(word){
    if(!word)return null;
    const cue=panelCue(+word.dataset.cueIndex);
    return cue?{cue,from:cue.offset+ +word.dataset.from,to:cue.offset+ +word.dataset.to}:null;
  }
  function mineRange(range,from=range?.from,to=range?.to){
    if(!range||busy||!liveContext()||panel.hidden||active<0||displayedCaption()!==active||
      range.cue.sentence!==cues[active]?.sentence)return false;
    const sentence=range.cue.sentence;
    return captureCue({text:sentence,sentence,offset:0},from,to,false,true);
  }
  function captureCue(cue,from,to,whole=false,fromPanel=false){
    if(busy||!liveContext()||panel.hidden)return false;
    const source=whole?{text:cue.sentence,sentence:cue.sentence,offset:0}:cue;
    const payload=SubtitleMine.selectedPayload(source,whole?0:from,whole?source.text.length:to);
    if(!payload)return false;
    streams.playback(site,playerVideo,false);
    if(fromPanel||cue===cues[active]||historyRows.some(row=>row.cue===cue)){
      selection={sentence:payload.sentence,start:payload.start,end:payload.end};draw();translation.update();
    }
    panel.focus({preventScroll:true});
    sendCapture(payload);return true;
  }
  async function sendCapture(payload){
    busy=true;const generation=++requestGeneration;announce('Opening Vocabulary Capture…');
    try{
      const answer=await chrome.runtime.sendMessage({watchUrl:location.href,payload});
      if(generation!==requestGeneration)return;
      const messages={ok:'Captured · Space resumes playback',busy:'Vocabulary Capture is busy. Finish the current request and retry.',
        bridge_missing:'Install the Windows bridge, then retry.',not_running:'Start or reload the updated AI Tools script.',
        unavailable:'Vocabulary Capture did not respond. Retry.',invalid_context:'Open a supported video and retry.',invalid:'Invalid selection.',rejected:'Capture could not be opened.'};
      announce(messages[answer?.status]||'Vocabulary Capture unavailable. Retry.',answer?.status!=='ok');
    }catch{if(generation===requestGeneration)announce('Install the Windows bridge or reload the extension.',true)}
    finally{if(generation===requestGeneration)busy=false}
  }
  const sourceAt=target=>target?.closest('.sm-line,.sm-sentence-line');
  const wordAt=e=>{const w=document.elementFromPoint(e.clientX,e.clientY)?.closest('.sm-word');return w&&panel.contains(w)&&sourceAt(w)?w:null};
  function build(){
    panel=node('section');panel.id='subtitle-mine-bar';panel.tabIndex=-1;panel.setAttribute('aria-label','Subtitle Mine');
    const head=node('div','sm-head'),nav=node('div','sm-nav');title=node('span','sm-title','Subtitle Mine');
    const navButton=(text,label,action)=>{const b=node('button','',text);b.type='button';b.title=label;b.setAttribute('aria-label',label);
      b.addEventListener('click',e=>{if(e.isTrusted){action();panel.focus({preventScroll:true})}});return b};
    previous=navButton('‹','Previous subtitle',()=>seek(-1));replay=navButton('↻','Replay subtitle',replayCurrent);next=navButton('›','Next subtitle',()=>seek(1));
    replay.setAttribute('aria-keyshortcuts','Control+Space');
    replay.title=listeningMode==='sentence'?'Replay current sentence (Ctrl+Space)':'Replay subtitle (Ctrl+Space)';
    nativeCaptionControl=node('input');nativeCaptionControl.type='checkbox';
    nativeCaptionControl.addEventListener('change',saveNativeCaptionPreference);
    const captionSetting=node('label','sm-native-caption');
    captionSetting.title='Show native player captions as well as the mining panel';
    captionSetting.append(nativeCaptionControl,node('span','','Show native captions'));
    applyNativeCaptionPreference(showNativeCaptions);
    const listeningSetting=node('label','sm-translation-option');
    listeningControl=node('select');listeningControl.setAttribute('aria-label','Listening mode');
    for(const [value,label] of [['off','Off'],['chunk','Pause after chunk'],['sentence','Pause after sentence']]){
      const option=node('option','',label);option.value=value;listeningControl.append(option);
    }
    listeningControl.value=listeningMode;listeningControl.disabled=!listeningReady;
    listeningControl.addEventListener('change',saveListeningMode);
    listeningSetting.append(node('span','','Listening'),listeningControl);
    const controls=node('div','sm-settings');controls.id='subtitle-mine-settings';controls.setAttribute('role','group');controls.setAttribute('aria-label','Subtitle Mine settings');controls.hidden=true;
    const settingsButton=node('button','sm-settings-toggle','Settings');settingsButton.type='button';settingsButton.setAttribute('aria-controls',controls.id);settingsButton.setAttribute('aria-expanded','false');
    settingsButton.addEventListener('click',e=>{if(e.isTrusted){controls.hidden=!controls.hidden;settingsButton.setAttribute('aria-expanded',String(!controls.hidden))}});
    const translationElements=translation.build(),mergeElements=smartMerge?.build();
    transcript=SubtitleMineTranscript.create({getState:transcriptState,peek:translation.peek,mine:captureCue,seek:transcriptSeek,
      pause:()=>{if(busy||!liveContext())return false;streams.playback(site,playerVideo,false);return true},
      layout:layoutTranscript});
    const transcriptElements=transcript.build();
    nav.append(previous,replay,next);controls.append(captionSetting);if(mergeElements)controls.append(mergeElements.control);controls.append(listeningSetting,translationElements.controls,typography.build(panel));head.append(title);
    history=node('div','sm-sentence-history');history.hidden=true;
    line=node('div','sm-line');line.setAttribute('aria-label','Clickable subtitle');
    status=node('span','sm-status');status.setAttribute('role','status');
    listeningNote=node('span','sm-listening-state');listeningNote.setAttribute('role','status');
    const foot=node('div','sm-foot'),keys=node('span','','Click a word or drag a phrase · Space: play/pause');
    replayHint=node('span','',' · Ctrl+Space: replay');replayHint.hidden=true;keys.append(replayHint);
    const actions=node('div','sm-footer-actions'),hints=node('div','sm-footer-hints');
    actions.append(nav,transcriptElements.toggle);if(mergeElements)actions.append(mergeElements.actions);actions.append(settingsButton);
    hints.append(keys,listeningNote,status);foot.append(actions,hints);
    panel.append(head,history,line,translationElements.row,foot,controls);if(mergeElements)panel.append(mergeElements.box,mergeElements.row,mergeElements.review);draw();
    new ResizeObserver(layoutTranscript).observe(panel);
    panel.addEventListener('pointerdown',e=>{
      const w=e.target.closest('.sm-word');const range=wordRange(w);
      if(!e.isTrusted||!range||e.button!==0||busy||!liveContext()||active<0||displayedCaption()!==active)return;
      streams.playback(site,playerVideo,false);e.preventDefault();
      drag={...range,lastFrom:range.from,lastTo:range.to,id:e.pointerId};
    });
  }
  document.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId||!e.isTrusted)return;
    const range=wordRange(wordAt(e));
    if(!range||range.cue.sentence!==drag.cue.sentence)return;
    drag.lastFrom=range.from;drag.lastTo=range.to;
    const from=Math.min(drag.from,range.from),to=Math.max(drag.to,range.to);
    for(const span of panel.querySelectorAll('.sm-word')){
      const r=wordRange(span);span.classList.toggle('sm-picked',!!r&&r.from<to&&r.to>from);
    }
  });
  document.addEventListener('pointerup',e=>{
    if(!drag||drag.id!==e.pointerId||!e.isTrusted)return;
    const initial=drag;drag=null;const range=wordRange(wordAt(e));
    const source=sourceAt(document.elementFromPoint(e.clientX,e.clientY));
    if(!source||!panel.contains(source)||range&&range.cue.sentence!==initial.cue.sentence){draw();translation.update();return}
    mineRange(initial,Math.min(initial.from,range?.from??initial.lastFrom),Math.max(initial.to,range?.to??initial.lastTo));
  });
  document.addEventListener('pointercancel',()=>{if(drag){drag=null;draw();translation.update()}});
  // Claim the full key gesture before the site's document/window handlers
  // can toggle the same video. Never consume a Space keyup unless we
  // actually claimed its keydown; editable/native controls remain intact.
  let consumedSpace=false;
  function consumeKey(e){
    if(e.code==='Space')consumedSpace=true;
    e.preventDefault();e.stopImmediatePropagation();
  }
  window.addEventListener('keyup',e=>{
    if(e.isTrusted&&e.code==='Space'&&consumedSpace){
      consumedSpace=false;e.preventDefault();e.stopImmediatePropagation();
    }
  },true);
  window.addEventListener('blur',()=>{consumedSpace=false});
  window.addEventListener('keydown',e=>{
    if(e.isTrusted&&e.code==='Space'&&e.repeat&&consumedSpace){consumeKey(e);return}
    if(youtube&&e.isTrusted&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&e.key?.toLowerCase()==='c'&&watchId()&&
      !e.target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable=false])'))respectCC();
    if(!e.isTrusted||!panel||panel.hidden||!playerVideo||watchId()!==videoId||e.isComposing||e.altKey||e.metaKey||e.shiftKey)return;
    const target=e.target instanceof Element?e.target:null;
    if(e.ctrlKey){
      const focused=e.composedPath()[0];
      if(e.code!=='Space'||e.repeat||document.designMode==='on'||[target,focused].some(el=>el instanceof Element&&
        (el.isContentEditable||el.closest('input,textarea,select,[role=textbox],[role=searchbox],[contenteditable]:not([contenteditable=false])')))||!canSeek())return;
      consumeKey(e);replayCurrent();panel.focus({preventScroll:true});return;
    }
    // A focused timestamp (or navigation button) normally activates on Space.
    // If Listening stopped the video, that would seek/replay instead of resume.
    // Keep Enter for button activation; don't intercept editable controls or words.
    if(e.code==='Space'&&listeningHeld!==null&&
      target?.closest('#subtitle-mine-transcript .sm-tr-time,#subtitle-mine-bar .sm-nav button')&&liveContext()){
      consumeKey(e);
      if(!e.repeat){panel.focus({preventScroll:true});playback(false)}return;
    }
    if(target&&transcript?.handleKey(e,target)){if(e.code==='Space')consumedSpace=true;return}
    const word=target?.closest('#subtitle-mine-bar .sm-word');
    if(word&&(e.code==='Enter'||e.code==='Space')){consumeKey(e);if(!e.repeat)mineRange(wordRange(word));return}
    if(e.code!=='Space'||target?.closest('input,textarea,select,button,[contenteditable]:not([contenteditable=false]),[role=button]'))return;
    // Native playback handles Space elsewhere, except when Listening mode
    // is holding a completed unit. Never steal Space from editable controls.
    if(!panel.contains(target)&&!transcript?.contains(target)&&(listeningHeld===null||!liveContext()))return;
    consumeKey(e);
    // A held sentence requires resume, never a toggle that could pause a
    // player which already started processing the same gesture.
    if(!e.repeat)playback(listeningHeld===null);
  },true);
  function mount(){
    queued=false;const id=watchId();changeVideo(id);
    const current=id?video():null;
    if(!youtube&&retiredVideo&&current&&
      (current!==retiredVideo||id===retiredRoute||(current.readyState>0&&current.currentSrc!==retiredSrc))){
      retiredVideo=null;retiredSrc='';retiredRoute=null;retiredLoad=false;
    }
    const player=streams.player(site,current);
    const badge=site==='disney'?document.querySelector('ad-badge-overlay'):null;
    if(badge!==observedBadge){
      badgeObserver?.disconnect();observedBadge=badge;
      if(badge?.shadowRoot){
        badgeObserver=new MutationObserver(schedule);
        badgeObserver.observe(badge.shadowRoot,{childList:true,subtree:true,attributes:true,attributeFilter:['class','style']});
      }
    }
    if(player!==observedPlayer){
      adObserver?.disconnect();streamObserver?.disconnect();observedPlayer?.classList.remove('sm-caption-player');observedPlayer=player;
      if(player){
        adObserver=new MutationObserver(schedule);
        adObserver.observe(player,{attributes:true,attributeFilter:['class']});
        if(!youtube){
          player.classList.add('sm-caption-player');
          streamObserver=new MutationObserver(records=>{
            if(records.some(r=>!panel?.contains(r.target)))schedule();
          });
          streamObserver.observe(player,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['data-v']});
        }
      }
    }
    if(current!==playerVideo){
      if(smartMerge&&playerVideo)smartMerge.invalidate();
      replayRequest=null;cancelBoundary();resetListening();transcriptEpoch++;requestGeneration++;busy=false;drag=null;selection=null;
      if(!youtube){resetStream();ignoredFragment=retiredCaption;cues=[];active=-1;draw()}
      if(panel)announce('Click a word or drag a phrase');
      if(!youtube&&playerVideo?.textTracks)for(const e of ['change','addtrack','removetrack'])playerVideo.textTracks.removeEventListener(e,schedule);
      if(playerVideo)for(const e of ['timeupdate','seeking','seeked','loadedmetadata','play','pause','ended','ratechange','waiting','playing'])playerVideo.removeEventListener(e,refresh);
      playerVideo=current;
      if(!youtube&&current?.textTracks)for(const e of ['change','addtrack','removetrack'])current.textTracks.addEventListener(e,schedule);
      if(current)for(const e of ['timeupdate','seeking','seeked','loadedmetadata','play','pause','ended','ratechange','waiting','playing'])current.addEventListener(e,refresh);
    }
    if(!youtube){
      const roots=streams.captionRoots(site,player);
      if(roots.length!==observedCaptionRoots.length||roots.some((r,i)=>r!==observedCaptionRoots[i])){
        captionObserver?.disconnect();observedCaptionRoots=roots;
        if(roots.length){
          captionObserver=new MutationObserver(schedule);
          for(const root of roots)captionObserver.observe(root,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class','style','hidden','aria-hidden']});
        }
      }
    }
    if(!id||!current){if(panel)panel.hidden=true;document.documentElement.classList.remove('subtitle-mine-active');translation.update();transcript?.update();return}
    if(!panel)build();
    if(youtube){
      const below=document.querySelector('ytd-watch-flexy #below')||document.querySelector('#below');
      const anchor=document.querySelector('#player');
      if(below){if(panel.parentElement!==below||below.firstElementChild!==panel)below.prepend(panel)}
      else if(anchor?.parentElement&&panel.previousElementSibling!==anchor)anchor.after(panel);
    }else if(site==='tagesschau'&&player?.parentElement&&!document.fullscreenElement){
      panel.classList.remove('sm-stream-overlay');
      if(panel.previousElementSibling!==player)player.after(panel);
    }else{
      panel.classList.add('sm-stream-overlay');
      const home=(document.fullscreenElement&&document.fullscreenElement!==current?document.fullscreenElement:document.body);
      if(home&&panel.parentElement!==home)home.append(panel);
    }
    if(!panel.isConnected)return;
    placeTranscript();
    refresh();layoutTranscript();tryCC();
  }
  function schedule(){if(!queued){queued=true;requestAnimationFrame(mount)}}
  window.addEventListener('resize',schedule);
  window.addEventListener('message',e=>{
    const d=e.data;if(!youtube||e.source!==window||e.origin!==location.origin||d?.dualsub!=='track'||
       typeof d.text!=='string'||d.text.length>8*1024*1024||typeof d.lang!=='string'||d.lang.length>40)return;
    const id=watchId();if(!id||d.videoId!==id)return;
    changeVideo(id);
    const newKey=typeof d.trackKey==='string'&&d.trackKey.length<=600?d.trackKey:'';
    const proof=d.audioProof&&typeof d.audioProof.audioKey==='string'&&d.audioProof.audioKey.length<=300&&typeof d.audioProof.trackKey==='string'&&d.audioProof.trackKey.length<=500?{audioKey:d.audioProof.audioKey,trackKey:d.audioProof.trackKey}:null;
    if(d.text===trackText&&originalLang===d.lang&&sourceTrackKey===newKey&&originalProof?.audioKey===proof?.audioKey&&originalProof?.trackKey===proof?.trackKey)return;
    try{
      const raw=DualSub.parseCaptions(d.text),parsed=SubtitleMine.miningCues(raw,d.lang);if(!parsed.length)return;
      if(smartMerge){originalRaw=null;originalProof=null;mergedKey='';smartMerge.invalidate()}originalRaw=raw;originalProof=proof;originalLang=d.lang;transcriptEpoch++;trackText=d.text;sourceTrackKey=newKey;cues=parsed;setListeningPlan(raw);language=d.lang;active=-1;drag=null;selection=null;requestGeneration++;busy=false;
      if(captionTimer){clearTimeout(captionTimer);captionTimer=null}
      announce('Click a word or drag a phrase');if(panel)refresh();schedule();
    }catch{}
  });
  document.addEventListener('yt-navigate-finish',schedule);
  window.addEventListener('popstate',schedule);
  window.navigation?.addEventListener('currententrychange',schedule);
  if(!youtube){
    // A watch URL can change before the old player/caption DOM is removed.
    // Wait for a different video or a real media lifecycle on the reused one.
    for(const event of ['emptied','loadstart'])document.addEventListener(event,e=>{
      if(e.target===retiredVideo&&watchId()!==retiredRoute)retiredLoad=true;
      else if(e.target===playerVideo&&e.target!==retiredVideo){
        retireTracks(playerVideo);resetStream();cues=[];active=-1;requestGeneration++;busy=false;drag=null;selection=null;draw();
      }
    },true);
    document.addEventListener('loadedmetadata',e=>{
      if(e.target===retiredVideo&&retiredLoad&&watchId()===videoId){
        retiredVideo=null;retiredSrc='';retiredRoute=null;retiredLoad=false;
        ignoredFragment=retiredCaption;
      }
      schedule();
    },true);
    document.addEventListener('play',schedule,true);
  }
  document.addEventListener('fullscreenchange',schedule);
  const observe=()=>{
    new MutationObserver(records=>{
      const id=watchId();
      if(id!==videoId){schedule();return}
      if(!id)return;
      if(youtube&&transcript?.root&&!transcript.root.hidden&&records.some(r=>r.type==='attributes'&&r.target.matches?.('ytd-watch-flexy')||
        r.type==='childList'&&!panel?.contains(r.target)&&!transcript.contains(r.target)&&[...r.addedNodes].some(n=>n instanceof Element&&
          (n.matches('#secondary,#secondary-inner')||n.querySelector('#secondary,#secondary-inner'))))){schedule();return}
      // Do not repeatedly mount on Netflix/Disney browse pages or a
      // Tagesschau article without a player. Media lifecycle events cover
      // videos that become ready without any DOM mutations.
      if(youtube?(!panel?.isConnected||!playerVideo?.isConnected||!transcript?.root.isConnected):
        ((panel&&!panel.isConnected)||(playerVideo&&transcript&&!transcript.root.isConnected)||(playerVideo&&!playerVideo.isConnected)||
        (!playerVideo&&records.some(r=>[...r.addedNodes].some(n=>n instanceof Element&&
          (n.matches('video')||n.querySelector('video'))))))){schedule();return}
      if(site==='disney'&&(document.querySelector('ad-badge-overlay')!==observedBadge||
        records.some(r=>{
          const selector='timed-text-override-region,.hive-subtitle-renderer-wrapper';
          return (r.target instanceof Element&&r.target.closest(selector))||
            [...r.addedNodes,...r.removedNodes].some(n=>n instanceof Element&&(n.matches(selector)||n.querySelector(selector)));
        })))schedule();
    }).observe(document.documentElement,{childList:true,subtree:true,attributes:youtube,attributeFilter:youtube?['theater','is-two-columns']:undefined});
    schedule();
  };
  if(document.documentElement)observe();else document.addEventListener('DOMContentLoaded',observe,{once:true});
})();
