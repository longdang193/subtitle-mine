(() => {
  const T=SubtitleMineTranslation, key='subtitleMineTranslation';
  function create(getState,onResultsChanged=()=>{}){
    let resultVersion=0,notifiedVersion=-1;
    let prefs=T.settings(), ready=false, revision=0, controls=null, row=null, mode=null,target=null,source=null,body=null,origin=null,prepare=null;
    let busy=false,lastLocal=null,blockedPair='',blockedState='', trackBuffer=new Map(), siteRequests=new Map(), nativeCache=null, timer=null, timerKey=null;
    let lastAlignment=null;
    const engine=T.localEngine();
    const onlineCache=new Map();let onlineBusy=false,onlineFailure='',onlineEpoch=0,onlineContext='';
    const onlineKey=(s,lang,text)=>JSON.stringify([s.id,s.sourceKey,lang,prefs.target,text]);
    function onlineResult(s,lang,text){
      const k=onlineKey(s,lang,text),value=onlineCache.get(k);
      if(value!==undefined){onlineCache.delete(k);onlineCache.set(k,value)}
      return value;
    }
    function online(s,lang,retry=false){
      const context=JSON.stringify([s.id,s.sourceKey,lang,prefs.target]);
      if(context!==onlineContext){onlineContext=context;onlineFailure='';onlineEpoch++}
      const text=s.cue.text,saved=onlineResult(s,lang,text);
      if(saved!==undefined){render(saved,'Online AI');return}
      if(retry)onlineFailure='';
      if(onlineFailure){render(onlineFailure,'',true);return}
      if(document.visibilityState!=='visible'){render('Online AI paused in background.');return}
      if(onlineBusy){render('Translating with online AI.');return}
      const texts=T.batch(s.fragment?[s.cue]:s.cues,s.fragment?0:s.active,t=>onlineResult(s,lang,t)!==undefined);
      const targetLang=prefs.target,payload={type:'translate',source:lang,target:targetLang,texts};
      if(!T.validOnline(payload)){render('Caption exceeds the online translation limit.');return}
      onlineBusy=true;const epoch=onlineEpoch, keys=texts.map(t=>onlineKey(s,lang,t));
      render('Translating with online AI.');
      chrome.runtime.sendMessage({watchUrl:location.href,payload}).then(answer=>{
        const current=getState();
        if(epoch!==onlineEpoch||prefs.mode!=='online'||current.id!==s.id||current.sourceKey!==s.sourceKey||!current.valid)return;
        if(answer?.status==='ok'&&Array.isArray(answer.texts)&&answer.texts.length===texts.length&&
          answer.texts.every(t=>typeof t==='string'&&t.trim()&&t.length<=4000)){
          resultVersion++;
          answer.texts.forEach((value,i)=>{
            onlineCache.set(keys[i],value.trim());
            if(onlineCache.size>256)onlineCache.delete(onlineCache.keys().next().value);
          });
        }else{
          const errors={busy:'AI Tools is translating another batch.',not_running:'Start or reload AI Tools.',
            bridge_missing:'Enable or repair the AI Tools Chrome bridge.',rejected:'Update AI Tools to support online translation.',
            invalid:'Update AI Tools to support online translation.',provider_unavailable:'Configure the AI Tools provider.',
            rate_limited:'Provider rate limit reached.',timeout:'Online translation timed out.',response_too_large:'Online translation response was too large.'};
          onlineFailure=errors[answer?.status]||'Online translation failed.';
        }
      }).catch(()=>{const current=getState();if(epoch===onlineEpoch&&current.id===s.id&&current.sourceKey===s.sourceKey&&current.valid)onlineFailure='Online translation unavailable.'}).finally(()=>{onlineBusy=false;update()});
    }
    document.addEventListener('visibilitychange',()=>update());
    const make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e};
    const setText=(el,value)=>{if(el.textContent!==value)el.textContent=value};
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
      if(origin.hidden!==!label)origin.hidden=!label;
      if(prepare.hidden!==!canPrepare)prepare.hidden=!canPrepare;
      setText(prepare,prefs.mode==='online'?'Retry online AI':'Prepare local AI');
      const title=prefs.mode==='online'?'Retry the configured online AI provider':'Download or initialize Chrome local AI';
      if(prepare.title!==title)prepare.title=title;
      if(notifiedVersion!==resultVersion){notifiedVersion=resultVersion;onResultsChanged()}
    }
    function apply(value){
      const next=T.settings(value);
      if(next.mode!==prefs.mode||next.target!==prefs.target||next.source!==prefs.source){
        if(['auto','site'].includes(prefs.mode)&&(next.target!==prefs.target||!['auto','site'].includes(next.mode))){
          const s=getState();
          if(s.site==='youtube'&&s.sourceKey)window.postMessage({dualsub:'subtitle-mine-translation-cancel',videoId:s.id,trackKey:s.sourceKey},location.origin);
        }
        resultVersion++;lastLocal=null;blockedPair='';blockedState='';onlineEpoch++;onlineFailure='';
        clearTimeout(timer);timer=null;timerKey=null;
        if(!['auto','local'].includes(next.mode)||next.target!==prefs.target||next.source!==prefs.source)engine.dispose();
        lastAlignment=null;
        if(!['auto','site'].includes(next.mode))nativeCache=null;
      }
      prefs=next;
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
        blockedPair='';blockedState='';lastLocal=null;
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
      if(s.fragment||!s.video){clearNativeCache();return ''}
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
      if(row.hidden!==hidden)row.hidden=hidden;
      if(hidden){lastAlignment=null;if(nativeCache&&!nativeCacheValid(s))clearNativeCache();render('');return}
      const lang=T.code(s.language)||prefs.source;
      if(lang&&lang===prefs.target){render('Translation language matches the original.');return}
      if(prefs.mode==='auto'||prefs.mode==='site'){
        const translated=nativeTranslation(s);
        if(translated){render(translated,'Site captions');return}
        if(s.site==='youtube'&&!s.fragment&&s.sourceKey&&typeof siteRequests.get(trackKey(s))==='number'){
          render('Loading site translation…');return;
        }
        if(prefs.mode==='site'){render('No matching site translation.');return}
      }
      if(!lang){render('Choose the source fallback language for AI.');return}
      if(prefs.mode==='online'){online(s,lang,allowDownload);return}
      const text=s.cue.text,pair=lang+'>'+prefs.target;
      const request=JSON.stringify([lang,prefs.target,text]);
      const cached=engine.cached(lang,prefs.target,text);
      if(cached!==null){render(cached,'Local AI');return}
      if(blockedPair===pair&&!allowDownload){
        render(blockedState==='prepare'?'Local language model needs preparation.':'Local AI unavailable for this language pair.','',blockedState==='prepare');return;
      }
      if(lastLocal?.request===request&&!allowDownload){
        render(lastLocal.state==='same'?'Translation language matches the original.':'Local AI could not translate this caption.');return;
      }
      if(busy){render('Translating…');return}
      busy=true;render(allowDownload?'Preparing local AI…':'Translating…');
      const startedMode=prefs.mode;
      engine.run(lang,prefs.target,text,{allowDownload,progress:value=>{
        if(prefs.mode!=='off'&&startedMode===prefs.mode&&getState().cue?.text===text)
          render('Preparing local AI '+Math.round(value*100)+'%…');
      }}).then(result=>{
        lastLocal=result.state==='cancelled'?null:{request,state:result.state};
        if(result.state==='prepare'||result.state==='unavailable'){
          blockedPair=pair;blockedState=result.state;
        }else if(result.state==='ok'){resultVersion++;blockedPair='';blockedState=''}
      }).finally(()=>{
        busy=false;update();
      });
    }
    // Sidebar reads only already available results, without touching LRU order
    // or triggering a site/AI request. Search must not consume provider quota.
    const peek={
      version:()=>resultVersion,enabled:()=>ready&&prefs.mode!=='off',
      reader(){
        if(!ready||prefs.mode==='off')return ()=>'';
        const s=getState();
        if(!s.valid)return ()=>'';
        const lang=T.code(s.language)||prefs.source;
        if(lang&&lang===prefs.target)return ()=>'';
        let rows=null;
        if(['auto','site'].includes(prefs.mode)&&!s.fragment){
          rows=s.site==='youtube'?trackBuffer.get(trackKey(s)):null;
          if(s.site!=='youtube'&&nativeCacheValid(s))rows=nativeCache.rows;
        }
        return cue=>{
          if(cue.nativeOnly)return '';
          const translated=!cue.fragment?T.aligned(rows,cue):'';
          if(translated)return translated;
          if(!lang||prefs.mode==='site')return '';
          if(prefs.mode==='online')return onlineCache.get(onlineKey(s,lang,cue.text))||'';
          return engine.peek(lang,prefs.target,cue.text)||'';
        };
      }
    };
    return {build,update,peek};
  }
  globalThis.SubtitleMineTranslationUI={create};
})();
