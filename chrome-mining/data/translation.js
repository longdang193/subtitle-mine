(() => {
  const languageOptions = [
    ['en','English'],['de','German'],['vi','Vietnamese'],['es','Spanish'],['fr','French'],
    ['it','Italian'],['pt','Portuguese'],['nl','Dutch'],['ja','Japanese'],['ko','Korean'],
    ['zh','Chinese'],['ru','Russian'],['pl','Polish'],['ar','Arabic'],['tr','Turkish']
  ];
  const languages=new Set(languageOptions.map(([code])=>code));
  const modes=new Set(['off','auto','site','local','online']);
  function code(value){
    const base=typeof value==='string'?value.toLowerCase().split('-')[0]:'';
    return languages.has(base)?base:'';
  }
  function settings(value){
    return {mode:modes.has(value?.mode)?value.mode:'off',target:code(value?.target)||'en',source:code(value?.source)||''};
  }
  function validOnline(p){
    return p&&Object.keys(p).length===4&&p.type==='translate'&&languages.has(p.source)&&languages.has(p.target)&&
      p.source!==p.target&&Array.isArray(p.texts)&&p.texts.length>=1&&p.texts.length<=8&&
      p.texts.every(t=>typeof t==='string'&&t.trim()&&t.length<=2000&&!t.includes('\0'))&&
      p.texts.reduce((n,t)=>n+t.length,0)<=6000;
  }
  function batch(cues,index,has){
    const rows=[],first=cues[index];let size=0;
    for(const cue of cues.slice(index,index+8)){
      const text=cue.text;
      if(cue.start-first.start>35||!text||text.length>2000||cue.nativeOnly||size+text.length>6000)break;
      if(has(text)||rows.includes(text))continue;
      rows.push(text);size+=text.length;
    }
    return rows;
  }
  const endIndex=new WeakMap();
  function aligned(rows,cue){
    if(!cue||!Number.isFinite(cue.start)||!Number.isFinite(cue.end)||cue.end<=cue.start||!rows?.length)return '';
    // Search near the cue by start time; caption parsers provide ordered rows.
    let ends=endIndex.get(rows);
    if(!ends){let last=-Infinity;ends=rows.map(row=>last=Math.max(last,row.end));endIndex.set(rows,ends)}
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
    const result=parts.join(' ');
    return coverage>=duration*.25&&result.length<=4000?result:'';
  }
  // One translator object per tab/pair and an in-memory bounded LRU. The
  // caller serializes work so fast playback never queues an entire episode.
  function localEngine(getAPI=()=>globalThis.Translator){
    let instance=null,pair='',generation=0;
    const cache=new Map();
    function dispose(){
      generation++;try{instance?.destroy()}catch{}
      instance=null;pair='';
    }
    function cached(source,target,text){
      const key=JSON.stringify([source,target,text]);
      if(!cache.has(key))return null;
      const value=cache.get(key);cache.delete(key);cache.set(key,value);return value;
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
        if(cache.size>256)cache.delete(cache.keys().next().value);
        return {state:'ok',text:result};
      }catch(error){
        return {state:error?.name==='NotAllowedError'?'prepare':error?.name==='NotSupportedError'?'unavailable':'error'};
      }
    }
    return {run,cached,dispose,peek:(source,target,text)=>cache.get(JSON.stringify([source,target,text]))??null};
  }
  globalThis.SubtitleMineTranslation={languageOptions,code,settings,validOnline,batch,aligned,localEngine};
})();
