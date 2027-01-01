// A single YouTube-only, explicitly enabled session. Original captions stay
// active until a complete, validated merge is available. Durable local results are bounded and optional.
(() => {
  const M=SubtitleMineSmartMerge,C=SubtitleMineSmartMergeCache,nonce=()=>crypto.randomUUID();
  const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};
  const allowed=(answer)=>answer?.status==='ok';
  // Complete success is a useful announcement, not a permanent subtitle row.
  // Keep the live region accessible and reveal its details with the existing
  // Change control. Never collapse work in progress, errors or a
  // capped result that still exposes Review more and coverage information.
  const alignmentWarning=saved=>!!(saved?.lowConfidence||saved?.alignmentCoverage?.skippedBlocks||saved?.alignmentCoverage?.ambiguousPrimary||saved?.verifiedPair&&!saved.legacy&&!saved.alignmentCoverage);
  const collapseStatus=(active,settingsOpen,error)=>!!active&&!active.limited&&!settingsOpen&&!error&&(!alignmentWarning(active)||active.statusDismissed===true);
  const canDismissStatus=(active,settingsOpen,error)=>!!active&&!active.limited&&!settingsOpen&&!error&&alignmentWarning(active)&&active.statusDismissed!==true;
  function alignmentStatus(saved,cached){
    const a=saved.alignmentCoverage;if(!a)return cached&&saved.single===false||saved.verifiedPair&&!saved.legacy?' · Alignment coverage not recorded for this saved result':'';
    return (a.skippedBlocks?` · Alignment skipped ${a.skippedPrimary} primary cues in ${a.skippedBlocks} block${a.skippedBlocks===1?'':'s'} (work limit or ambiguity); originals retained automatically`:'')+(a.ambiguousPrimary?` · ${a.ambiguousPrimary} additional primary cues had source alternatives that could not be safely attributed; originals retained automatically`:'');
  }
  const maxBatches=64,checkpointLimit=2*1024*1024;
  // Retry identity is an opaque in-memory token, not a reference to the plan:
  // clearing the cache can release all caption data while still preventing a
  // failed continuation from silently becoming a fresh paid run.
  function matchesCheckpoint(checkpoint,generation,key,revisions,token=null){
    return !!checkpoint&&checkpoint.generation===generation&&checkpoint.key===key&&checkpoint.revisions===revisions&&(!token||checkpoint.resumeToken===token);
  }
  const contextText=(value,max)=>value.trim().slice(0,max).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/gu,'');
  const noteChars=r=>r.evidence?.notes?.reduce((n,t)=>n+t.length,0)||0;
  const rowChars=r=>(r.primary?.text.length||0)+r.support.length+r.text.length+(r.review?.proposal.length||0)+(r.evidence?.before.length||0)+(r.evidence?.after.length||0)+noteChars(r);
  function boundedReviewChars(rows,limit=checkpointLimit){
    let chars=rows.reduce((n,r)=>n+rowChars(r),0);
    // Supplemental context must not turn a previously resumable plan into
    // an oversized one. Required anchors and candidates are never trimmed.
    if(chars>limit)for(const r of rows){const extra=noteChars(r);if(extra){delete r.evidence.notes;chars-=extra}if(chars<=limit)break}
    return chars;
  }
  // The plan remains chronological and retains its stable IDs. Only the order
  // of provider batches changes (when work exceeds one bounded window); no
  // timing is invented and no caption is sent twice after a validated result.
  function pendingBatches(batches,rows,completed,at){
    const pending=batches.map((_,i)=>i).filter(i=>!completed.has(i));
    if(pending.length<=maxBatches||!Number.isFinite(at))return pending;
    const byId=new Map(rows.map(r=>[r.id,r]));
    return pending.map(i=>{
      let distance=Infinity,future=false;
      for(const x of batches[i]){const r=byId.get(x.id);if(!r)continue;const d=Math.max(0,r.start-at,at-r.end),f=r.end>at;
        if(d<distance||d===distance&&f){distance=d;future=f}}
      return {i,distance,future};
    }).sort((a,b)=>a.distance-b.distance||Number(b.future)-Number(a.future)||a.i-b.i).map(x=>x.i);
  }
  function coverageInfo(progress){
    const eligible=new Set(progress.batches.flatMap(b=>b.map(x=>x.id))),reviewed=new Set(progress.reviewed);
    const manual=progress.result.rows.filter(r=>eligible.has(r.id)&&!reviewed.has(r.id)&&r.review?.resolved).length;
    return {eligible,reviewed,manual,pending:eligible.size-reviewed.size-manual};
  }
  function buildCoverageIndex(rows,coverage){
    const starts=[],ends=[],reviewedStarts=[],reviewedEnds=[];
    for(const r of rows){if(!coverage.eligible.has(r.id))continue;
      if(!Number.isFinite(r.start)||!Number.isFinite(r.end)||r.end<=r.start)return null;
      starts.push(r.start);ends.push(r.end);
      if(coverage.reviewed.has(r.id)){reviewedStarts.push(r.start);reviewedEnds.push(r.end)}
    }
    const sorted=values=>Float64Array.from(values).sort();
    return {starts:sorted(starts),ends:sorted(ends),reviewedStarts:sorted(reviewedStarts),reviewedEnds:sorted(reviewedEnds)};
  }
  function timeBound(times,value,inclusive=false){
    let lo=0,hi=times.length;while(lo<hi){const mid=(lo+hi)>>1;if(times[mid]<value||inclusive&&times[mid]===value)lo=mid+1;else hi=mid}return lo;
  }
  function displayedCoverage(rows,coverage,start,end,index=null){
    if(!coverage||!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return '';
    let total=0,done=0;
    // Overlap count for any ordered or overlapping intervals is starts < end
    // minus ends <= start. Two sorted arrays are enough; no full-track scans
    // or per-display allocations on the playback path. Preserve the scan for
    // a malformed interval, should an unexpected in-memory row reach here.
    if(index){
      total=timeBound(index.starts,end)-timeBound(index.ends,start,true);
      done=timeBound(index.reviewedStarts,end)-timeBound(index.reviewedEnds,start,true);
    }else for(const r of rows){if(r.start>=end||r.end<=start||!coverage.eligible.has(r.id))continue;total++;if(coverage.reviewed.has(r.id))done++}
    return total?`Current display: AI reviewed ${done}/${total} eligible source cues.`:'Current display: no source cues queued for AI review.';
  }
  const statuses={bridge_missing:'Enable or repair the AI Tools Chrome bridge.',stale_config:'AI Tools reloaded or its settings changed. Retry Smart Merge.',unavailable:'This player did not expose usable subtitle tracks.',track_unavailable:'YouTube did not return the selected track. Choose another track or upload an SRT/VTT.',track_timeout:'The subtitle download timed out. Retry or upload an SRT/VTT.',track_access:'YouTube refused access to the selected track. Use another track or upload.',track_empty:'YouTube did not load this track. In Original CC mode, select it in YouTube Subtitles/CC, then select Smart Merge again, or upload an SRT/VTT.',track_format:'YouTube returned a response that was not a supported timed caption track. Try an SRT/VTT upload.',track_too_large:'The selected track exceeds the safe subtitle size limit. Original captions retained.',empty_track:'The selected track returned no usable captions. Choose another track or upload.',unordered_track:'The uploaded subtitle timestamps are not in order. Check the file.',ambiguous_track:'Too many overlapping cues to align reliably. Original captions retained.',invalid_response:'AI returned an unusable response. Original captions retained.',busy:'AI Tools is busy. Retry Smart Merge.',not_running:'AI Tools receiver unavailable. Wait for startup/reload to finish or repair Chrome integration, then retry.',invalid_context:'Video or AI session changed. Retry Smart Merge.',provider_auth:'AI provider authorization failed. Check the configured API key or account.',provider_model:'AI provider could not find the configured model or endpoint.',provider_rejected:'AI provider rejected the request. Check model settings.',rate_limited:'AI provider rate limit reached. Retry later.',timeout:'AI request timed out. Retry Smart Merge.',response_too_large:'AI response was too large. Original captions retained.',provider_unavailable:'Check the configured AI Tools provider and connection.',provider_server_error:'The AI provider returned a server error. Retry later.',provider_error:'The AI provider returned an error. Check provider settings or try later.',provider_refused:'The AI provider declined the request. Original captions retained.',response_truncated:'The AI response exceeded its output limit. Retry later or use shorter subtitles.',empty_response:'The AI provider returned an empty response. Retry later.',invalid_json:'The AI returned malformed structured output. Retry later or choose another model.',merge_count_mismatch:'The AI returned an incomplete set of captions. Original captions retained.',invalid_merge:'The AI returned invalid caption decisions. Original captions retained.',invalid:'The AI bridge rejected the request format. Reload Chrome and AI Tools.',rejected:'The AI bridge rejected this request.',unauthorized:'The AI bridge did not authorize this request. Repair the Chrome bridge.',cancelled:'The video or request changed. Retry Smart Merge.',stale_progress:'Earlier AI review progress was cleared, exceeded the session limit, or no longer matches the subtitle source or AI settings. Select Smart Merge again.',runtime_disconnected:'Chrome extension context was reloaded. Refresh this video tab.'};
  const phases=new Set(['catalog','primary','support','alignment','bridge','cache','AI review','display']);
  const fault=(code,stage)=>Object.assign(Error(Object.hasOwn(statuses,code)?code:'unexpected'),{stage});
  function errorMessage(error,phase){const code=Object.hasOwn(statuses,error?.message)?error.message:'unexpected',stage=phases.has(error?.stage)?error.stage:phases.has(phase)?phase:'catalog';return `${statuses[code]||'Smart Merge could not finish this step. Original captions retained.'} (${stage}: ${code})`}
  // The current displayed track is the user's reference, irrespective of
  // YouTube's manual/ASR labels. Only the exact existing receipt authorizes
  // that default. MAIN independently validates exact current URL bindings
  // before returning observed bytes; this coarse receipt never licenses reuse.
  function verifiedOriginalTrack(c,original){
    if(!c||!original||c.associationBlocked||c.audioVerified!==true||original.audioProof?.audioKey!==c.audioKey||typeof original.rawText!=='string')return null;
    let identity='';try{const key=JSON.parse(original.sourceKey);if(Array.isArray(key)&&typeof key[0]==='string')identity=key[0]}catch{}
    if(!identity)return null;
    const matching=c.tracks.filter(t=>t.sourceIdentity===identity);
    return matching.length===1&&matching[0].key===original.audioProof.trackKey?matching[0]:null;
  }
  function defaultTracks(c,original){
    const {tracks}=c,first=verifiedOriginalTrack(c,original)||tracks.find(t=>!t.auto)||tracks[0];
    const second=tracks.find(t=>t.key!==first?.key&&t.auto!==first?.auto)||tracks.find(t=>t.key!==first?.key);
    return {first,second};
  }
  function create({getState,install,restore,seek}){
    let mode,box,row,primary,support,title,glossary,reviewAll,contextInfo,note,change,download,dismissStatus,reviewButton,retry,more,coverageNote,review,reviewText,reviewChoices,reviewEdit,reviewStatus,reviewActions;
    let session=null,nativeToken=null,generation=0,consent=null,firstAudioKey=null,catalog=null,active=null,choice='';
    let pending=new Map(),runTimer=null,uploads=new Map(),cache=new Map(),lastChoice=null,nativeBusy=null,cacheGeneration=0,phase='catalog',checkpoint=null,lastCoverage=null,retryIntent=null,retrySelection=null;
    const message=async(type,extra={})=>{try{return await chrome.runtime.sendMessage({watchUrl:location.href,smartMergeSession:nativeToken,payload:{type,...extra}})}catch{throw fault('runtime_disconnected',phase)}};
    // Cache operations are local extension storage only, never native/AI calls.
    const cacheMessage=(type,extra={})=>chrome.runtime.sendMessage({watchUrl:location.href,smartMergeSession:nativeToken||nonce(),payload:{type,...extra}}).catch(()=>({status:'cache_unavailable'}));
    function forgetCache(){cacheGeneration++;cache.clear();checkpoint=null;if(active){active.cacheToken=null;active.storageStatus='cache cleared';showActive(active,active.cachedReuse)}}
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
    function syncStatusVisibility(){
      const error=note.classList.contains('sm-error');
      row.classList.toggle('sm-merge-quiet',collapseStatus(active,!box.hidden,error));
      dismissStatus.hidden=!canDismissStatus(active,!box.hidden,error);
      download.hidden=!active;
      change.setAttribute('aria-expanded',String(!box.hidden));
    }
    function status(text,error=false){if(note.textContent!==text)note.textContent=text;note.classList.toggle('sm-error',error);note.classList.toggle('sm-warning',!error&&alignmentWarning(active));syncStatusVisibility()}
    function clearReview(){review.hidden=true;reviewChoices.replaceChildren();reviewEdit.value='';reviewStatus.textContent='';choice=''}
    function invalidate(text='Original captions. Select Smart Merge to start again.',preserve=false){
      if(!mode||!consent){if(!preserve)lastChoice=null;return}if(preserve&&catalog)lastChoice={id:consent.id,sourceKey:consent.sourceKey,audioKey:catalog.audioKey,primary:primary.value,support:support.value,title:title.value,glossary:glossary.value,all:reviewAll.checked,uploads:new Map(uploads)};else lastChoice=null;checkpoint=null;retryIntent=retrySelection=null;stopRun();consent=null;firstAudioKey=null;catalog=null;active=null;lastCoverage=null;uploads.clear();mode.value='original';box.hidden=true;row.hidden=preserve;change.hidden=reviewButton.hidden=retry.hidden=more.hidden=coverageNote.hidden=true;clearReview();restore();status(text);}
    function pageRequest(type,extra={},timeout=15000){
      const requestId=nonce(),videoId=consent.id,currentSession=session;
      return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(requestId);reject(Error(type==='smart-merge-fetch'?'track_timeout':'unavailable'))},timeout);pending.set(requestId,{resolve,reject,timer,type,session:currentSession,videoId});window.postMessage({dualsub:type,requestId,videoId,session:currentSession,...extra},location.origin)});
    }
    window.addEventListener('message',e=>{
      const d=e.data;if(e.source!==window||e.origin!==location.origin||!d||d.session!==session||d.videoId!==consent?.id)return;
      if(d.dualsub==='smart-merge-invalidated'){invalidate('Subtitle, audio or player changed. Select Smart Merge again.');return}
      const p=pending.get(d.requestId);if(!p||p.session!==d.session||p.videoId!==d.videoId)return;
      if(d.dualsub==='smart-merge-native-progress'&&p.type==='smart-merge-fetch'){status('Reading via YouTube’s native caption selector. Original captions will be restored.');return}
      if(d.dualsub!==p.type+'-result')return;
      pending.delete(d.requestId);clearTimeout(p.timer);p.resolve(d);
    });
    function select(label,values=[]){const wrap=el('label','sm-translation-option'),select=el('select');select.setAttribute('aria-label',label);wrap.append(el('span','',label),select);for(const [v,t] of values){const o=el('option','',t);o.value=v;select.append(o)}return {wrap,select}}
    const option=(select,value,label)=>{const o=el('option','',label);o.value=value;select.append(o)};
    function availableTracks(c){
      const list=[];if(Array.isArray(c?.tracks)&&c.tracks.length<=100)for(const t of c.tracks){if(t&&typeof t.key==='string'&&t.key.length<=500&&typeof t.label==='string'&&t.label.length<=150&&t.lang===c.language&&!list.some(x=>x.key===t.key))list.push({key:t.key,label:t.label,auto:!!t.auto,lang:t.lang,sourceIdentity:typeof t.sourceIdentity==='string'&&t.sourceIdentity.length<=600?t.sourceIdentity:'',bindingRevision:typeof t.bindingRevision==='string'&&/^\d{1,15}$/.test(t.bindingRevision)?t.bindingRevision:'',observed:t.observed===true})}return list;
    }
    function populate(c,initial=false){
      const beforeA=primary.value,beforeB=support.value,tracks=c.tracks;
      primary.replaceChildren();support.replaceChildren();option(primary,'','Choose primary');option(support,'','Choose supporting');
      for(const t of tracks){option(primary,t.key,t.label);option(support,t.key,t.label)}
      for(const [key,file] of uploads){option(primary,key,file.name);option(support,key,file.name)}
      option(support,'single','Single track — suggestions only (AI)');
      const {first,second}=defaultTracks(c,consent);
      primary.value=initial?first?.key||'':Array.from(primary.options).some(o=>o.value===beforeA)?beforeA:first?.key||'';
      support.value=initial?second?.key||'':Array.from(support.options).some(o=>o.value===beforeB)?beforeB:'';
      if(initial)title.value=c.title||'';
      contextInfo.textContent=(c.title?c.title+' · ':'')+(c.audioLanguage?'Detected audio: '+c.audioLanguage.toUpperCase():'Caption language: '+c.language.toUpperCase()+(c.audioVerified?' (single audio verified)':' (audio not verified)'));const current=verifiedOriginalTrack(c,consent);if(current)contextInfo.textContent+=' · Current Original: '+current.label;
    }
    function track(key){return uploads.get(key)||catalog?.tracks.find(t=>t.key===key)}
    function validation(){const a=track(primary.value),b=track(support.value),single=support.value==='single';
      if(!M.supported.has(catalog.language))return 'This caption language is not supported by the configured Smart Merge bridge.';
      if(single&&!['de','en'].includes(catalog.language))return 'Single-track AI suggestions currently support German and English only. Original captions retained; choose a supporting track instead.';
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
        const tracks=availableTracks(answer);if(!answer.associationBlocked&&!tracks.length&&M.lang(consent.lang)===code&&consent.audioProof?.audioKey===answer.audioKey&&consent.audioProof?.trackKey==='current')tracks.push({key:'current',label:'Current original caption track',lang:code});firstAudioKey=answer.audioKey;
        catalog={language:code,audioLanguage:audio,audioVerified:answer.audioVerified===true,audioKey:answer.audioKey,title:typeof answer.title==='string'?answer.title.slice(0,250):'',associationBlocked:answer.associationBlocked===true,tracks};
      }else if(initial){
        const lang=M.lang(consent.lang);if(!lang)throw Error('unavailable');
        catalog={language:lang,audioLanguage:'',audioKey:'current:'+consent.sourceKey,title:'',associationBlocked:true,tracks:[]};firstAudioKey=catalog.audioKey;
      }else if(!catalog||catalog.tracks.some(t=>t.key!=='current')){invalidate();throw Error('cancelled')}
      if(initial&&lastChoice?.id===consent.id&&lastChoice.sourceKey===consent.sourceKey&&lastChoice.audioKey===catalog.audioKey){
        uploads=new Map(lastChoice.uploads);populate(catalog,true);if([...primary.options].some(o=>o.value===lastChoice.primary))primary.value=lastChoice.primary;if([...support.options].some(o=>o.value===lastChoice.support))support.value=lastChoice.support;title.value=lastChoice.title;glossary.value=lastChoice.glossary;reviewAll.checked=lastChoice.all;
      }else if(initial||catalog.tracks.length)populate(catalog,initial);
    }
    async function fetchTrack(t,epoch,role){
      try{
      if(t.rows)return t;
      if(t.key==='current'){if(consent.audioProof?.audioKey!==catalog.audioKey||consent.audioProof?.trackKey!=='current')throw fault('unavailable',role);const rows=M.clean(consent.raw),hash=await M.digest(JSON.stringify(rows));return {...t,rows,hash}}
      // MAIN owns the observed-response cache and verifies the exact current
      // advertised URL binding. A coarse source identity is not enough to
      // reuse consent.rawText: an advertised track can change under one key.
      const d=await pageRequest('smart-merge-fetch',{key:t.key,bindingRevision:t.bindingRevision},27000);if(!valid(epoch))throw Error('cancelled');
      if(!allowed(d))throw fault(d?.status||'track_unavailable',role);
      if(d.key!==t.key||!t.bindingRevision||d.bindingRevision!==t.bindingRevision||typeof d.text!=='string')throw fault('track_format',role);
      if(d.text.length>8*1024*1024)throw fault('track_too_large',role);
      return {...t,rows:M.parseSite(d.text,DualSub.parseCaptions),hash:await M.digest(d.text)};
      }catch(error){throw fault(error?.message,role)}
    }
    function selectionIdentity(){return JSON.stringify([primary.value,support.value,contextText(title.value,250),contextText(glossary.value,650),support.value==='single'||reviewAll.checked,uploads.get(primary.value)?.hash,uploads.get(support.value)?.hash])}
    function failed(error,epoch,attempt){
      if(generation!==epoch||!consent)return;
      if(!valid(epoch)){invalidate('Playback context changed. Select Smart Merge again.');return}
      if(error?.message==='stale_progress'){const text=errorMessage(error,phase);invalidate(text,true);row.hidden=false;status(text,true);return}
      retryIntent=attempt.resumeToken;retrySelection=selectionIdentity();
      endNative();active=null;lastCoverage=null;restore();box.hidden=false;row.hidden=false;more.hidden=coverageNote.hidden=true;retry.hidden=false;status(errorMessage(error,phase),true);
    }
    function scheduleSelectionChanged(){
      // A genuine user selection starts a different review; a no-op edit on
      // the failed form must not bypass a pending Retry's identity/cost guard.
      const selection=selectionIdentity();
      if(retryIntent&&retrySelection===selection||active?.selectionIdentity===selection)return;
      schedule();
    }
    function schedule(initial=false,continuation=null){
      if(!consent)return;const s=getState(),at=Number.isFinite(s.captionTime)?s.captionTime:s.video?.currentTime,attempt={resumeToken:continuation};
      retryIntent=retrySelection=null;stopRun();phase='catalog';const epoch=generation,cacheAtStart=cacheGeneration;active=null;lastCoverage=null;clearReview();restore();row.hidden=false;box.hidden=false;change.hidden=true;reviewButton.hidden=retry.hidden=more.hidden=coverageNote.hidden=true;status('Preparing Smart Merge. Original captions remain active.');
      runTimer=setTimeout(()=>{runTimer=null;run(epoch,initial,cacheAtStart,at,attempt).catch(error=>failed(error,epoch,attempt))},initial?0:250);
    }
    async function checkLive(epoch,left,right){
      if(!valid(epoch))throw Error('cancelled');
      if(!catalog.audioKey.startsWith('current:')){
        const live=await pageRequest('smart-merge-catalog',{fallback:consent.lang},2500);
        if(!valid(epoch))throw Error('cancelled');
        if(!allowed(live)||live.audioKey!==catalog.audioKey||catalog.audioVerified&&live.audioVerified!==true||![left,right].filter(Boolean).every(t=>uploads.has(t.key)||t.key==='current'&&!live.associationBlocked&&!live.tracks?.length||live.tracks?.some(x=>x.key===t.key&&x.sourceIdentity===t.sourceIdentity&&t.bindingRevision&&x.bindingRevision===t.bindingRevision))){invalidate('Subtitle or audio context changed. Select Smart Merge again.');throw Error('cancelled')}
      }
    }
    async function run(epoch,initial,cacheAtStart,at,attempt){
      const continuation=attempt.resumeToken,stale=()=>fault('stale_progress','AI review');
      if(!valid(epoch))throw Error('cancelled');
      if(continuation&&checkpoint?.resumeToken!==continuation)throw stale();
      await getCatalog(epoch,initial);if(!valid(epoch))throw Error('cancelled');
      const error=validation();if(error){if(continuation)throw stale();box.hidden=false;status(error,true);return}
      if(initial)box.hidden=true;change.hidden=false;
      const single=support.value==='single',a=track(primary.value),b=single?null:track(support.value),reviewEverything=single||reviewAll.checked;
      const glossaryText=contextText(glossary.value,650),titleText=contextText(title.value,250);
      const legacyContext='Video title: '+titleText+'\nUser glossary: '+glossaryText;
      const context=legacyContext+(catalog.audioVerified&&catalog.audioLanguage?'\nVerified audio language: '+catalog.audioLanguage:'');
      phase='primary';status('Reading selected subtitle tracks. Original captions remain active.');
      const left=await fetchTrack(a,epoch,'primary');if(!valid(epoch))throw Error('cancelled');phase='support';const right=b?await fetchTrack(b,epoch,'support'):null;
      if(!valid(epoch))throw Error('cancelled');if(right&&(left.hash===right.hash||left.rows.length===right.rows.length&&left.rows.every((r,i)=>r.start===right.rows[i].start&&r.end===right.rows[i].end&&r.text===right.rows[i].text))){if(continuation)throw stale();box.hidden=false;status('Both selected tracks have identical content. Choose another or single-track review.',true);return}
      if(nativeBusy)await nativeBusy.catch(()=>{});if(!valid(epoch))throw Error('cancelled');
      await checkLive(epoch,left,right);
      phase='bridge';nativeToken=nonce();const fingerprintResponse=await message('smart_merge_context');if(!valid(epoch))throw Error('cancelled');
      if(!allowed(fingerprintResponse)||typeof fingerprintResponse.fingerprint!=='string'||!/^[0-9a-f]{32}$/.test(fingerprintResponse.fingerprint))throw Error(fingerprintResponse?.status==='ok'?'invalid_response':fingerprintResponse?.status||'invalid_response');
      const fingerprint=fingerprintResponse.fingerprint,verifiedPair=!!right&&catalog.audioVerified&&!catalog.associationBlocked&&[left,right].every(t=>t.key!=='current'&&!uploads.has(t.key)),sourceFields=[consent.id,catalog.audioKey,catalog.language,left.key,left.hash,right?.key,right?.hash],key=await M.digest(JSON.stringify([M.version,...sourceFields,context,reviewEverything,verifiedPair,fingerprint]));
      if(!valid(epoch))throw Error('cancelled');
      await checkLive(epoch,left,right);
      const label=left.label+(right?' + '+right.label:'');
      // Cache entries are keyed by both source hashes, but older schemas may
      // not carry diagnostics. Never infer zero from an absent record, and
      // preserve the rendered text/manual edits if a diagnostic mismatch is
      // encountered. Pruning support gaps keeps every primary cue ID intact.
      function checkCachedCoverage(saved){saved.verifiedPair=verifiedPair;if(!verifiedPair||saved.alignmentCoverage?.primaryCues!==left.rows.length)delete saved.alignmentCoverage}
      const revisions=JSON.stringify([left.key,left.bindingRevision??null,right?.key,right?.bindingRevision??null]);
      const canResume=(token=null)=>cacheAtStart===cacheGeneration&&matchesCheckpoint(checkpoint,cacheAtStart,key,revisions,token);
      // An exact accepted/paused checkpoint is authoritative even on a
      // normalized no-op edit. Do not replace its manual decisions with a
      // competing complete cached result discovered by another tab.
      const boundToken=continuation||(canResume()&&(checkpoint.paused||checkpoint.completed.size>0)?checkpoint.resumeToken:null);
      if(boundToken)attempt.resumeToken=boundToken;
      const guardContinuation=()=>{if(boundToken&&!canResume(boundToken)){checkpoint=null;throw stale()}};
      guardContinuation();
      phase='cache';let cacheToken=null;
      // Probe the exact current key first, then the known predecessor
      // schemas. v4 used the verified audio context and pair flag, unlike v2.
      // Never scan the cache by video/track or loosen the native receipt.
      const predecessorInputs=boundToken?[]:[
        M.legacySequenceVersion?[M.legacySequenceVersion,...sourceFields,context,reviewEverything,verifiedPair,fingerprint]:null,
        M.legacyAdjacentVersion?[M.legacyAdjacentVersion,...sourceFields,context,reviewEverything,verifiedPair,fingerprint]:null,
        M.legacyEvidenceVersion?[M.legacyEvidenceVersion,...sourceFields,context,reviewEverything,verifiedPair,fingerprint]:null,
        M.legacyVersion?[M.legacyVersion,...sourceFields,legacyContext,reviewEverything,fingerprint]:null
      ].filter(Boolean);
      for(const inputs of [null,...predecessorInputs]){
        if(cacheAtStart!==cacheGeneration)break;
        const lookupKey=inputs?await M.digest(JSON.stringify(inputs)):key;if(!valid(epoch))throw Error('cancelled');
        if(cacheAtStart!==cacheGeneration)break;
        const stored=await cacheMessage('smart_merge_cache_get',{key:lookupKey,fingerprint,lang:catalog.language});
        if(!valid(epoch))throw Error('cancelled');await checkLive(epoch,left,right);
        if(cacheAtStart!==cacheGeneration)break;
        const token=C.token(stored?.clearToken)?stored.clearToken:null;if(token)cacheToken=token;
        if(boundToken){
          guardContinuation();
          // Obtain the current clear receipt for eventual complete-result
          // persistence, but never activate a complete cache over this plan.
          // A storage event can lag the response, so compare known tokens too.
          if(token&&C.token(checkpoint.cacheToken)&&checkpoint.cacheToken!==token){checkpoint=null;throw stale()}
          if(token)checkpoint.cacheToken=token;
          break;
        }
        let cached=cache.get(lookupKey);
        // A cross-tab clear receipt can reach us before its storage event.
        // Never revive an in-memory result with a different known token.
        if(cached&&(Date.now()-cached.created>C.ttl||token&&C.token(cached.cacheToken)&&cached.cacheToken!==token)){cache.delete(lookupKey);cached=null}
        if(cached){cached.rows=M.pruneCachedGaps(cached.rows,left.rows);checkCachedCoverage(cached);cached.cacheToken=token??cached.cacheToken;cached.label=label;cached.single=single;cached.legacy=lookupKey!==key;remember(cached);endNative();activate(cached,true);if(token&&stored.status==='miss')persist(cached);return}
        if(token&&allowed(stored)&&stored.entry?.key===lookupKey&&stored.entry.fingerprint===fingerprint&&stored.entry.result?.lang===catalog.language&&Number.isFinite(stored.entry.created)&&Date.now()-stored.entry.created<=C.ttl){
          cached=C.decode(stored.entry.result,{key:lookupKey,fingerprint,created:stored.entry.created,label,cacheToken:token,storageStatus:'saved locally',legacy:lookupKey!==key});
          if(cached){cached.rows=M.pruneCachedGaps(cached.rows,left.rows);checkCachedCoverage(cached);cached.single=single;remember(cached);endNative();activate(cached,true);return}
        }
        // Bad or expired newer entries do not hide an independently valid
        // earlier exact result. For a matching old receipt, explicit Clear
        // enables the user to request a new policy run.
      }
      if(cacheAtStart!==cacheGeneration)cacheToken=null;
      phase='alignment';
      // A trusted Retry/Review more gesture may continue successful batches
      // only with this exact source, revision, context, and model receipt.
      // A capped plan stays in this tab, never in the durable complete cache.
      guardContinuation();
      let progress;
      if(canResume())progress=checkpoint;
      else{
        checkpoint=null;const result=M.plan(left.rows,right?.rows,{verified:verifiedPair,language:catalog.language,glossary:glossaryText}),batches=M.batches(result.rows,reviewEverything,context.length);
        progress={key,revisions,generation:cacheAtStart,cacheToken,resumeToken:Symbol('review-window'),result,batches,completed:new Set(),reviewed:new Set(),chars:boundedReviewChars(result.rows),paused:false};
        if(cacheAtStart===cacheGeneration&&progress.chars<=checkpointLimit)checkpoint=progress;
      }
      const {result,batches,completed,reviewed}=progress;
      const rowById=new Map(result.rows.map(r=>[r.id,r])),evidenceById=new Map(result.rows.filter(r=>r.evidence).map(r=>[r.id,r]));
      // A no-op settings change must not silently buy another window after a
      // capped run. Only explicit Review more starts the next bounded window.
      const work=progress.paused&&!continuation?[]:pendingBatches(batches,result.rows,completed,at).slice(0,maxBatches);
      progress.paused=false;
      phase='AI review';for(let i=0;i<work.length;i++){
        if(!valid(epoch))throw Error('cancelled');
        await checkLive(epoch,left,right);guardContinuation();
        const index=work[i];
        // An optional manual decision made on a partial result is authoritative;
        // do not send or overwrite that row during a later review window.
        const batch=batches[index].filter(x=>!rowById.get(x.id)?.review?.resolved);
        if(!batch.length){completed.add(index);continue}
        status(`AI-assisted merge ${i+1}/${work.length}. Original captions remain active.`);
        const evidenceContext=M.batchContext(context,evidenceById,batch);const request=message('smart_merge',{fingerprint,language:catalog.language,context:evidenceContext.context,items:batch});nativeBusy=request;
        let response;try{response=await request}finally{if(nativeBusy===request)nativeBusy=null}
        if(!valid(epoch))throw Error('cancelled');await checkLive(epoch,left,right);guardContinuation();
        const before=batch.reduce((n,x)=>n+rowChars(rowById.get(x.id)),0);
        if(!allowed(response)||response.fingerprint!==fingerprint||!M.apply(result.rows,response.items,batch,evidenceContext.corroborated,catalog.language))throw Error(response?.status==='ok'?'invalid_response':response?.status||'invalid_response');
        completed.add(index);for(const x of batch){reviewed.add(x.id);const r=rowById.get(x.id);if(r.evidence?.notes)delete r.evidence.notes}
        // Once a provider decision is accepted, keep the lightweight intent
        // even if the bounded checkpoint was not saved or was cleared.
        // Retry must not silently pay for those captions again.
        attempt.resumeToken=progress.resumeToken;
        progress.chars+=batch.reduce((n,x)=>n+rowChars(rowById.get(x.id)),0)-before;
        if(checkpoint===progress&&progress.chars>checkpointLimit){progress.chars=boundedReviewChars(result.rows);if(progress.chars>checkpointLimit)checkpoint=null}
      }
      if(!valid(epoch))throw Error('cancelled');endNative();const limited=completed.size<batches.length,coverage=coverageInfo(progress);progress.paused=limited;
      if(!limited||cacheAtStart!==cacheGeneration){if(checkpoint===progress)checkpoint=null}
      if(!limited||checkpoint!==progress)for(const r of result.rows)delete r.evidence;
      const keep=cacheAtStart===cacheGeneration,saved={single,verifiedPair,alignmentCoverage:result.alignmentCoverage,key,fingerprint,created:Date.now(),cacheToken:keep?cacheToken:null,rows:result.rows,lang:catalog.language,label,limited,coverage,lowConfidence:!!right&&!result.align.confident,storageStatus:keep?(cacheToken?'':'session cache only'):'cache cleared'};
      phase='display';remember(saved,keep&&!limited);activate(saved,false);if(keep)persist(saved);
    }
    function updateCoverage(force=false){
      if(!coverageNote)return;
      const c=active?.coverage,hidden=!c||!active.limited;if(coverageNote.hidden!==hidden)coverageNote.hidden=hidden;if(hidden){lastCoverage=null;return}
      const s=getState(),start=s.displayStart,end=s.displayEnd;
      const sameIndex=lastCoverage?.coverage===c&&lastCoverage.rows===active.rows;
      if(!force&&sameIndex&&lastCoverage.start===start&&lastCoverage.end===end)return;
      const index=sameIndex?lastCoverage.index:buildCoverageIndex(active.rows,c);
      lastCoverage={coverage:c,rows:active.rows,start,end,index};const text=displayedCoverage(active.rows,c,start,end,index);
      if(coverageNote.textContent!==text)coverageNote.textContent=text;
    }
    function downloadSrt(){
      const saved=active;
      if(!saved||!valid(generation)||saved.selectionIdentity!==selectionIdentity())return;
      let url,link;
      try{
        const body=M.serializeSrt(M.materialize(saved.rows));
        url=URL.createObjectURL(new Blob([body],{type:'application/x-subrip;charset=utf-8'}));
        link=el('a');link.href=url;link.download=M.srtFilename(catalog?.title,consent.id,saved.lang,saved.limited);link.hidden=true;
        document.body.append(link);link.click();
      }catch{status('Could not download Smart Merge SRT. The active captions are unchanged.',true)}
      finally{link?.remove();if(url)setTimeout(()=>URL.revokeObjectURL(url),1000)}
    }
    function showActive(saved,cached){
      download.title=saved.limited?'Download current SRT (partial AI review; unreviewed original cues retained)':'Download the active Smart Merge SRT (local file, no AI requests)';
      const c=saved.coverage,canContinue=!!(saved.limited&&checkpoint?.result.rows===saved.rows&&checkpoint.paused);
      more.hidden=!canContinue;
      status((cached?'Cached Smart Merge reused: ':'Smart Merge active: ')+saved.label+(saved.single?' · single-track suggestions only; original words kept automatically':'')+(saved.lowConfidence?' · timing uncertain, only locally verified gaps filled':'')+alignmentStatus(saved,cached)+(c?(c.eligible.size?` · AI reviewed ${c.reviewed.size}/${c.eligible.size} eligible cues`:' · No eligible cues queued for AI review'):'')+(c?.manual?` · ${c.manual} optional manual decisions`:'')+(saved.limited?` · AI review cap reached; ${c?.pending??0} eligible cues pending`+(canContinue?' · continue only on request':' · progress cannot be resumed'): '')+(saved.notCached?' · track exceeds session cache limit':'')+(saved.storageStatus?' · '+saved.storageStatus:'')+(saved.legacy?' · earlier conservative result':'')+' · Switch to Original anytime.');updateCoverage(true);
    }
    function activate(saved,cached){lastCoverage=null;active=saved;saved.cachedReuse=cached;saved.selectionIdentity=selectionIdentity();install(M.materialize(saved.rows),saved.lang,saved.key);box.hidden=true;row.hidden=false;change.hidden=false;retry.hidden=true;showActive(saved,cached);updateReview()}
    function updateReview(){if(!active)return;reviewButton.hidden=!active.rows.some(r=>r.review);if(!review.hidden)drawReview()}
    function drawReview(){
      const at=getState().captionTime;const matches=Number.isFinite(at)?active?.rows.filter(r=>r.start<=at+.001&&r.end>at+.001)||[]:[];
      // Multiple overlapping source cues cannot be attributed to one current
      // displayed caption reliably. Never show an alternative for the wrong row.
      const r=matches.length===1&&matches[0].review?matches[0]:null;
      reviewChoices.replaceChildren();reviewActions.hidden=!r;reviewEdit.hidden=!r;
      if(!r){review.dataset.id='';reviewEdit.value='';reviewStatus.textContent='';reviewText.textContent='No alternative for the current caption. Switch CC mode to Original at any time.';return}
      drawCandidate(r);
    }
    function drawCandidate(r){reviewChoices.replaceChildren();const candidates=[['Primary',r.primary?.text],['Supporting',r.support],['AI proposal',r.review?.proposal]];choice=r.review.resolved?r.text:r.primary?.text||r.text;
      reviewText.textContent=r.review.reason||'Uncertain difference: the primary is retained until you decide. Listen to the video before choosing.';
      const unique=new Set();for(const [label,text] of candidates){if(!text||unique.has(text))continue;unique.add(text);const button=el('button','sm-merge-candidate',label+': '+text);button.type='button';button.addEventListener('click',e=>{if(!e.isTrusted)return;choice=text;reviewEdit.value=text;for(const b of reviewChoices.children)b.setAttribute('aria-pressed',String(b===button))});reviewChoices.append(button)}
      reviewEdit.value=choice;reviewStatus.textContent=r.review.resolved?'Review choice saved for this cached result.':'';review.dataset.id=String(r.id);
    }
    function decide(keep){if(!active)return;const r=active.rows.find(x=>String(x.id)===review.dataset.id);if(!r?.review)return;const text=keep?r.primary?.text||r.text:reviewEdit.value.trim();if(!text||!M.nativeText(text,4000))return;const growth=text.length-r.text.length,start=r.start,end=r.end;M.setRowText(r,text);if(r.start!==start||r.end!==end)lastCoverage=null;r.review.resolved=true;active.characters+=growth;if(checkpoint?.result.rows===active.rows){checkpoint.chars+=growth;if(checkpoint.chars>checkpointLimit){checkpoint.chars=boundedReviewChars(checkpoint.result.rows);if(checkpoint.chars>checkpointLimit)checkpoint=null}}if(active.coverage&&active.coverage.eligible.has(r.id)&&!active.coverage.reviewed.has(r.id)){const c=active.coverage;const manual=active.rows.filter(x=>c.eligible.has(x.id)&&!c.reviewed.has(x.id)&&x.review?.resolved).length;c.manual=manual;c.pending=c.eligible.size-c.reviewed.size-manual}if(active.characters>2*1024*1024){cache.delete(active.key);active.notCached=true}else{let total=[...cache.values()].reduce((n,x)=>n+x.characters,0);while(total>2*1024*1024&&cache.size){const oldest=cache.keys().next().value;total-=cache.get(oldest).characters;cache.delete(oldest)}}install(M.materialize(active.rows),active.lang,active.key);updateReview();showActive(active,active.cachedReuse);persist(active)}
    function build(){
      const controls=select('CC mode',[['original','Original'],['merge','Smart Merge (AI sends text)']]);mode=controls.select;mode.title='Smart Merge sends selected subtitle text and current-video context to your existing configured AI provider. It may incur charges.';
      box=el('div','sm-merge-config');box.id='subtitle-mine-merge-config';box.hidden=true;row=el('div','sm-merge-status');row.hidden=true;note=el('span','sm-merge-note');note.setAttribute('role','status');change=el('button','','Change');change.type='button';change.title='Change Smart Merge tracks and show review details';change.setAttribute('aria-controls',box.id);change.setAttribute('aria-expanded','false');const modeControl=el('div','sm-merge-mode-controls');download=el('button','','Download SRT');download.type='button';download.hidden=true;modeControl.append(change,download);reviewButton=el('button','','Compare current caption');reviewButton.type='button';reviewButton.title='Optional: compare a caption with an alternative. Original is kept automatically.';retry=el('button','','Retry');more=el('button','','Review more (AI)');more.type='button';more.title='Review up to 64 additional unreviewed subtitle batches. May incur API charges.';coverageNote=el('small','sm-merge-coverage');change.hidden=reviewButton.hidden=retry.hidden=more.hidden=coverageNote.hidden=true;dismissStatus=el('button','sm-merge-dismiss','Hide status');dismissStatus.type='button';dismissStatus.title='Hide this completed warning; open Change to see details again';dismissStatus.hidden=true;row.append(note,dismissStatus,retry,more,coverageNote);
      const fields=el('div','sm-merge-fields'),p=select('Primary track'),s=select('Supporting track');primary=p.select;support=s.select;support.title='Single-track review sends eligible German/English captions to AI for optional one-letter typo suggestions. It has no supporting track to verify word changes; original words stay unless you accept a suggestion.';
      const upload=(which)=>{let intent=null;const input=el('input');input.type='file';input.accept='.srt,.vtt';input.hidden=true;const button=el('button','','Upload '+which);button.type='button';button.title='Choose an SRT/VTT in the current audio/caption language';input.addEventListener('cancel',()=>{intent=null});button.addEventListener('click',e=>{if(e.isTrusted&&consent&&catalog){intent=consent;input.click()}});input.addEventListener('change',async e=>{
        const start=intent;intent=null;if(!start||start!==consent||!catalog)return;const file=input.files?.[0];if(!file)return;
        try{if(file.size>8*1024*1024)throw Error('file_too_large');const body=await file.text(),rows=M.parseUpload(body,file.name),hash=await M.digest(body);if(start!==consent)return;const key='upload:'+which;uploads.set(key,{key,name:file.name.slice(0,120),label:file.name.slice(0,120),lang:catalog.language,rows,hash});populate(catalog);(which==='primary'?primary:support).value=key;scheduleSelectionChanged()}catch{status('Could not read the SRT/VTT file. Check its format and timestamps.',true)}finally{input.value=''}
      });return [button,input]};fields.append(p.wrap,...upload('primary'),s.wrap,...upload('support'));
      const details=el('details','sm-merge-context'),summary=el('summary','','Context & review options');contextInfo=el('p','sm-merge-context-info');title=el('input');title.type='text';title.maxLength=250;title.setAttribute('aria-label','Video title');glossary=el('textarea');glossary.maxLength=650;glossary.rows=2;glossary.setAttribute('aria-label','Video glossary');glossary.placeholder='Optional names / glossary; verified alias: Rob Hol => Rob Hall';reviewAll=el('input');reviewAll.type='checkbox';const allLabel=el('label','sm-merge-review-all');allLabel.append(reviewAll,el('span','','Review all captions for typos (more AI requests)'));const clear=el('button','','Clear cached smart subtitles'),cacheNote=el('small','sm-merge-cache-note');clear.type='button';
      clear.addEventListener('click',async e=>{if(!e.isTrusted)return;forgetCache();clear.disabled=true;const answer=await cacheMessage('smart_merge_cache_clear');clear.disabled=false;cacheNote.textContent=allowed(answer)?'Saved Smart Merge captions cleared. Current playback is unchanged.':'Session cache cleared; saved cache could not be cleared. Retry.';if(active)showActive(active,active.cachedReuse)});
      const grid=el('div','sm-merge-context-grid'),titleLabel=el('label','sm-merge-input','Video title'),glossaryLabel=el('label','sm-merge-input','Optional glossary');titleLabel.append(title);glossaryLabel.append(glossary);grid.append(titleLabel,glossaryLabel);const cacheRow=el('div','sm-merge-cache-row');cacheRow.append(el('small','','Saved locally for up to 30 days. Changing video, sources or AI settings invalidates reuse.'),clear);details.append(summary,contextInfo,grid,allLabel,cacheRow,cacheNote);
      details.append(reviewButton);box.append(fields,details,el('small','sm-merge-disclosure','Uses your configured AI Tools provider. Sends subtitle text and context only; original captions remain active.'));
      review=el('div','sm-merge-review');review.hidden=true;reviewText=el('p');reviewChoices=el('div','sm-merge-review-choices');reviewEdit=el('textarea');reviewEdit.rows=2;reviewEdit.setAttribute('aria-label','Edit merged caption');reviewStatus=el('span','sm-merge-note');const actions=el('div','sm-merge-actions'),accept=el('button','','Accept selected or edited'),keep=el('button','','Keep original'),close=el('button','','Close'),listen=el('button','','Replay region');actions.append(listen,accept,keep);reviewActions=actions;review.append(reviewText,reviewChoices,reviewEdit,actions,reviewStatus,close);
      mode.addEventListener('change',e=>{if(!e.isTrusted){mode.value=consent?'merge':'original';return}if(mode.value==='original'){invalidate(undefined,true);return}const s=getState();if(!s.valid||!s.raw?.length){mode.value='original';row.hidden=false;status('Enable captions and wait for the original track, then select Smart Merge.',true);return}
        consent={id:s.id,video:s.video,sourceKey:s.sourceKey,lang:s.lang,raw:s.raw,rawText:s.rawText,audioProof:s.audioProof};firstAudioKey=null;catalog=null;uploads.clear();title.value='';glossary.value='';reviewAll.checked=false;details.open=false;schedule(true)});
      for(const field of [primary,support,title,glossary,reviewAll])field.addEventListener('change',e=>{if(e.isTrusted&&consent)scheduleSelectionChanged()});
      download.addEventListener('click',e=>{if(e.isTrusted)downloadSrt()});
      change.addEventListener('click',e=>{if(e.isTrusted){box.hidden=!box.hidden;syncStatusVisibility()}});dismissStatus.addEventListener('click',e=>{if(e.isTrusted&&canDismissStatus(active,!box.hidden,note.classList.contains('sm-error'))){active.statusDismissed=true;syncStatusVisibility();change.focus()}});retry.addEventListener('click',e=>{if(e.isTrusted&&consent&&!retry.hidden)schedule(!catalog,retryIntent)});more.addEventListener('click',e=>{if(e.isTrusted&&consent&&active?.limited&&checkpoint?.result.rows===active.rows&&checkpoint.paused)schedule(false,checkpoint.resumeToken)});reviewButton.addEventListener('click',e=>{if(e.isTrusted&&active){review.hidden=!review.hidden;if(!review.hidden)drawReview()}});listen.addEventListener('click',e=>{if(e.isTrusted&&active){const r=active.rows.find(x=>String(x.id)===review.dataset.id);if(r)seek?.(r.start)}});accept.addEventListener('click',e=>{if(e.isTrusted)decide(false)});keep.addEventListener('click',e=>{if(e.isTrusted)decide(true)});close.addEventListener('click',e=>{if(e.isTrusted)review.hidden=true});
      return {control:controls.wrap,actions:modeControl,box,row,review};
    }
    return {build,invalidate,updateCoverage};
  }
  globalThis.SubtitleMineSmartMergeUI={create,errorMessage,verifiedOriginalTrack,defaultTracks,pendingBatches,coverageInfo,buildCoverageIndex,displayedCoverage,matchesCheckpoint,collapseStatus,canDismissStatus,alignmentStatus,boundedReviewChars};
})();
