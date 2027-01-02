(() => {
  const T=SubtitleMineTranslation, key='subtitleMineTranslation';
  function create(getState,onResultsChanged=()=>{}){
    let resultVersion=0,notifiedVersion=-1;
    let prefs=T.settings(), ready=false, revision=0, controls=null, row=null, mode=null,target=null,source=null,body=null,origin=null,prepare=null;
    let busy=false,lastLocal=null,blockedPair='',blockedState='', trackBuffer=new Map(), siteRequests=new Map(), nativeCache=null, timer=null, timerKey=null;
    let lastAlignment=null,historyState=null,historySnapshot=null,pastFailures=new WeakSet();
    const engine=T.localEngine(), refills=T.refillWindow();
    let retryHold=null;
    const onlineCache=T.resultCache();let onlineBusy=false,onlineFailure='',onlineEpoch=0,onlineContext='',maxTexts=null;
    const onlineKey=(s,lang,text)=>JSON.stringify([s.id,s.sourceKey,lang,prefs.target,text]);
    function onlineResult(s,lang,text){
      return onlineCache.get(onlineKey(s,lang,text));
    }
    function online(s,lang,retry=false){
      const context=JSON.stringify([s.id,s.sourceKey,lang,prefs.target]);
      if(context!==onlineContext){onlineContext=context;onlineFailure='';onlineEpoch++}
      const text=s.cue.text,saved=onlineResult(s,lang,text),cueKey=JSON.stringify([context,s.active,s.seekGeneration,text]);
      const earlier=(s.historyRows||[]).map(item=>item.cue).filter(cue=>T.onlineEligible(cue)&&onlineResult(s,lang,cue.text)===undefined);
      const show=(message,canRetry=false)=>saved===undefined?render(message,'',canRetry):render(saved,'Online AI',canRetry);
      const retrySingle=retry&&T.retrySingleCaption(onlineFailure);
      if(retry){
        if(['bridge_missing','not_running','rejected','unavailable'].includes(onlineFailure))maxTexts=null;
        onlineFailure='';refills.reset();
      }
      if(onlineFailure){show(T.onlineErrorMessage(onlineFailure),true);return}
      if(document.visibilityState!=='visible'){show('Online AI paused in background.');return}
      if(onlineBusy){show('Translating with online AI.');return}
      if(s.video?.seeking){show('Translating with online AI.');return}
      if(maxTexts===null){
        // Local capability probe sends no caption text and makes no provider
        // request. An older or unavailable host keeps the original eight cap.
        onlineBusy=true;const epoch=onlineEpoch;
        show('Connecting to AI Tools…');
        chrome.runtime.sendMessage({watchUrl:location.href,payload:{type:'translation_capabilities'}})
          .then(answer=>{if(epoch===onlineEpoch)maxTexts=T.negotiatedMaxTexts(answer)},()=>{if(epoch===onlineEpoch)maxTexts=T.legacyMaxTexts})
          .finally(()=>{onlineBusy=false;update()});
        return;
      }
      if(retryHold!==cueKey)retryHold=null;
      if(retryHold===cueKey&&saved!==undefined){show('');return}
      const has=t=>onlineResult(s,lang,t)!==undefined;
      const pending=refills.pending(s,context,cue=>has(cue.text),T.onlineEligible);
      const candidates=[...pending,...earlier];
      // An explicit retry after a malformed batch still requests just one
      // caption. Hold speculative work until playback or a seek changes it.
      const single=saved===undefined&&T.onlineEligible(s.cue)?s.cue:candidates[0];
      const texts=retrySingle?(single?[single.text]:[]):T.batch(candidates,has,maxTexts);
      if(retrySingle&&texts.length)retryHold=cueKey;
      if(!texts.length){show(saved===undefined?'Caption exceeds the online translation limit.':'');return}
      const targetLang=prefs.target,payload={type:'translate',source:lang,target:targetLang,texts};
      if(!T.validOnline(payload,maxTexts)){show('Caption exceeds the online translation limit.');return}
      onlineBusy=true;const epoch=onlineEpoch, keys=texts.map(t=>onlineKey(s,lang,t));
      show('Translating with online AI.');
      chrome.runtime.sendMessage({watchUrl:location.href,payload}).then(answer=>{
        const current=getState();
        if(epoch!==onlineEpoch||prefs.mode!=='online'||current.id!==s.id||current.sourceKey!==s.sourceKey||!current.valid)return;
        if(answer?.status==='ok'&&Array.isArray(answer.texts)&&answer.texts.length===texts.length&&
          answer.texts.every(t=>typeof t==='string'&&t.trim()&&t.length<=4000)){
          resultVersion++;
          answer.texts.forEach((value,i)=>{
            onlineCache.set(keys[i],value.trim());
          });
        }else{
          onlineFailure=answer?.status==='ok'?'invalid_response':(typeof answer?.status==='string'&&answer.status?answer.status:'unavailable');
        }
      }).catch(()=>{const current=getState();if(epoch===onlineEpoch&&current.id===s.id&&current.sourceKey===s.sourceKey&&current.valid)onlineFailure='unavailable'}).finally(()=>{onlineBusy=false;update()});
    }
    document.addEventListener('visibilitychange',()=>update());
    const make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e};
    const setText=(el,value)=>{if(el.textContent!==value)el.textContent=value};
    function historyResults(s){
      if(!s?.historyRows?.length||!ready||prefs.mode==='off'||!s.valid)return [];
      const lang=T.code(s.language)||prefs.source;
      if(historySnapshot?.items===s.historyRows&&historySnapshot.version===resultVersion&&historySnapshot.prefs===prefs&&historySnapshot.lang===lang)
        return historySnapshot.results;
      let rows=null;
      if(['auto','site'].includes(prefs.mode)&&!s.fragment&&!s.smartMerged){
        rows=s.site==='youtube'?trackBuffer.get(trackKey(s)):null;
        if(s.site!=='youtube'&&nativeCacheValid(s))rows=nativeCache.rows;
      }
      const results=s.historyRows.map(item=>{
        if(lang&&lang===prefs.target)return {item,text:'',label:'',same:true};
        const siteResult=T.aligned(rows,item.cue);
        if(siteResult)return {item,text:siteResult,label:'Site captions'};
        const text=!lang||prefs.mode==='site'?'':prefs.mode==='online'?
          onlineCache.peek(onlineKey(s,lang,item.cue.text))||'':engine.peek(lang,prefs.target,item.cue.text)||'';
        return {item,text,label:text?(prefs.mode==='online'?'Online AI':'Local AI'):''};
      });
      historySnapshot={items:s.historyRows,version:resultVersion,prefs,lang,results};
      return results;
    }
    function renderHistory(){
      const s=historyState;
      if(!s?.historyRows?.length){historySnapshot=null;return}
      const hidden=!ready||prefs.mode==='off'||!s.valid||!s.cue||!!s.cue.nativeOnly;
      if(hidden){for(const item of s.historyRows)if(!item.row.hidden)item.row.hidden=true;return}
      const lang=T.code(s.language)||prefs.source;
      for(const {item,text,label,same} of historyResults(s)){
        const pair=lang+'>'+prefs.target;
        const pending=same?'Translation language matches the original.':
          prefs.mode==='site'?(s.site==='youtube'&&typeof siteRequests.get(trackKey(s))==='number'?'Loading site translation.':'No matching site translation.'):
          !lang?'Choose the source fallback language for AI.':
          prefs.mode==='online'?(item.cue.text.length>2000?'Caption exceeds the online translation limit.':
            onlineFailure?T.onlineErrorMessage(onlineFailure):document.visibilityState!=='visible'?'Online AI paused in background.':'Waiting for translation.'):
          blockedPair===pair?(blockedState==='prepare'?'Local language model needs preparation.':'Local AI unavailable for this language pair.'):
          pastFailures.has(item.cue)?'Local AI could not translate this caption.':'Waiting for translation.';
        setText(item.body,text||pending);setText(item.origin,label);
        item.body.classList.toggle('sm-pending',!text);
        const hideOrigin=!T.showOriginBadge(prefs.mode,label);
        if(item.origin.hidden!==hideOrigin)item.origin.hidden=hideOrigin;
        if(item.row.hidden)item.row.hidden=false;
      }
    }
    function select(label,values){
      const wrap=make('label','sm-translation-option'),box=make('select');
      wrap.append(make('span','',label),box);
      for(const [value,name] of values){const o=make('option','',name);o.value=value;box.append(o)}
      box.setAttribute('aria-label',label);box.disabled=true;
      return {wrap,box};
    }
    function render(text,label='',canPrepare=false){
      if(!row)return;
      setText(body,text);setText(origin,label);
      const hideOrigin=!T.showOriginBadge(prefs.mode,label);
      if(origin.hidden!==hideOrigin)origin.hidden=hideOrigin;
      if(prepare.hidden!==!canPrepare)prepare.hidden=!canPrepare;
      setText(prepare,prefs.mode==='online'?'Retry online AI':'Prepare local AI');
      const title=prefs.mode==='online'?'Retry the configured online AI provider':'Download or initialize Chrome local AI';
      if(prepare.title!==title)prepare.title=title;
      renderHistory();
      if(notifiedVersion!==resultVersion){notifiedVersion=resultVersion;onResultsChanged()}
    }
    function apply(value){
      const next=T.settings(value);
      if(next.mode!==prefs.mode||next.target!==prefs.target||next.source!==prefs.source){
        if(['auto','site'].includes(prefs.mode)&&(next.target!==prefs.target||!['auto','site'].includes(next.mode))){
          const s=getState();
          if(s.site==='youtube'&&s.sourceKey)window.postMessage({dualsub:'subtitle-mine-translation-cancel',videoId:s.id,trackKey:s.sourceKey},location.origin);
        }
        resultVersion++;lastLocal=null;blockedPair='';blockedState='';onlineEpoch++;onlineFailure='';maxTexts=null;pastFailures=new WeakSet();refills.reset();retryHold=null;
        clearTimeout(timer);timer=null;timerKey=null;
        if(!['auto','local'].includes(next.mode)||next.target!==prefs.target||next.source!==prefs.source)engine.dispose();
        lastAlignment=null;
        if(!['auto','site'].includes(next.mode))nativeCache=null;
        prefs=next;
      }
      if(controls){
        mode.box.value=prefs.mode;target.box.value=prefs.target;source.box.value=prefs.source;
        for(const c of [mode,target,source])c.box.disabled=!ready;
        target.wrap.hidden=prefs.mode==='off';source.wrap.hidden=!['auto','local','online'].includes(prefs.mode);
        update();
      }
    }
    chrome.storage.onChanged.addListener((changes,area)=>{
      if(area!=='local'||!Object.hasOwn(changes,key))return;
      revision++;apply(changes[key].newValue);
    });
    const initial=revision;
    chrome.storage.local.get({[key]:prefs}).then(v=>{
      ready=true;apply(initial===revision?v[key]:prefs);
    }).catch(()=>{});
    async function changed(event){
      if(!event.isTrusted||!ready){apply(prefs);return}
      const next=T.settings({mode:mode.box.value,target:target.box.value,source:source.box.value});
      try{await chrome.storage.local.set({[key]:next})}catch{apply(prefs)}
    }
    function build(){
      controls=make('div','sm-translation-controls');
      mode=select('Translation',[['off','Off'],['auto','Site first + local AI'],['site','Site captions only'],['local','Local AI'],['online','Online AI (sends text)']]);
      mode.box.title='Online AI sends caption text to your configured AI Tools provider and may incur API charges.';
      target=select('Translate to',T.languageOptions);
      source=select('Source fallback',[['','Choose if unknown'],...T.languageOptions]);
      for(const c of [mode,target,source]){
        c.box.addEventListener('change',changed);controls.append(c.wrap);
      }
      row=make('div','sm-translation-line');
      row.setAttribute('aria-label','Subtitle translation');
      body=make('span','sm-translation-text');origin=make('span','sm-translation-origin');prepare=make('button','','Prepare local AI');
      prepare.type='button';prepare.title='Download or initialize Chrome’s local language model';
      prepare.addEventListener('click',e=>{
        if(!e.isTrusted||busy||onlineBusy)return;
        if(prefs.mode==='online'){update(true);return}
        blockedPair='';blockedState='';lastLocal=null;pastFailures=new WeakSet();
        update(true);
      });
      row.append(body,origin,prepare);
      apply(prefs);
      return {controls,row};
    }
    function trackKey(s){return JSON.stringify([s.id,s.sourceKey,prefs.target])}
    function currentAlignment(rows,cue){
      if(lastAlignment?.rows===rows&&lastAlignment.cue===cue)return lastAlignment.value;
      const value=T.aligned(rows,cue);lastAlignment={rows,cue,value};return value;
    }
    function nativeCacheValid(s){
      if(!nativeCache||!s.video||!s.valid)return false;
      const {track,size,first,last}=nativeCache,list=track.cues;
      if(!list||list.length!==size||list[0]!==first||list[size-1]!==last||T.code(track.language)!==prefs.target)return false;
      for(const candidate of s.video.textTracks||[])if(candidate===track)return s.validTrack(track);
      return false;
    }
    function clearNativeCache(){
      if(nativeCache){nativeCache=null;lastAlignment=null;resultVersion++}
    }
    function nativeTranslation(s){
      if(s.fragment||!s.video||s.smartMerged){clearNativeCache();return ''}
      if(s.site==='youtube'){
        const requestKey=trackKey(s),found=trackBuffer.get(requestKey);
        if(found){siteRequests.delete(requestKey);return currentAlignment(found,s.cue)}
        if(s.sourceKey&&!siteRequests.has(requestKey)){
          if(siteRequests.size>=8)siteRequests.delete(siteRequests.keys().next().value);
          siteRequests.set(requestKey,performance.now()+3500);
          window.postMessage({dualsub:'subtitle-mine-translation-request',videoId:s.id,trackKey:s.sourceKey,target:prefs.target},location.origin);
        }
        const deadline=siteRequests.get(requestKey);
        if(typeof deadline==='number'){
          if(deadline<=performance.now())siteRequests.set(requestKey,'unavailable');
          else if(timerKey!==requestKey){
            clearTimeout(timer);timerKey=requestKey;
            timer=setTimeout(()=>{timerKey=null;update()},Math.max(1,deadline-performance.now()));
          }
        }
        return '';
      }
      let track=null;
      for(const candidate of s.video.textTracks||[]){
        if((candidate.kind==='captions'||candidate.kind==='subtitles')&&T.code(candidate.language)===prefs.target&&candidate.cues?.length&&s.validTrack(candidate)){track=candidate;break}
      }
      if(!track){clearNativeCache();return ''}
      const size=track.cues.length,first=track.cues[0],last=track.cues[size-1];
      if(!nativeCache||nativeCache.track!==track||nativeCache.size!==size||nativeCache.first!==first||nativeCache.last!==last){
        nativeCache={track,size,first,last,rows:SubtitleMineStreams.trackRows(track)};resultVersion++;
      }
      return currentAlignment(nativeCache.rows,s.cue);
    }
    window.addEventListener('message',e=>{
      const d=e.data;
      if(e.source!==window||e.origin!==location.origin||!['translation-unavailable','translation-deferred','translated-track'].includes(d?.dualsub))return;
      const s=getState();
      if(s.site!=='youtube'||d?.videoId!==s.id||
        !T.code(d?.target)||typeof d.trackKey!=='string'||d.trackKey.length>600||d.trackKey!==s.sourceKey)return;
      const k=JSON.stringify([d.videoId,d.trackKey,T.code(d.target)]);
      // A requested result may finish after switching mode. Retain the
      // bounded result, but never start a request just because a mode is off.
      if(!['auto','site'].includes(prefs.mode)&&!siteRequests.has(k))return;
      if(d.dualsub==='translation-deferred'){
        siteRequests.delete(k);update();return;
      }
      if(siteRequests.size>=8&&!siteRequests.has(k))siteRequests.delete(siteRequests.keys().next().value);
      if(d.dualsub==='translation-unavailable'){
        if(!trackBuffer.has(k))siteRequests.set(k,'unavailable');update();return;
      }
      if(d.dualsub!=='translated-track'||typeof d.text!=='string'||d.text.length>8*1024*1024)return;
      try{
        const rows=DualSub.parseCaptions(d.text);
        if(rows.length&&rows.length<=20000){
          resultVersion++;trackBuffer.set(k,rows);
          if(trackBuffer.size>2){const evicted=trackBuffer.keys().next().value;trackBuffer.delete(evicted);siteRequests.delete(evicted)}
          // Successful state belongs to the bounded track cache, never to the
          // pending/failure table: eviction must allow a new request.
          siteRequests.delete(k);
        }else siteRequests.set(k,'unavailable');
      }catch{siteRequests.set(k,'unavailable')}
      update();
    });
    function update(allowDownload=false,state=null){
      if(!row)return;
      const s=state||getState(),hidden=!ready||prefs.mode==='off'||!s.valid||!s.cue||!!s.cue.nativeOnly;
      // A native translated track can finish while Smart Merge is displaying
      // a different caption source. Make that pending original eligible for
      // refetch/reuse when the user returns to Original (the page keeps its
      // bounded successful track). Do not mislabel it as a merged translation.
      if(s.smartMerged&&historyState&&!historyState.smartMerged&&historyState.site==='youtube'){
        const previous=trackKey(historyState);if(typeof siteRequests.get(previous)==='number')siteRequests.delete(previous);
        clearTimeout(timer);timer=null;timerKey=null;
      }
      historyState=s;
      if(row.hidden!==hidden)row.hidden=hidden;
      if(hidden){lastAlignment=null;if(nativeCache&&!nativeCacheValid(s))clearNativeCache();render('');return}
      const lang=T.code(s.language)||prefs.source;
      if(lang&&lang===prefs.target){render('Translation language matches the original.');return}
      let currentText=null,currentLabel='';
      if(prefs.mode==='auto'||prefs.mode==='site'){
        const translated=nativeTranslation(s);
        if(translated){currentText=translated;currentLabel='Site captions'}
        else if(s.site==='youtube'&&!s.fragment&&s.sourceKey&&typeof siteRequests.get(trackKey(s))==='number'){
          render('Loading site translation…');return;
        }
        if(prefs.mode==='site'){render(translated||'No matching site translation.',currentLabel);return}
      }
      if(!lang){render(currentText||'Choose the source fallback language for AI.',currentLabel);return}
      if(prefs.mode==='online'){online(s,lang,allowDownload);return}
      const pair=lang+'>'+prefs.target;
      let text=s.cue.text,past=null;
      if(currentText===null){currentText=engine.cached(lang,prefs.target,text);if(currentText!==null)currentLabel='Local AI'}
      const show=(message,canPrepare=false)=>currentText===null?render(message,'',canPrepare):render(currentText,currentLabel,canPrepare);
      if(s.video?.seeking||document.visibilityState!=='visible'){show('Translating…');return}
      if(currentText!==null){
        const siteRows=['auto','site'].includes(prefs.mode)&&!s.fragment&&!s.smartMerged?
          (s.site==='youtube'?trackBuffer.get(trackKey(s)):nativeCacheValid(s)?nativeCache.rows:null):null;
        const has=cue=>!!T.aligned(siteRows,cue)||engine.peek(lang,prefs.target,cue.text)!==null;
        const eligible=cue=>!cue.nativeOnly&&!!cue.text?.trim()&&cue.text.length<=4000&&!pastFailures.has(cue);
        past=refills.pending(s,JSON.stringify([s.id,s.sourceKey,pair,prefs.mode]),has,eligible)[0]||
          historyResults(s).find(({item,text,same})=>!text&&!same&&eligible(item.cue))?.item.cue;
        if(!past){show('');return}
        text=past.text;
      }else if(pastFailures.has(s.cue)&&!allowDownload){show('Local AI could not translate this caption.');return}
      const request=JSON.stringify([lang,prefs.target,text]);
      if(blockedPair===pair&&!allowDownload){
        show(blockedState==='prepare'?'Local language model needs preparation.':'Local AI unavailable for this language pair.',blockedState==='prepare');return;
      }
      if(!past&&lastLocal?.request===request&&!allowDownload){
        show(lastLocal.state==='same'?'Translation language matches the original.':'Local AI could not translate this caption.');return;
      }
      if(busy){show('Translating…');return}
      busy=true;show(allowDownload?'Preparing local AI…':'Translating…');
      const startedPrefs=prefs;
      const stillCurrent=()=>{const current=getState();return prefs===startedPrefs&&current.id===s.id&&current.sourceKey===s.sourceKey};
      engine.run(lang,prefs.target,text,{allowDownload,progress:value=>{
        if(!past&&stillCurrent()&&getState().cue?.text===text)
          render('Preparing local AI '+Math.round(value*100)+'%…');
      }}).then(result=>{
        if(result.state==='ok')resultVersion++;
        if(!stillCurrent())return;
        if(!past)lastLocal=result.state==='cancelled'?null:{request,state:result.state};
        if(!['ok','cancelled','prepare','unavailable'].includes(result.state))pastFailures.add(past||s.cue);
        if(result.state==='prepare'||result.state==='unavailable'){
          blockedPair=pair;blockedState=result.state;
        }else if(result.state==='ok'){blockedPair='';blockedState=''}
      }).finally(()=>{
        busy=false;update();
      });
    }
    // Sidebar reads only already available results, without touching LRU order
    // or triggering a site/AI request. Search must not consume provider quota.
    const peek={
      version:()=>resultVersion,enabled:()=>ready&&prefs.mode!=='off',
      reader({scan=false}={}){
        if(!ready||prefs.mode==='off')return ()=>'';
        const s=getState();
        if(!s.valid)return ()=>'';
        const lang=T.code(s.language)||prefs.source;
        if(lang&&lang===prefs.target)return ()=>'';
        let rows=null;
        if(['auto','site'].includes(prefs.mode)&&!s.fragment&&!s.smartMerged){
          rows=s.site==='youtube'?trackBuffer.get(trackKey(s)):null;
          if(s.site!=='youtube'&&nativeCacheValid(s))rows=nativeCache.rows;
        }
        const scanSize=scan?s.cues.length:0;
        return cue=>{
          if(cue.nativeOnly)return '';
          const translated=!cue.fragment?T.aligned(rows,cue,scanSize):'';
          if(translated)return translated;
          if(!lang||prefs.mode==='site')return '';
          if(prefs.mode==='online')return onlineCache.peek(onlineKey(s,lang,cue.text))||'';
          return engine.peek(lang,prefs.target,cue.text)||'';
        };
      }
    };
    return {build,update,peek};
  }
  globalThis.SubtitleMineTranslationUI={create};
})();
