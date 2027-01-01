// A single YouTube-only, explicitly enabled session. Original captions stay
// active until a complete, validated merge is available. Durable local results are bounded and optional.
(() => {
  const M=SubtitleMineSmartMerge,C=SubtitleMineSmartMergeCache,nonce=()=>crypto.randomUUID();
  const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};
  const allowed=(answer)=>answer?.status==='ok';
  const statuses={bridge_missing:'Enable or repair the AI Tools Chrome bridge.',stale_config:'AI Tools settings changed. Retry Smart Merge.',unavailable:'This player did not expose usable subtitle tracks.',invalid_response:'AI returned an unusable response. Original captions retained.',busy:'AI Tools is busy. Retry Smart Merge.',not_running:'Start or reload AI Tools.',invalid_context:'Video or AI session changed. Retry Smart Merge.',provider_auth:'AI provider authorization failed. Check the configured API key or account.',provider_model:'AI provider could not find the configured model or endpoint.',provider_rejected:'AI provider rejected the request. Check model settings.',rate_limited:'AI provider rate limit reached. Retry later.',timeout:'AI request timed out. Retry Smart Merge.',response_too_large:'AI response was too large. Original captions retained.',provider_unavailable:'Check the configured AI Tools provider and connection.'};
  function create({getState,install,restore,seek}){
    let mode,box,row,primary,support,title,glossary,reviewAll,contextInfo,note,change,reviewButton,retry,review,reviewText,reviewChoices,reviewEdit,reviewStatus,reviewSelect;
    let session=null,nativeToken=null,generation=0,consent=null,firstAudioKey=null,catalog=null,active=null,choice='';
    let pending=new Map(),runTimer=null,uploads=new Map(),cache=new Map(),lastChoice=null,nativeBusy=null,cacheGeneration=0;
    const message=(type,extra={})=>chrome.runtime.sendMessage({watchUrl:location.href,smartMergeSession:nativeToken,payload:{type,...extra}});
    // Cache operations are local extension storage only, never native/AI calls.
    const cacheMessage=(type,extra={})=>chrome.runtime.sendMessage({watchUrl:location.href,smartMergeSession:nativeToken||nonce(),payload:{type,...extra}}).catch(()=>({status:'cache_unavailable'}));
    function forgetCache(){cacheGeneration++;cache.clear();if(active){active.cacheToken=null;active.storageStatus='cache cleared'}}
    chrome.storage.onChanged.addListener((changes,area)=>{const change=changes[C.storageKey];if(area==='local'&&change&&(change.oldValue?.clearToken??'0')!==(change.newValue?.clearToken??'0'))forgetCache()});
    function remember(saved,allow=true){
      const limit=2*1024*1024;saved.characters=saved.rows.reduce((n,r)=>n+(r.primary?.text.length||0)+r.support.length+r.text.length+(r.review?.proposal.length||0),0);saved.notCached=saved.characters>limit;
      if(!allow||saved.notCached)return;cache.delete(saved.key);let total=[...cache.values()].reduce((n,x)=>n+x.characters,0);
      while(cache.size>=4||total+saved.characters>limit){const oldest=cache.keys().next().value;total-=cache.get(oldest).characters;cache.delete(oldest)}cache.set(saved.key,saved);
    }
    function persist(saved){
      if(!saved.cacheToken||saved.limited)return;
      const result=C.encode(saved);if(!result){saved.storageStatus=saved.notCached?'cache not saved':'session cache only';if(active===saved)showActive(saved,false);return}
      const token=saved.cacheToken;
      cacheMessage('smart_merge_cache_put',{key:saved.key,fingerprint:saved.fingerprint,result,clearToken:token}).then(answer=>{
        if(saved.cacheToken!==token)return;saved.storageStatus=allowed(answer)?'saved locally':saved.notCached?'cache not saved':'session cache only';if(active===saved)showActive(saved,saved.cachedReuse);
      });
    }
    function endNative(){if(nativeToken){const token=nativeToken;nativeToken=null;chrome.runtime.sendMessage({watchUrl:location.href,smartMergeSession:token,payload:{type:'smart_merge_end'}}).catch(()=>{})}}
    function cancelPage(){if(session&&consent)window.postMessage({dualsub:'smart-merge-cancel',session,videoId:consent.id,requestId:nonce()},location.origin);session=null;
      for(const {reject,timer} of pending.values()){clearTimeout(timer);reject(Error('cancelled'))}pending.clear();}
    function stopRun(){generation++;clearTimeout(runTimer);runTimer=null;endNative();cancelPage()}
    function valid(epoch){const s=getState();return generation===epoch&&mode?.value==='merge'&&consent&&s.valid&&s.id===consent.id&&s.video===consent.video&&s.sourceKey===consent.sourceKey}
    function status(text,error=false){if(note.textContent!==text)note.textContent=text;note.classList.toggle('sm-error',error)}
    function clearReview(){review.hidden=true;reviewChoices.replaceChildren();reviewEdit.value='';reviewStatus.textContent='';choice=''}
    function invalidate(text='Original captions. Select Smart Merge to start again.',preserve=false){
      if(!mode||!consent){if(!preserve)lastChoice=null;return}if(preserve&&catalog)lastChoice={id:consent.id,sourceKey:consent.sourceKey,audioKey:catalog.audioKey,primary:primary.value,support:support.value,title:title.value,glossary:glossary.value,all:reviewAll.checked,uploads:new Map(uploads)};else lastChoice=null;stopRun();consent=null;firstAudioKey=null;catalog=null;active=null;uploads.clear();mode.value='original';box.hidden=true;row.hidden=preserve;change.hidden=reviewButton.hidden=retry.hidden=true;clearReview();restore();status(text);}
    function pageRequest(type,extra={},timeout=15000){
      const requestId=nonce(),videoId=consent.id,currentSession=session;
      return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(requestId);reject(Error('unavailable'))},timeout);pending.set(requestId,{resolve,reject,timer,type,session:currentSession,videoId});window.postMessage({dualsub:type,requestId,videoId,session:currentSession,...extra},location.origin)});
    }
    window.addEventListener('message',e=>{
      const d=e.data;if(e.source!==window||e.origin!==location.origin||!d||d.session!==session||d.videoId!==consent?.id)return;
      if(d.dualsub==='smart-merge-invalidated'){invalidate('Audio or player changed. Select Smart Merge again.');return}
      const p=pending.get(d.requestId);if(!p||p.session!==d.session||p.videoId!==d.videoId||d.dualsub!==p.type+'-result')return;
      pending.delete(d.requestId);clearTimeout(p.timer);p.resolve(d);
    });
    function select(label,values=[]){const wrap=el('label','sm-translation-option'),select=el('select');select.setAttribute('aria-label',label);wrap.append(el('span','',label),select);for(const [v,t] of values){const o=el('option','',t);o.value=v;select.append(o)}return {wrap,select}}
    const option=(select,value,label)=>{const o=el('option','',label);o.value=value;select.append(o)};
    function availableTracks(c){
      const list=[];if(Array.isArray(c?.tracks)&&c.tracks.length<=100)for(const t of c.tracks){if(t&&typeof t.key==='string'&&t.key.length<=500&&typeof t.label==='string'&&t.label.length<=150&&t.lang===c.language&&!list.some(x=>x.key===t.key))list.push({key:t.key,label:t.label,auto:!!t.auto,lang:t.lang})}return list;
    }
    function populate(c,initial=false){
      const beforeA=primary.value,beforeB=support.value,tracks=c.tracks;
      primary.replaceChildren();support.replaceChildren();option(primary,'','Choose primary');option(support,'','Choose supporting');
      for(const t of tracks){option(primary,t.key,t.label);option(support,t.key,t.label)}
      for(const [key,file] of uploads){option(primary,key,file.name);option(support,key,file.name)}
      option(support,'single','Single track — review all (AI)');
      const first=tracks.find(t=>!t.auto)||tracks[0],second=tracks.find(t=>t.key!==first?.key&&t.auto)||tracks.find(t=>t.key!==first?.key);
      primary.value=initial?first?.key||'':Array.from(primary.options).some(o=>o.value===beforeA)?beforeA:first?.key||'';
      support.value=initial?second?.key||'':Array.from(support.options).some(o=>o.value===beforeB)?beforeB:'';
      if(initial)title.value=c.title||'';
      contextInfo.textContent=(c.title?c.title+' · ':'')+(c.audioLanguage?'Detected audio: '+c.audioLanguage.toUpperCase():'Caption language: '+c.language.toUpperCase()+' (audio not verified)');
    }
    function track(key){return uploads.get(key)||catalog?.tracks.find(t=>t.key===key)}
    function validation(){const a=track(primary.value),b=track(support.value),single=support.value==='single';
      if(!M.supported.has(catalog.language))return 'This caption language is not supported by the configured Smart Merge bridge.';
      if(catalog.associationBlocked&&(!a||(!b&&!single)))return 'Active audio track association could not be verified. Original captions retained; upload matching subtitle files to continue.';
      if(!a||(!b&&!single))return 'Choose two tracks, upload a supporting file, or explicitly choose single-track review.';
      if(!single&&(primary.value===support.value||a.hash&&a.hash===b.hash))return 'Choose two different subtitle tracks.';
      if(a.lang!==catalog.language||(!single&&b.lang!==catalog.language))return 'Both tracks must match the current audio/caption language.';
      return '';
    }
    async function getCatalog(epoch,initial=false){
      session=nonce();let answer;
      try{answer=await pageRequest('smart-merge-catalog',{fallback:consent.lang},2500)}catch{answer=null}
      if(!valid(epoch))throw Error('cancelled');
      const code=M.lang(answer?.language),audio=M.lang(answer?.audioLanguage);
      if(allowed(answer)&&code&&typeof answer.audioKey==='string'&&answer.audioKey.length<=300){
        if(firstAudioKey!==null&&firstAudioKey!==answer.audioKey){invalidate();throw Error('cancelled')}
        const tracks=availableTracks(answer);if(!answer.associationBlocked&&!tracks.length&&M.lang(consent.lang)===code)tracks.push({key:'current',label:'Current original caption track',lang:code});firstAudioKey=answer.audioKey;
        catalog={language:code,audioLanguage:audio,audioKey:answer.audioKey,title:typeof answer.title==='string'?answer.title.slice(0,250):'',associationBlocked:answer.associationBlocked===true,tracks};
      }else if(initial){
        const lang=M.lang(consent.lang);if(!lang)throw Error('unavailable');
        catalog={language:lang,audioLanguage:'',audioKey:'current:'+consent.sourceKey,title:'',associationBlocked:true,tracks:[]};firstAudioKey=catalog.audioKey;
      }else if(!catalog||catalog.tracks.some(t=>t.key!=='current')){invalidate();throw Error('cancelled')}
      if(initial&&lastChoice?.id===consent.id&&lastChoice.sourceKey===consent.sourceKey&&lastChoice.audioKey===catalog.audioKey){
        uploads=new Map(lastChoice.uploads);populate(catalog,true);if([...primary.options].some(o=>o.value===lastChoice.primary))primary.value=lastChoice.primary;if([...support.options].some(o=>o.value===lastChoice.support))support.value=lastChoice.support;title.value=lastChoice.title;glossary.value=lastChoice.glossary;reviewAll.checked=lastChoice.all;
      }else if(initial||catalog.tracks.length)populate(catalog,initial);
    }
    async function fetchTrack(t,epoch){
      if(t.rows)return t;
      if(t.key==='current'){const rows=M.clean(consent.raw),hash=await M.digest(JSON.stringify(rows));return {...t,rows,hash}}
      const d=await pageRequest('smart-merge-fetch',{key:t.key});if(!valid(epoch))throw Error('cancelled');
      if(!allowed(d)||d.key!==t.key||typeof d.text!=='string'||d.text.length>8*1024*1024)throw Error('unavailable');
      return {...t,rows:M.clean(DualSub.parseCaptions(d.text)),hash:await M.digest(d.text)};
    }
    function failed(error,epoch){if(generation!==epoch||!consent)return;if(!valid(epoch)){invalidate('Playback context changed. Select Smart Merge again.');return}endNative();active=null;restore();box.hidden=false;row.hidden=false;retry.hidden=false;status(statuses[error?.message]||'Smart Merge could not finish. Original captions retained.',true)}
    function schedule(initial=false){
      if(!consent)return;stopRun();const epoch=generation,cacheAtStart=cacheGeneration;active=null;clearReview();restore();row.hidden=false;box.hidden=false;change.hidden=true;reviewButton.hidden=true;retry.hidden=true;status('Preparing Smart Merge. Original captions remain active.');
      runTimer=setTimeout(()=>{runTimer=null;run(epoch,initial,cacheAtStart).catch(error=>failed(error,epoch))},initial?0:250);
    }
    async function checkLive(epoch,left,right){
      if(!valid(epoch))throw Error('cancelled');
      if(catalog.tracks.some(t=>t.key!=='current')||catalog.associationBlocked&&!catalog.audioKey.startsWith('current:')){
        const live=await pageRequest('smart-merge-catalog',{fallback:consent.lang},2500);
        if(!valid(epoch))throw Error('cancelled');
        if(!allowed(live)||live.audioKey!==catalog.audioKey||![left,right].filter(Boolean).every(t=>uploads.has(t.key)||live.tracks?.some(x=>x.key===t.key))){invalidate('Subtitle or audio context changed. Select Smart Merge again.');throw Error('cancelled')}
      }
    }
    async function run(epoch,initial,cacheAtStart){
      if(!valid(epoch))throw Error('cancelled');await getCatalog(epoch,initial);if(!valid(epoch))throw Error('cancelled');
      const error=validation();if(error){status(error,true);return}
      const single=support.value==='single',a=track(primary.value),b=single?null:track(support.value),reviewEverything=single||reviewAll.checked;
      const context=('Video title: '+title.value.trim().slice(0,250)+'\nUser glossary: '+glossary.value.trim().slice(0,650)).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/gu,'');
      status('Reading selected subtitle tracks. Original captions remain active.');
      const [left,right]=await Promise.all([fetchTrack(a,epoch),b?fetchTrack(b,epoch):Promise.resolve(null)]);
      if(!valid(epoch))throw Error('cancelled');if(right&&(left.hash===right.hash||left.rows.length===right.rows.length&&left.rows.every((r,i)=>r.start===right.rows[i].start&&r.end===right.rows[i].end&&r.text===right.rows[i].text))){status('Both selected tracks have identical content. Choose another or single-track review.',true);return}
      if(nativeBusy)await nativeBusy.catch(()=>{});if(!valid(epoch))throw Error('cancelled');
      await checkLive(epoch,left,right);
      nativeToken=nonce();const fingerprintResponse=await message('smart_merge_context');if(!valid(epoch))throw Error('cancelled');
      if(!allowed(fingerprintResponse)||typeof fingerprintResponse.fingerprint!=='string'||!/^[0-9a-f]{32}$/.test(fingerprintResponse.fingerprint))throw Error(fingerprintResponse?.status||'invalid_response');
      const fingerprint=fingerprintResponse.fingerprint,key=await M.digest(JSON.stringify([M.version,consent.id,catalog.audioKey,catalog.language,left.key,left.hash,right?.key,right?.hash,context,reviewEverything,fingerprint]));
      if(!valid(epoch))throw Error('cancelled');
      await checkLive(epoch,left,right);
      const label=left.label+(right?' + '+right.label:'');
      const stored=await cacheMessage('smart_merge_cache_get',{key,fingerprint,lang:catalog.language});
      if(!valid(epoch))throw Error('cancelled');await checkLive(epoch,left,right);
      const cacheToken=cacheAtStart===cacheGeneration&&C.token(stored?.clearToken)?stored.clearToken:null;
      let cached=cacheAtStart===cacheGeneration?cache.get(key):null;
      if(cached&&Date.now()-cached.created>C.ttl){cache.delete(key);cached=null}
      if(cached){cached.cacheToken=cacheToken;cached.label=label;remember(cached);endNative();activate(cached,true);if(cacheToken&&stored.status==='miss')persist(cached);return}
      if(cacheToken&&allowed(stored)&&stored.entry?.key===key&&stored.entry.fingerprint===fingerprint&&stored.entry.result?.lang===catalog.language&&Number.isFinite(stored.entry.created)&&Date.now()-stored.entry.created<=C.ttl){
        cached=C.decode(stored.entry.result,{key,fingerprint,created:stored.entry.created,label,cacheToken,storageStatus:'saved locally'});
        if(cached){remember(cached);endNative();activate(cached,true);return}
      }
      const result=M.plan(left.rows,right?.rows),batches=M.batches(result.rows,reviewEverything,context.length);
      // A paid batch is serialized. Cap a single explicit mode activation at
      // 64 batches; preserve every remaining source cue rather than charging
      // unexpectedly for an unusually large episode or transcript.
      const maxBatches=64;
      for(let i=0;i<Math.min(batches.length,maxBatches);i++){
        if(!valid(epoch))throw Error('cancelled');
        await checkLive(epoch,left,right);
        status(`AI-assisted merge ${i+1}/${Math.min(batches.length,maxBatches)}. Original captions remain active.`);
        const request=message('smart_merge',{fingerprint,language:catalog.language,context,items:batches[i]});nativeBusy=request;
        let response;try{response=await request}finally{if(nativeBusy===request)nativeBusy=null}
        if(!valid(epoch))throw Error('cancelled');await checkLive(epoch,left,right);
        if(!allowed(response)||response.fingerprint!==fingerprint||!M.apply(result.rows,response.items,batches[i]))throw Error(response?.status==='ok'?'invalid_response':response?.status||'invalid_response');
      }
      if(!valid(epoch))throw Error('cancelled');endNative();const keep=cacheAtStart===cacheGeneration,saved={key,fingerprint,created:Date.now(),cacheToken:keep?cacheToken:null,rows:result.rows,lang:catalog.language,label,limited:batches.length>maxBatches,lowConfidence:!!right&&!result.align.confident,storageStatus:keep?(cacheToken?'':'session cache only'):'cache cleared'};
      remember(saved,keep);activate(saved,false);if(keep)persist(saved);
    }
    function showActive(saved,cached){status((cached?'Cached Smart Merge reused: ':'Smart Merge active: ')+saved.label+(saved.lowConfidence?' · timing uncertain, only locally verified gaps filled':'')+(saved.limited?' · AI review cap reached, remaining originals retained':'')+(saved.notCached?' · track exceeds session cache limit':'')+(saved.storageStatus?' · '+saved.storageStatus:''))}
    function activate(saved,cached){active=saved;saved.cachedReuse=cached;install(M.materialize(saved.rows),saved.lang,saved.key);box.hidden=true;row.hidden=false;change.hidden=false;retry.hidden=true;showActive(saved,cached);updateReview()}
    function updateReview(){if(!active)return;const reviews=active.rows.filter(r=>r.review),pending=reviews.filter(r=>!r.review.resolved);reviewButton.hidden=!reviews.length;reviewButton.textContent=`Review changes (${pending.length})`;if(!reviews.length)review.hidden=true;if(!review.hidden)drawReview()}
    function drawReview(){const rows=active?.rows.filter(r=>r.review)||[];reviewChoices.replaceChildren();reviewSelect.replaceChildren();for(const r of rows)option(reviewSelect,String(r.id),`${Math.floor(r.start/60)}:${String(Math.floor(r.start)%60).padStart(2,'0')} · ${r.primary?.text.slice(0,60)||'Caption'}${r.review.resolved?' ✓':''}`);if(!rows.length){review.hidden=true;return}const r=rows.find(x=>!x.review.resolved)||rows[0];reviewSelect.value=String(r.id);drawCandidate(r)}
    function drawCandidate(r){reviewChoices.replaceChildren();const candidates=[['Primary',r.primary?.text],['Supporting',r.support],['AI proposal',r.review?.proposal]];choice=r.review.resolved?r.text:r.primary?.text||r.text;
      reviewText.textContent=r.review.reason||'Uncertain difference: the primary is retained until you decide. Listen to the video before choosing.';
      for(const [label,text] of candidates){if(!text)continue;const button=el('button','sm-merge-candidate',label+': '+text);button.type='button';button.addEventListener('click',e=>{if(!e.isTrusted)return;choice=text;reviewEdit.value=text;for(const b of reviewChoices.children)b.setAttribute('aria-pressed',String(b===button))});reviewChoices.append(button)}
      reviewEdit.value=choice;reviewStatus.textContent=r.review.resolved?'Review choice saved for this cached result.':'';review.dataset.id=String(r.id);
    }
    function decide(keep){if(!active)return;const r=active.rows.find(x=>String(x.id)===review.dataset.id);if(!r?.review)return;const text=keep?r.primary?.text||r.text:reviewEdit.value.trim();if(!text||!M.nativeText(text,4000))return;const growth=text.length-r.text.length;r.text=text;r.review.resolved=true;active.characters+=growth;if(active.characters>2*1024*1024){cache.delete(active.key);active.notCached=true}else{let total=[...cache.values()].reduce((n,x)=>n+x.characters,0);while(total>2*1024*1024&&cache.size){const oldest=cache.keys().next().value;total-=cache.get(oldest).characters;cache.delete(oldest)}}install(M.materialize(active.rows),active.lang,active.key);updateReview();persist(active)}
    function build(){
      const controls=select('CC mode',[['original','Original'],['merge','Smart Merge (AI sends text)']]);mode=controls.select;mode.title='Smart Merge sends selected subtitle text and current-video context to your existing configured AI provider. It may incur charges.';
      box=el('div','sm-merge-config');box.hidden=true;row=el('div','sm-merge-status');row.hidden=true;note=el('span','sm-merge-note');note.setAttribute('role','status');change=el('button','','Change');reviewButton=el('button','','Review changes');retry=el('button','','Retry');change.hidden=reviewButton.hidden=retry.hidden=true;row.append(note,change,reviewButton,retry);
      const fields=el('div','sm-merge-fields'),p=select('Primary track'),s=select('Supporting track');primary=p.select;support=s.select;
      const upload=(which)=>{let intent=null;const input=el('input');input.type='file';input.accept='.srt,.vtt';input.hidden=true;const button=el('button','','Upload '+which);button.type='button';button.title='Choose an SRT/VTT in the current audio/caption language';input.addEventListener('cancel',()=>{intent=null});button.addEventListener('click',e=>{if(e.isTrusted&&consent&&catalog){intent=consent;input.click()}});input.addEventListener('change',async e=>{
        const start=intent;intent=null;if(!start||start!==consent||!catalog)return;const file=input.files?.[0];if(!file)return;
        try{if(file.size>8*1024*1024)throw Error('file_too_large');const body=await file.text(),rows=M.parseUpload(body,file.name),hash=await M.digest(body);if(start!==consent)return;const key='upload:'+which;uploads.set(key,{key,name:file.name.slice(0,120),label:file.name.slice(0,120),lang:catalog.language,rows,hash});populate(catalog);(which==='primary'?primary:support).value=key;schedule()}catch{status('Could not read the SRT/VTT file. Check its format and timestamps.',true)}finally{input.value=''}
      });return [button,input]};fields.append(p.wrap,...upload('primary'),s.wrap,...upload('support'));
      const details=el('details','sm-merge-context'),summary=el('summary','','Context & review options');contextInfo=el('p','sm-merge-context-info');title=el('input');title.type='text';title.maxLength=250;title.setAttribute('aria-label','Video title');glossary=el('textarea');glossary.maxLength=650;glossary.rows=2;glossary.setAttribute('aria-label','Video glossary');glossary.placeholder='Optional names / glossary for this video';reviewAll=el('input');reviewAll.type='checkbox';const allLabel=el('label','sm-native-caption');allLabel.append(reviewAll,el('span','','Review all captions for typos (more AI requests)'));const clear=el('button','','Clear cached smart subtitles'),cacheNote=el('small','sm-merge-cache-note');clear.type='button';
      clear.addEventListener('click',async e=>{if(!e.isTrusted)return;forgetCache();clear.disabled=true;const answer=await cacheMessage('smart_merge_cache_clear');clear.disabled=false;cacheNote.textContent=allowed(answer)?'Saved Smart Merge captions cleared. Current playback is unchanged.':'Session cache cleared; saved cache could not be cleared. Retry.';if(active)showActive(active,active.cachedReuse)});
      details.append(summary,contextInfo,el('label','','Video title'),title,glossary,allLabel,el('small','','Uses the existing AI Tools provider/model. Single-track review sends all eligible captions. Merged captions and only necessary review evidence can be saved on this browser for up to 30 days; content, context or AI configuration changes invalidate reuse. Uploaded files must match the current subtitle language.'),clear,cacheNote);
      box.append(fields,details,el('small','','Smart Merge sends selected subtitle text and context to AI Tools; original captions remain active while processing. No audio or video is sent.'));
      review=el('div','sm-merge-review');review.hidden=true;reviewSelect=el('select');reviewSelect.setAttribute('aria-label','Uncertain caption');reviewText=el('p');reviewChoices=el('div','sm-merge-review-choices');reviewEdit=el('textarea');reviewEdit.rows=2;reviewEdit.setAttribute('aria-label','Edit merged caption');reviewStatus=el('span','sm-merge-note');const actions=el('div','sm-merge-actions'),accept=el('button','','Accept selected or edited'),keep=el('button','','Keep original'),close=el('button','','Close'),listen=el('button','','Replay region');actions.append(listen,accept,keep,close);review.append(reviewSelect,reviewText,reviewChoices,reviewEdit,actions,reviewStatus);
      mode.addEventListener('change',e=>{if(!e.isTrusted){mode.value=consent?'merge':'original';return}if(mode.value==='original'){invalidate(undefined,true);return}const s=getState();if(!s.valid||!s.raw?.length){mode.value='original';row.hidden=false;status('Enable captions and wait for the original track, then select Smart Merge.',true);return}
        consent={id:s.id,video:s.video,sourceKey:s.sourceKey,lang:s.lang,raw:s.raw};firstAudioKey=null;catalog=null;uploads.clear();title.value='';glossary.value='';reviewAll.checked=false;schedule(true)});
      for(const field of [primary,support,title,glossary,reviewAll])field.addEventListener('change',e=>{if(e.isTrusted&&consent)schedule()});
      change.addEventListener('click',e=>{if(e.isTrusted)box.hidden=!box.hidden});retry.addEventListener('click',e=>{if(e.isTrusted&&consent)schedule(!catalog)});reviewButton.addEventListener('click',e=>{if(e.isTrusted&&active){review.hidden=!review.hidden;if(!review.hidden)drawReview()}});reviewSelect.addEventListener('change',e=>{if(e.isTrusted&&active){const r=active.rows.find(x=>String(x.id)===reviewSelect.value);if(r)drawCandidate(r)}});listen.addEventListener('click',e=>{if(e.isTrusted&&active){const r=active.rows.find(x=>String(x.id)===review.dataset.id);if(r)seek?.(r.start)}});accept.addEventListener('click',e=>{if(e.isTrusted)decide(false)});keep.addEventListener('click',e=>{if(e.isTrusted)decide(true)});close.addEventListener('click',e=>{if(e.isTrusted)review.hidden=true});
      return {control:controls.wrap,box,row,review};
    }
    return {build,invalidate};
  }
  globalThis.SubtitleMineSmartMergeUI={create};
})();
