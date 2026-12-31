(() => {
  const T=SubtitleMineTranslation, key='subtitleMineTranslation';
  function create(getState){
    let prefs=T.settings(), ready=false, revision=0, controls=null, row=null, mode=null,target=null,source=null,body=null,origin=null,prepare=null;
    let busy=false,lastLocal=null,blockedPair='',blockedState='', trackBuffer=new Map(), siteRequests=new Map(), nativeCache=null, timer=null, timerKey=null;
    const engine=T.localEngine();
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
      origin.hidden=!label;prepare.hidden=!canPrepare;
    }
    function apply(value){
      const next=T.settings(value);
      if(next.mode!==prefs.mode||next.target!==prefs.target||next.source!==prefs.source){
        lastLocal=null;blockedPair='';blockedState='';
        if(next.mode==='off'||next.target!==prefs.target||next.source!==prefs.source)engine.dispose();
      }
      prefs=next;
      if(controls){
        mode.box.value=prefs.mode;target.box.value=prefs.target;source.box.value=prefs.source;
        for(const c of [mode,target,source])c.box.disabled=!ready;
        target.wrap.hidden=prefs.mode==='off';source.wrap.hidden=!['auto','local'].includes(prefs.mode);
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
      mode=select('Translation',[['off','Off'],['auto','Site first + local AI'],['site','Site captions only'],['local','Local AI']]);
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
        if(!e.isTrusted||busy)return;
        blockedPair='';blockedState='';lastLocal=null;
        update(true);
      });
      row.append(body,origin,prepare);
      apply(prefs);
      return {controls,row};
    }
    function trackKey(s){return JSON.stringify([s.id,s.sourceKey,prefs.target])}
    function nativeTranslation(s){
      if(s.fragment||!s.video)return '';
      if(s.site==='youtube'){
        const requestKey=trackKey(s),found=trackBuffer.get(requestKey);
        if(found)return T.aligned(found,s.cue);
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
      const track=[...(s.video.textTracks||[])].find(t=>
        ['captions','subtitles'].includes(t.kind)&&T.code(t.language)===prefs.target&&t.cues?.length);
      if(!track)return '';
      const size=track.cues.length,first=track.cues[0],last=track.cues[size-1];
      if(!nativeCache||nativeCache.track!==track||nativeCache.size!==size||nativeCache.first!==first||nativeCache.last!==last)
        nativeCache={track,size,first,last,rows:SubtitleMineStreams.trackRows(track)};
      return T.aligned(nativeCache.rows,s.cue);
    }
    window.addEventListener('message',e=>{
      const d=e.data,s=getState();
      if(prefs.mode==='off'||prefs.mode==='local'||e.source!==window||e.origin!==location.origin||s.site!=='youtube'||d?.videoId!==s.id||
        !T.code(d?.target)||typeof d.trackKey!=='string'||d.trackKey.length>600)return;
      const k=JSON.stringify([d.videoId,d.trackKey,T.code(d.target)]);
      if(siteRequests.size>=8&&!siteRequests.has(k))siteRequests.delete(siteRequests.keys().next().value);
      if(d.dualsub==='translation-unavailable'){
        siteRequests.set(k,'unavailable');update();return;
      }
      if(d.dualsub!=='translated-track'||typeof d.text!=='string'||d.text.length>8*1024*1024)return;
      try{
        const rows=DualSub.parseCaptions(d.text);
        if(rows.length&&rows.length<=20000){
          trackBuffer.set(k,rows);
          if(trackBuffer.size>2)trackBuffer.delete(trackBuffer.keys().next().value);
          siteRequests.set(k,'ready');
        }else siteRequests.set(k,'unavailable');
      }catch{siteRequests.set(k,'unavailable')}
      update();
    });
    function update(allowDownload=false){
      if(!row)return;
      const s=getState();
      row.hidden=!ready||prefs.mode==='off'||!s.valid||!s.cue;
      if(row.hidden||!s.valid||!s.cue){render('');return}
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
      if(!lang){render('Choose the source fallback language for local AI.');return}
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
        }else if(result.state==='ok'){blockedPair='';blockedState=''}
      }).finally(()=>{
        busy=false;update();
      });
    }
    return {build,update};
  }
  globalThis.SubtitleMineTranslationUI={create};
})();
