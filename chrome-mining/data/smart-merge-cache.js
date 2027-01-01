// Versioned local Smart Merge result cache. Only resulting cues + the small
// unresolved/reviewed plan are retained, never raw tracks, filenames, URLs,
// provider configuration, title/glossary or credentials.
(() => {
  const M=SubtitleMineSmartMerge,storageKey='subtitleMineSmartMergeCacheV1',version=1,ttl=30*24*60*60*1000,maxEntries=6,maxBytes=3*1024*1024,maxRows=40000;
  const fingerprint=x=>typeof x==='string'&&/^[0-9a-f]{32}$/.test(x),key=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x),token=x=>typeof x==='string'&&/^(?:0|[a-z0-9-]{8,100})$/i.test(x);
  const bytes=x=>new TextEncoder().encode(JSON.stringify(x)).length;
  const plain=(x,fields)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===fields.length&&fields.every(f=>Object.hasOwn(x,f));
  const time=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=7*24*3600;
  const text=(x,max=4000)=>M.nativeText(x,max)&&!!x.trim();
  function words(value){
    if(value===null)return null;if(!Array.isArray(value)||!value.length||value.length>4000)return undefined;
    let last=-Infinity;for(const w of value){if(!plain(w,['text','time'])||!text(w.text)||!time(w.time)||w.time<last)return undefined;last=w.time}
    return value;
  }
  function copyWords(value){if(value==null||Array.isArray(value)&&!value.length)return null;if(!Array.isArray(value)||value.length>4000)return undefined;const mapped=value.map(w=>({text:w?.text,time:w?.time}));return words(mapped)===undefined?undefined:mapped}
  function encode(saved){
    if(!saved||!key(saved.key)||!fingerprint(saved.fingerprint)||!M.supported.has(saved.lang)||!Array.isArray(saved.rows)||!saved.rows.length||saved.rows.length>maxRows||saved.limited)return null;
    const rows=[];for(const r of saved.rows){
      const rendered=M.materialize([r])[0];if(!rendered)return null;
      const timed=copyWords(rendered.words),originalTimed=r.review&&r.primary?copyWords(r.primary.words):null;if(timed===undefined||originalTimed===undefined)return null;
      const review=r.review?{primary:r.primary?{text:r.primary.text,words:originalTimed}:null,support:r.support||'',proposal:r.review.proposal||'',reason:r.review.reason||'',resolved:!!r.review.resolved}:null;
      if(review&&r.reason==='source-expansion'&&r.primary&&r.supportRow){
        const supportWords=copyWords(r.supportRow.words);if(supportWords===undefined)return null;
        review.timing={primaryStart:r.primary.start,primaryEnd:r.primary.end,supportStart:r.supportRow.start,supportEnd:r.supportRow.end,supportWords};
      }
      rows.push({id:r.id,start:rendered.start,end:rendered.end,text:rendered.text,words:timed,review});
    }
    const result={lang:saved.lang,lowConfidence:!!saved.lowConfidence,rows,...(saved.alignmentCoverage!=null?{alignmentCoverage:{...saved.alignmentCoverage}}:{})};return validResult(result)?result:null;
  }
  // Add only optional bounded scalar diagnostics; the old three-field cache
  // schema remains valid and has unknown (not zero) alignment coverage.
  function validAlignmentCoverage(value,ids){
    if(!plain(value,['primaryCues','skippedBlocks','skippedPrimary','ambiguousPrimary'])||!Object.values(value).every(Number.isSafeInteger))return false;
    const {primaryCues,skippedBlocks,skippedPrimary,ambiguousPrimary}=value;
    if(primaryCues<1||primaryCues>20000||primaryCues>ids.size||skippedBlocks<0||skippedPrimary<0||ambiguousPrimary<0||skippedBlocks>skippedPrimary||(!skippedBlocks)!==(!skippedPrimary)||skippedPrimary+ambiguousPrimary>primaryCues)return false;
    // Primary IDs occupy the complete prefix before support-only gap IDs.
    for(let i=0;i<primaryCues;i++)if(!ids.has(i))return false;
    return true;
  }
  function validResult(result){
    const fields=['lang','lowConfidence','rows'];
    if(!(plain(result,fields)||plain(result,[...fields,'alignmentCoverage']))||!M.supported.has(result.lang)||typeof result.lowConfidence!=='boolean'||!Array.isArray(result.rows)||!result.rows.length||result.rows.length>maxRows)return false;
    let last=-Infinity,extentEnd=-Infinity,expansionEnd=-Infinity,chars=0;const ids=new Set();
    for(const r of result.rows){
      if(!plain(r,['id','start','end','text','words','review'])||!Number.isInteger(r.id)||r.id<0||r.id>=40000||ids.has(r.id)||!time(r.start)||!time(r.end)||r.start<last||r.end<=r.start||!text(r.text)||words(r.words)===undefined)return false;
      last=r.start;ids.add(r.id);chars+=r.text.length;
      let cueStart=r.start,cueEnd=r.end,isExpansion=false;const v=r.review;if(v!==null){
        const base=['primary','support','proposal','reason','resolved'],timing=v?.timing;
        if(!(plain(v,base)||plain(v,[...base,'timing']))||typeof v.resolved!=='boolean'||!M.nativeText(v.support,4000)||!M.nativeText(v.proposal,1200)||!M.nativeText(v.reason,300)||v.primary!==null&&(!plain(v.primary,['text','words'])||!text(v.primary.text)||words(v.primary.words)===undefined))return false;
        if(!v.resolved&&(!v.primary||r.text!==v.primary.text))return false;
        if(Object.hasOwn(v,'timing')){
          if(!v.primary||!text(v.support,1200)||!plain(timing,['primaryStart','primaryEnd','supportStart','supportEnd','supportWords'])||![timing.primaryStart,timing.primaryEnd,timing.supportStart,timing.supportEnd].every(time)||timing.primaryEnd<=timing.primaryStart||timing.supportEnd<=timing.supportStart||words(timing.supportWords)===undefined)return false;
          const gap=timing.primaryStart-timing.supportEnd,overlap=Math.min(timing.primaryEnd,timing.supportEnd)-Math.max(timing.primaryStart,timing.supportStart);
          const duration=timing.supportEnd-timing.supportStart,primaryDuration=timing.primaryEnd-timing.primaryStart;
          const sameSpan=Math.abs(timing.primaryStart-timing.supportStart)<=.2&&Math.abs(timing.primaryEnd-timing.supportEnd)<=.2&&overlap>=.9*Math.max(duration,primaryDuration);
          if(!sameSpan&&(gap<0||gap>.25)||duration>6||primaryDuration>6||duration>3*primaryDuration)return false;
          const useSupport=r.text===v.support;if(r.start!==(useSupport?timing.supportStart:timing.primaryStart)||r.end!==(useSupport?timing.supportEnd:timing.primaryEnd))return false;
          cueStart=Math.min(timing.primaryStart,timing.supportStart);cueEnd=Math.max(timing.primaryEnd,timing.supportEnd);isExpansion=true;
        }
        chars+=v.support.length+v.proposal.length+(v.primary?.text.length||0);
      }
      // An optional expansion may restore either source interval later.
      // Its union must never overlap any neighboring materialized or other
      // restorable source span, even while the cached primary is displayed.
      if(cueStart<expansionEnd||isExpansion&&cueStart<extentEnd)return false;
      extentEnd=Math.max(extentEnd,cueEnd);if(isExpansion)expansionEnd=Math.max(expansionEnd,cueEnd);
      if(chars>2*1024*1024)return false;
    }return !Object.hasOwn(result,'alignmentCoverage')||validAlignmentCoverage(result.alignmentCoverage,ids);
  }
  function decode(result,meta){
    if(!validResult(result))return null;
    const rows=result.rows.map(r=>{
      const rendered={start:r.start,end:r.end,text:r.text,...(r.words?{words:r.words}:{})},v=r.review;
      if(!v)return {id:r.id,start:r.start,end:r.end,text:r.text,primary:rendered,support:'',reason:''};
      const primary=v.primary?{start:v.timing?.primaryStart??r.start,end:v.timing?.primaryEnd??r.end,text:v.primary.text,...(v.primary.words?{words:v.primary.words}:{})}:null;
      const supportRow=v.timing?{start:v.timing.supportStart,end:v.timing.supportEnd,text:v.support,...(v.timing.supportWords?{words:v.timing.supportWords}:{})}:null;
      // For reviewed edited cues, retain the original review evidence and the
      // exact rendered timing/word anchors. A further manual edit remaps from
      // the original source, not from already changed text.
      return {id:r.id,start:r.start,end:r.end,text:r.text,primary,support:v.support,reason:supportRow?'source-expansion':'',...(supportRow?{supportRow}:{}),review:{proposal:v.proposal,reason:v.reason,resolved:v.resolved}};
    });
    M.pruneReviews(rows);
    const saved={...meta,rows,lang:result.lang,limited:false,lowConfidence:result.lowConfidence,alignmentCoverage:result.alignmentCoverage?{...result.alignmentCoverage}:undefined};saved.characters=rows.reduce((n,r)=>n+(r.primary?.text.length||0)+r.support.length+r.text.length+(r.review?.proposal.length||0),0);saved.notCached=false;return saved;
  }
  function validEntry(e,now){return plain(e,['key','fingerprint','created','used','result'])&&key(e.key)&&fingerprint(e.fingerprint)&&Number.isFinite(e.created)&&Number.isFinite(e.used)&&e.created>=0&&e.created<=now+60000&&e.used>=e.created&&e.used<=now+60000&&now-e.created<=ttl&&validResult(e.result)}
  function sanitizeEntry(e,now){
    if(validEntry(e,now))return e;
    // Coverage is presentation metadata only. If it is damaged, retain an
    // otherwise valid old-schema rendered/review result without inventing
    // coverage or spending again. All other invalid/extra fields fail closed.
    if(!plain(e?.result,['lang','lowConfidence','rows','alignmentCoverage']))return null;
    const {alignmentCoverage,...result}=e.result,repaired={...e,result};
    return validEntry(repaired,now)?repaired:null;
  }
  function empty(clearToken='0'){return {version,clearToken,entries:[]}}
  function sanitize(value,now){
    if(!plain(value,['version','clearToken','entries'])||value.version!==version||!token(value.clearToken)||!Array.isArray(value.entries))return empty();
    const entries=[],seen=new Set();for(const candidate of value.entries.slice(0,maxEntries*2)){const e=sanitizeEntry(candidate,now);if(e&&!seen.has(e.key)){entries.push(e);seen.add(e.key)}}
    entries.sort((a,b)=>b.used-a.used);entries.length=Math.min(entries.length,maxEntries);const result={version,clearToken:value.clearToken,entries};while(entries.length&&bytes(result)>maxBytes)entries.pop();return result;
  }
  function create(storage,now=()=>Date.now(),makeToken=()=>crypto.randomUUID()){
    // A single extension service-worker queue prevents concurrent tabs from
    // overwriting each other's bounded bucket. Failures never affect playback.
    let queue=Promise.resolve();function task(fn){const run=queue.then(fn,fn);queue=run.catch(()=>{});return run.catch(()=>({status:'cache_unavailable'}))}
    async function read(){const values=await storage.get(storageKey);return sanitize(values?.[storageKey],now())}
    async function write(bucket,requiredKey=null){
      if(typeof storage.getBytesInUse!=='function')return false;
      const total=await storage.getBytesInUse(null),old=await storage.getBytesInUse(storageKey),quota=Number(storage.QUOTA_BYTES)||5*1024*1024;
      if(!Number.isFinite(total)||!Number.isFinite(old)||total<old)return false;
      const budget=Math.min(maxBytes,Math.max(0,quota-(total-old)-64*1024));
      while(bucket.entries.length&&bytes(bucket)+storageKey.length>budget)bucket.entries.pop();
      if(requiredKey&&!bucket.entries.some(e=>e.key===requiredKey)||bytes(bucket)+storageKey.length>budget)return false;
      await storage.set({[storageKey]:bucket});return true;
    }
    function get(id,fp,lang){return task(async()=>{
      if(!key(id)||!fingerprint(fp)||!M.supported.has(lang))return {status:'invalid'};
      const bucket=await read(),found=bucket.entries.find(e=>e.key===id&&e.fingerprint===fp&&e.result.lang===lang);
      if(found){
        // Presentation-only migration of legacy v2 results under the existing
        // verified source/config key: drop non-actionable review metadata,
        // retain every rendered cue and every explicitly resolved manual edit.
        for(const row of found.result.rows){const v=row.review;if(v&&!M.actionableReview({text:row.text,primary:v.primary,support:v.support,review:v}))row.review=null}
        found.used=Math.max(found.created,now());bucket.entries.sort((a,b)=>b.used-a.used)
      }
      // An LRU update is optional. Still return a valid result on a read-only
      // or quota-constrained store. No persistent data is necessary to play.
      try{await write(bucket)}catch{}
      return found?{status:'ok',entry:found,clearToken:bucket.clearToken}:{status:'miss',clearToken:bucket.clearToken};
    })}
    function put(id,fp,result,clearToken){return task(async()=>{
      if(!key(id)||!fingerprint(fp)||!token(clearToken)||!validResult(result))return {status:'invalid'};
      const bucket=await read();if(bucket.clearToken!==clearToken)return {status:'cache_cleared'};
      const old=bucket.entries.find(e=>e.key===id&&e.fingerprint===fp),stamp=now();bucket.entries=bucket.entries.filter(e=>e.key!==id);
      bucket.entries.unshift({key:id,fingerprint:fp,created:old?.created??stamp,used:stamp,result});bucket.entries.length=Math.min(bucket.entries.length,maxEntries);
      return await write(bucket,id)?{status:'ok'}:{status:'cache_unavailable'};
    })}
    function clear(){return task(async()=>{const bucket=empty(makeToken());if(!token(bucket.clearToken))return {status:'cache_unavailable'};await storage.set({[storageKey]:bucket});return {status:'ok',clearToken:bucket.clearToken}})}
    return {get,put,clear};
  }
  globalThis.SubtitleMineSmartMergeCache={storageKey,version,ttl,maxEntries,maxBytes,encode,decode,validResult,create,key,fingerprint,token};
})();
