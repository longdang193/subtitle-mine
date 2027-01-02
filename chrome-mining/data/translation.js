(() => {
  const languageOptions = [
    ['en','English'],['de','German'],['vi','Vietnamese'],['es','Spanish'],['fr','French'],
    ['it','Italian'],['pt','Portuguese'],['nl','Dutch'],['ja','Japanese'],['ko','Korean'],
    ['zh','Chinese'],['ru','Russian'],['pl','Polish'],['ar','Arabic'],['tr','Turkish']
  ];
  const languages=new Set(languageOptions.map(([code])=>code));
  const modes=new Set(['off','auto','site','local','online']);
  const fixedOrigins=new Map([['online','Online AI'],['local','Local AI'],['site','Site captions']]);
  // In mixed/auto mode the source can vary per cue. A matching fixed-mode
  // label only repeats the visible Translation selector. Keep unexpected
  // provenance labels visible rather than concealing a different source.
  const showOriginBadge=(mode,label)=>!!label&&fixedOrigins.get(mode)!==label;
  function code(value){
    const base=typeof value==='string'?value.toLowerCase().split('-')[0]:'';
    return languages.has(base)?base:'';
  }
  function settings(value){
    return {mode:modes.has(value?.mode)?value.mode:'off',target:code(value?.target)||'en',source:code(value?.source)||''};
  }
  const legacyMaxTexts=8,maxOnlineTexts=32;
  const negotiatedMaxTexts=answer=>answer?.status==='ok'&&answer.translationProtocol===2&&Number.isInteger(answer.maxTexts)&&answer.maxTexts>=legacyMaxTexts&&answer.maxTexts<=maxOnlineTexts?answer.maxTexts:legacyMaxTexts;
  function validOnline(p,maxTexts=maxOnlineTexts){
    return p&&Object.keys(p).length===4&&p.type==='translate'&&languages.has(p.source)&&languages.has(p.target)&&
      p.source!==p.target&&Array.isArray(p.texts)&&p.texts.length>=1&&p.texts.length<=maxTexts&&
      p.texts.every(t=>typeof t==='string'&&t.trim()&&t.length<=2000&&!t.includes('\0'))&&
      p.texts.reduce((n,t)=>n+t.length,0)<=6000;
  }
  const onlineErrors=new Map([
    ['busy','AI Tools is translating another batch.'],['not_running','Start or reload AI Tools.'],
    ['bridge_missing','Enable or repair the AI Tools Chrome bridge.'],['rejected','Update AI Tools to support online translation.'],
    ['invalid','Update AI Tools to support online translation.'],['invalid_context','Video context changed. Reload the page if retry fails.'],
    ['unauthorized','Repair the AI Tools Chrome bridge authorization.'],['disabled','Online AI is disabled in extension settings.'],
    ['cancelled','Online translation was cancelled in AI Tools.'],['provider_unavailable','Check the AI Tools provider settings and connection.'],
    ['provider_auth','The AI provider rejected authorization. Check the API key or account access.'],
    ['provider_rejected','The AI provider rejected the request. Check the configured model and settings.'],
    ['provider_model','The AI provider could not find the configured endpoint or model.'],
    ['provider_server_error','The AI provider is temporarily unavailable. Retry later.'],
    ['provider_error','The AI provider returned an HTTP error. Check the provider connection.'],
    ['provider_refused','The AI provider refused this translation.'],['rate_limited','Provider rate limit reached.'],
    ['timeout','Online translation timed out.'],['response_too_large','Online translation response was too large.'],
    ['invalid_response','The AI provider returned an unusable response. Retry the current caption.'],
    ['empty_response','The AI provider returned no translated text. Retry the current caption.'],
    ['response_truncated','The AI translation was truncated. Retry the current caption.'],
    ['invalid_json','The AI did not return valid translation JSON. Retry the current caption.'],
    ['translation_count_mismatch','The AI returned the wrong number of translations. Retry the current caption.'],
    ['invalid_translation','The AI returned an empty or invalid translation. Retry the current caption.'],
    ['unavailable','Online translation unavailable.']
  ]);
  const singleRetry=new Set(['response_too_large','invalid_response','empty_response','response_truncated','invalid_json','translation_count_mismatch','invalid_translation']);
  const onlineErrorMessage=status=>onlineErrors.get(status)||'Online translation failed.';
  const retrySingleCaption=status=>singleRetry.has(status);
  // Keep the fill target fixed until the batch window is complete. A moving
  // target continually creates tiny requests at the far edge. While playing,
  // keep a three-minute rolling reserve, but limit paused playback to one
  // minute. Dense tracks have a separate row bound. Requests remain serial.
  const lookaheadSeconds=180,pausedSeconds=60,lookaheadRows=384;
  function refillWindow(){
    let context=null,seek=null,target=null,endIndex=null,lastClock=null,paused=null;
    function reset(){context=null;seek=null;target=null;endIndex=null;lastClock=null;paused=null}
    function pending(s,key,has,eligible){
      const current=s.cue;if(!current)return [];
      if(s.fragment)return eligible(current)&&!has(current)?[current]:[];
      if(s.video?.seeking)return [];
      const clock=Number.isFinite(s.video?.currentTime)?s.video.currentTime:current.start;
      const isPaused=!!s.video?.paused;
      const horizon=isPaused?pausedSeconds:lookaheadSeconds,lowWater=horizon/2;
      const changed=context!==key||seek!==s.seekGeneration||paused!==isPaused||lastClock!==null&&clock<lastClock-1;
      if(changed||target!==null&&clock>target){target=null;endIndex=null}
      context=key;seek=s.seekGeneration;lastClock=clock;paused=isPaused;
      const end=Math.min(s.cues.length,s.active+lookaheadRows);
      let first=-1;for(let i=s.active;i<end;i++){
        const cue=s.cues[i];if(i>s.active&&cue.start>clock+horizon)break;
        if(eligible(cue)&&!has(cue)){first=i;break}
      }
      if(first<0){target=null;endIndex=null;return []}
      const start=s.cues[first].start;
      if(target===null){
        if(first!==s.active&&(start>clock+lowWater||first-s.active>=lookaheadRows/2))return [];
        target=clock+horizon;endIndex=end;
      }
      const out=[];for(let i=s.active;i<Math.min(end,endIndex);i++){
        const cue=s.cues[i];if(i>s.active&&cue.start>target)break;
        if(eligible(cue)&&!has(cue))out.push(cue);
      }
      if(!out.length){target=null;endIndex=null}
      return out;
    }
    return {pending,reset};
  }
  const onlineEligible=cue=>!!cue?.text?.trim()&&cue.text.length<=2000&&!cue.text.includes('\0')&&!cue.nativeOnly;
  function batch(candidates,has,maxTexts=legacyMaxTexts){
    const rows=[];let size=0;
    for(const cue of candidates){
      if(!onlineEligible(cue)||has(cue.text)||rows.includes(cue.text))continue;
      if(size+cue.text.length>6000||rows.length>=maxTexts)break;
      rows.push(cue.text);size+=cue.text.length;
    }
    return rows;
  }
  // Parsed site tracks are immutable and replaced as a unit. Cache interval
  // alignments once for the subtitle, sentence panel and transcript search.
  // The track owns a weakly referenced, bounded FIFO; large translations
  // cannot accumulate an extra episode-sized copy on repeated searches.
  const endIndex=new WeakMap();
  const alignmentLimit=4096, alignmentCharacters=512*1024;
  // scanSize is the size of the full transcript search, or zero for playback.
  function aligned(rows,cue,scanSize=0){
    if(!cue||!Number.isFinite(cue.start)||!Number.isFinite(cue.end)||cue.end<=cue.start||!rows?.length)return '';
    // Search near the cue by start time; caption parsers provide ordered rows.
    let index=endIndex.get(rows);
    if(!index){
      let last=-Infinity;
      index={ends:rows.map(row=>last=Math.max(last,row.end)),values:new Map(),characters:0};
      endIndex.set(rows,index);
    }
    const {ends,values}=index;
    // Oversized scans cannot fit. Bypass the result cache entirely, including
    // key allocation, but still reuse the interval index for fast lookup.
    const cacheResults=scanSize<=alignmentLimit,key=cacheResults?cue.start+':'+cue.end:null;
    if(cacheResults&&values.has(key))return values.get(key);
    let lo=0,hi=rows.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(ends[mid]<=cue.start)lo=mid+1;else hi=mid}
    const first=lo;
    const parts=[], duration=cue.end-cue.start;
    let coverage=0;
    for(let i=first;i<rows.length&&rows[i].start<cue.end;i++){
      const row=rows[i],overlap=Math.min(cue.end,row.end)-Math.max(cue.start,row.start);
      if(overlap<=Math.min(.045,duration/10)||typeof row.text!=='string')continue;
      coverage+=overlap;const text=row.text.replace(/\s+/gu,' ').trim();
      if(text&&parts.at(-1)!==text)parts.push(text);
    }
    const result=parts.join(' '),value=coverage>=duration*.25&&result.length<=4000?result:'';
    // Full-transcript scans may fill unused capacity, but must not evict
    // earlier or playback entries. A scan larger than either budget would
    // otherwise repeatedly miss and churn the entire cache on every keypress.
    if(!cacheResults||scanSize&&(values.size>=alignmentLimit||index.characters+value.length>alignmentCharacters))return value;
    while(values.size>=alignmentLimit||index.characters+value.length>alignmentCharacters){
      const oldest=values.keys().next().value;index.characters-=values.get(oldest).length;values.delete(oldest);
    }
    values.set(key,value);index.characters+=value.length;
    return value;
  }
  // Keep longer replay/seek history without retaining an entire episode or
  // persisting online captions to disk. Bound both entries and UTF-16 units.
  function resultCache(){
    const entries=new Map();let characters=0;
    function peek(key){return entries.get(key)}
    function get(key){
      const value=peek(key);
      if(value!==undefined){entries.delete(key);entries.set(key,value)}
      return value;
    }
    function set(key,value){
      if(entries.has(key)){characters-=key.length+entries.get(key).length;entries.delete(key)}
      entries.set(key,value);characters+=key.length+value.length;
      while(entries.size>2048||characters>2*1024*1024){
        const oldest=entries.keys().next().value;
        characters-=oldest.length+entries.get(oldest).length;entries.delete(oldest);
      }
    }
    return {get,peek,set};
  }
  // One translator object per tab/pair and an in-memory bounded LRU. The
  // caller serializes work so fast playback never queues an entire episode.
  function localEngine(getAPI=()=>globalThis.Translator){
    let instance=null,pair='',generation=0;
    const cache=resultCache();
    function dispose(){
      generation++;try{instance?.destroy()}catch{}
      instance=null;pair='';
    }
    function cached(source,target,text){
      const key=JSON.stringify([source,target,text]);
      return cache.get(key)??null;
    }
    async function run(source,target,text,{allowDownload=false,progress=()=>{}}={}){
      source=code(source);target=code(target);
      if(!source||!target)return {state:'source'};
      if(source===target)return {state:'same'};
      if(typeof text!=='string'||!text.trim()||text.length>4000)return {state:'unavailable'};
      const saved=cached(source,target,text);
      if(saved!==null)return {state:'ok',text:saved};
      const api=getAPI();if(!api?.availability||!api?.create)return {state:'unavailable'};
      const next=source+'>'+target,options={sourceLanguage:source,targetLanguage:target};
      try{
        if(pair!==next)dispose();
        const epoch=generation;
        if(!instance){
          const available=await api.availability(options);
          if(epoch!==generation)return {state:'cancelled'};
          if(available==='unavailable')return {state:'unavailable'};
          if(available!=='available'&&!allowDownload)return {state:'prepare'};
          const created=await api.create({...options,monitor(m){m.addEventListener('downloadprogress',e=>{
            if(epoch===generation)progress(Math.max(0,Math.min(1,e.loaded)));
          })}});
          if(epoch!==generation){created.destroy?.();return {state:'cancelled'}}
          instance=created;pair=next;
        }
        const translated=await instance.translate(text);
        if(epoch!==generation)return {state:'cancelled'};
        if(typeof translated!=='string'||!translated.trim()||translated.length>8000)return {state:'error'};
        const result=translated.trim(),key=JSON.stringify([source,target,text]);
        cache.set(key,result);
        return {state:'ok',text:result};
      }catch(error){
        return {state:error?.name==='NotAllowedError'?'prepare':error?.name==='NotSupportedError'?'unavailable':'error'};
      }
    }
    return {run,cached,dispose,peek:(source,target,text)=>cache.peek(JSON.stringify([source,target,text]))??null};
  }
  globalThis.SubtitleMineTranslation={languageOptions,code,settings,validOnline,negotiatedMaxTexts,legacyMaxTexts,batch,onlineEligible,refillWindow,resultCache,aligned,localEngine,onlineErrorMessage,retrySingleCaption,showOriginBadge};
})();
