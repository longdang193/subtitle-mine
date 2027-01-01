// Local, source-grounded alignment. AI never receives or creates timings.
(() => {
  const version='smart-merge-v2',maxRows=20000,maxBytes=8*1024*1024;
  const supported=new Set(['en','de','vi','es','fr','it','pt','nl','ja','ko','zh','ru','pl','ar','tr']);
  const unsafe=/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u;
  const nativeText=(x,max)=>typeof x==='string'&&x.length<=max&&!unsafe.test(x);
  const norm=t=>String(t||'').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu,' ').trim();
  const lang=x=>typeof x==='string'&&/^[a-z]{2}(?:[-_][a-z0-9]{2,8})*$/i.test(x)?x.slice(0,2).toLowerCase():'';
  function clean(rows){
    if(!Array.isArray(rows)||rows.length>maxRows)throw Error('track_too_large');
    const out=[];let last=-Infinity;
    for(const row of rows){
      if(!Number.isFinite(row.start)||!Number.isFinite(row.end)||row.start<0||row.end<=row.start||typeof row.text!=='string'||!row.text.trim()||row.text.length>4000||row.text.includes('\0'))continue;
      if(row.start<last)throw Error('unordered_track');last=row.start;
      const text=row.text.replace(/\s+/gu,' ').trim();if(!text)continue;
      const previous=out.at(-1);
      if(previous&&previous.text===text&&row.start<=previous.end&&row.start-previous.start<=.25&&Math.abs(row.end-previous.end)<=.5)continue;
      out.push({...row,text});
    }
    if(!out.length)throw Error('empty_track');return out;
  }
  // JSON3 may return HTTP 200 with an empty body or non-caption payload,
  // and timed events may be interleaved. Validate before invoking the shared
  // parser. Sort the actual events before it trims adjacent timing intervals;
  // no timestamps are guessed or created.
  function parseSite(body,parse){
    if(typeof body!=='string'||!body.trim())throw Error('track_empty');
    let data;try{data=JSON.parse(body)}catch{throw Error('track_format')}
    if(!data||!Array.isArray(data.events))throw Error('track_format');
    if(data.events.length>maxRows*5)throw Error('track_too_large');
    const events=data.events.filter(e=>e&&Array.isArray(e.segs)&&Number.isFinite(e.tStartMs)&&e.segs.every(s=>s&&typeof (s.utf8??'')==='string'));
    if(!events.length)throw Error('track_empty');
    if(events.some((e,i)=>i>0&&e.tStartMs<events[i-1].tStartMs))events.sort((a,b)=>a.tStartMs-b.tStartMs);
    try{return clean(parse({events}))}catch(error){if(['empty_track','track_too_large','unordered_track'].includes(error?.message))throw error;throw Error('track_format')}
  }
  function parseUpload(body,name){
    if(typeof body!=='string'||body.length>maxBytes||!(/\.(srt|vtt)$/i.test(name)))throw Error('invalid_file');
    const vtt=/\.vtt$/i.test(name),text=body.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
    if(vtt&&!/^WEBVTT(?:\s|$)/.test(text))throw Error('invalid_file');
    const rows=[];const stamp=x=>{const m=/^(?:(\d{1,3}):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(x);return m?Number(m[1]||0)*3600+Number(m[2])*60+Number(m[3])+Number(m[4])/1000:NaN};
    for(const block of text.split(/\n\s*\n/)){
      const lines=block.trim().split('\n');if(!lines.length||/^(WEBVTT|NOTE(?:\s|$)|STYLE(?:\s|$)|REGION(?:\s|$))/.test(lines[0]))continue;
      const at=lines.findIndex(x=>x.includes('-->'));if(at<0)continue;
      const m=/^\s*(\S+)\s+-->\s+(\S+)(?:\s.*)?$/.exec(lines[at]);if(!m)throw Error('invalid_timing');
      const start=stamp(m[1]),end=stamp(m[2]);if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)throw Error('invalid_timing');
      const line=lines.slice(at+1).join(' ').replace(/<[^>]*>/g,'').replace(/&(?:amp|lt|gt|nbsp|quot);/g,x=>({'&amp;':'&','&lt;':'<','&gt;':'>','&nbsp;':' ','&quot;':'"'}[x]));
      if(line.trim())rows.push({start,end,text:line});if(rows.length>maxRows)throw Error('track_too_large');
    }
    return clean(rows);
  }
  const identity=t=>String(t||'').normalize('NFC').replace(/\s+/gu,' ').trim();
  function anchors(rows){const map=new Map();for(let index=0;index<rows.length;index++){const r=rows[index],t=identity(r.text);if(t.length<8)continue;map.set(t,map.has(t)?null:{row:r,index})}return map}
  function alignment(a,b){
    const left=anchors(a),right=anchors(b),samples=[];
    for(const [text,l] of left){const r=right.get(text);if(!l||!r)continue;const x=l.row,y=r.row;if(Math.abs(x.start-y.start)<=10&&Math.abs((x.end-x.start)-(y.end-y.start))<=.7)samples.push({d:x.start-y.start,t:x.start,source:y.start,leftIndex:l.index,rightIndex:r.index})}
    if(samples.length<3)return {offset:0,confident:false};
    const ranked=samples.map(x=>x.d).sort((a,b)=>a-b),mid=ranked[Math.floor(ranked.length/2)],inliers=samples.filter(x=>Math.abs(x.d-mid)<=.18),spread=Math.max(...inliers.map(x=>x.t))-Math.min(...inliers.map(x=>x.t));
    const confident=inliers.length>=3&&inliers.length>=samples.length*.8&&spread>=6;return {offset:confident?mid:0,confident,anchors:samples.sort((a,b)=>a.source-b.source)};
  }
  // A global offset is only a hypothesis. Require nearby matching text on both
  // sides of a candidate gap, with compatible local offsets. A later scene can
  // drift even if the opening credits supplied perfect anchors.
  function localOffset(align,row){
    const samples=align.anchors;if(!samples?.length)return null;
    let lo=0,hi=samples.length;while(lo<hi){const mid=(lo+hi)>>1;if(samples[mid].source<row.start-1e-6)lo=mid+1;else hi=mid}
    const before=samples[lo-1],after=samples[lo];
    if(!before||!after||before.source>row.start||after.source<row.end-1e-6||row.start-before.source>15||after.source-row.end>15||Math.abs(before.d-after.d)>.18)return null;
    const offset=(before.d+after.d)/2;
    const third=[samples[lo-2],samples[lo+1]].some(a=>a&&Math.abs(a.source-row.start)<=30&&Math.abs(a.d-offset)<=.18);
    return third?offset:null;
  }
  // A supporting subtitle that touches the edge of a primary cue may be
  // the same dialogue with a slightly different segmentation or time offset.
  // Without audio evidence, do not add it. Require a clear interval on both
  // sides, greater than the existing half-second local alignment tolerance.
  function insidePrimaryGap(primary){
    const latestEnd=[];let end=-Infinity;for(const r of primary){end=Math.max(end,r.end);latestEnd.push(end)}
    return (start,finish)=>{
      let lo=0,hi=primary.length;while(lo<hi){const mid=(lo+hi)>>1;if(primary[mid].start<start)lo=mid+1;else hi=mid}
      return lo>0&&lo<primary.length&&start-latestEnd[lo-1]>=.75&&primary[lo].start-finish>=.75;
    };
  }
  function uniqueGap(ends,row){const key=identity(row.text);if((ends.get(key)??-Infinity)>row.start)return false;ends.set(key,row.end);return true}
  // Exact-key legacy results may contain a formerly admitted edge-gap cue.
  // Primary IDs are [0, primary.length); only support-only higher IDs may be
  // projected out locally. Preserve explicit edits, never repeat model calls.
  function pruneCachedGaps(rows,primary){
    const a=clean(primary);if(!rows.some(r=>r.id>=a.length&&!r.review?.resolved))return rows;
    const clear=insidePrimaryGap(a),insertedGapEnd=new Map();return rows.filter(r=>{
      if(r.id<a.length)return true;
      if(r.review?.resolved){const key=identity(r.text);insertedGapEnd.set(key,Math.max(insertedGapEnd.get(key)??-Infinity,r.end));return true}
      if(!clear(r.start,r.end))return false;
      return uniqueGap(insertedGapEnd,r);
    });
  }
  function plan(primary,support){
    const a=clean(primary),b=support?.length?clean(support):[],align=alignment(a,b),out=a.map((r,id)=>({id,primary:r,support:'',reason:'',start:r.start,end:r.end,text:r.text}));
    // Connect overlapping intervals only when matching coverage is plausible.
    // A wide supporting cue must not be copied to each narrower primary cue.
    // If the local overlap bound is exhausted, use the primary alone rather
    // than failing the entire video or performing unbounded comparison work.
    let i=0,j=0;const groups=[],owner=new Map(),clearGap=insidePrimaryGap(a),insertedGapEnd=new Map();
    // Resolve unique exact, timing-corroborated one-to-one anchors before
    // connecting intervals. Even slight overlapping edges could otherwise
    // chain an entire sequence into an overwide component and hide its one
    // actual discrepancy. Crossing anchors are not trustworthy boundaries.
    const resolved=align.anchors?.filter((x,k,samples)=>{
      if(Math.abs(x.d)<=.18||(align.confident&&Math.abs(x.d-align.offset)<=.18))return true;
      // A film edit can invalidate a global shift. Corroborate a locally
      // stable exact pair with two nearby ordered anchors instead.
      const same=a=>a&&Math.abs(a.source-x.source)<=15&&Math.abs(a.d-x.d)<=.18;
      return [samples[k-2],samples[k-1],samples[k+1],samples[k+2]].filter(same).length>=2;
    })||[];
    const ordered=resolved.every((x,k)=>k===0||x.leftIndex>resolved[k-1].leftIndex);
    const resolvedPrimary=new Set(ordered?resolved.map(x=>x.leftIndex):[]),resolvedSupport=new Set(ordered?resolved.map(x=>x.rightIndex):[]);
    const adjusted=b.map((r,k)=>{const proven=localOffset(align,r),offset=proven??0;return {...r,sourceIndex:k,locallyAligned:proven!==null,start:r.start+offset,end:r.end+offset,...(r.words?{words:r.words.map(w=>({...w,time:w.time+offset}))}:{})}}).sort((a,b)=>a.start-b.start||a.sourceIndex-b.sourceIndex);
    const sameText=new Map();for(const r of a){const key=norm(r.text);if(!sameText.has(key))sameText.set(key,[]);sameText.get(key).push(r.start)}
    function nearbyDuplicate(x){const times=sameText.get(norm(x.text))||[];let lo=0,hi=times.length;while(lo<hi){const mid=(lo+hi)>>1;if(times[mid]<x.start-10)lo=mid+1;else hi=mid}return lo<times.length&&times[lo]<=x.end+10}
    for(const x of adjusted){
      if(resolvedSupport.has(x.sourceIndex))continue;
      while(i<a.length&&a[i].end<=x.start+.06)i++;
      const hits=[];for(j=i;j<a.length&&a[j].start<x.end-.06;j++){
        if(j-i>64)return {align:{...align,confident:false},rows:out.slice(0,a.length)};if(Math.min(a[j].end,x.end)-Math.max(a[j].start,x.start)>.08)hits.push(j);
      }
      if(hits.length){
        // A nonmatching cue that straddles an anchor is ambiguous; never clip
        // it to guess which of its words belong to another primary interval.
        if(hits.some(h=>resolvedPrimary.has(h)))continue;
        // Connected overlapping components: group split/merged cues before
        // deciding on alternatives. No supporting cue can be assigned twice.
        const existing=[...new Set(hits.map(h=>owner.get(h)).filter(Boolean))];
        const group=existing[0]||{primary:new Set(),support:[],merged:false};
        if(!existing.length)groups.push(group);
        for(const other of existing.slice(1)){other.merged=true;group.support.push(...other.support);for(const h of other.primary){group.primary.add(h);owner.set(h,group)}}
        for(const h of hits){group.primary.add(h);owner.set(h,group)}group.support.push(x);continue;
      }
        // Missing captions require several reliable matching timing anchors and
        // must fit wholly in a genuine gap. Use only a source cue's own time.
        if(hits.length===0&&x.locallyAligned&&!nearbyDuplicate(x)&&x.start>=0&&x.end>x.start&&clearGap(x.start,x.end))
          {if(!uniqueGap(insertedGapEnd,x))continue;const {sourceIndex,locallyAligned,...supportRow}=x;out.push({id:a.length+sourceIndex,primary:null,support:x.text,reason:'gap',supportRow,start:x.start,end:x.end,text:x.text})};
    }
    for(const group of groups){
      if(group.merged||group.primary.size>64||group.support.length>64)continue;
      const hits=[...group.primary].sort((a,b)=>a-b),rows=group.support.sort((a,b)=>a.start-b.start||a.sourceIndex-b.sourceIndex),first=rows[0],last=rows.at(-1),start=a[hits[0]].start,end=a[hits.at(-1)].end;
      if(Math.abs(first.start-start)>.5||Math.abs(last.end-end)>.5||rows.some((r,i)=>i>0&&r.start<rows[i-1].end-.08))continue;
      const text=rows.map(r=>r.text).join(' ');if(text.length>1200)continue;
      if(hits.length===1){const h=hits[0],p=a[h],coverage=rows.reduce((n,x)=>n+Math.max(0,Math.min(p.end,x.end)-Math.max(p.start,x.start)),0);
        if(coverage<(p.end-p.start)*.65)continue;out[h].support=text;out[h].reason=rows.length>1?'split':'matched';continue;
      }
      const parts=hits.map(h=>a[h].text.match(/\S+/gu)||[]),tokens=text.match(/\S+/gu)||[],joined=parts.flat();
      if(equivalent(joined.join(' '),text))continue;
      // Preserve the existing one-wide-cue path. For a many-to-many split,
      // equal token counts alone are insufficient: demand substantial exact
      // agreement, consecutive nonoverlapping primary cues, and temporal
      // overlap for every source span attributed to a primary cue.
      let diffs=0;const sameLength=joined.length===tokens.length&&tokens.length&&joined.every((t,k)=>norm(t)===norm(tokens[k])||++diffs<=2);
      const safeRegroup=()=>{
        if(rows.length===1)return true;
        if(tokens.length-diffs<4||diffs/tokens.length>.2||hits.some((h,k)=>k>0&&(h!==hits[k-1]+1||a[h].start<a[hits[k-1]].end-.08)))return false;
        const owners=rows.flatMap(r=>(r.text.match(/\S+/gu)||[]).map(()=>r));
        if(owners.length!==tokens.length)return false;
        let at=0;for(let k=0;k<hits.length;k++){const p=a[hits[k]],candidate=tokens.slice(at,at+parts[k].length).join(' ');if(!safeAutomatic(p.text,candidate,candidate))return false;for(let n=0;n<parts[k].length;n++){const q=owners[at++];if(Math.min(p.end,q.end)-Math.max(p.start,q.start)<=.08)return false}}return true;
      };
      if(sameLength&&safeRegroup()){let cursor=0;for(let k=0;k<hits.length;k++){const h=hits[k];out[h].support=tokens.slice(cursor,cursor+parts[k].length).join(' ');out[h].reason='split';cursor+=parts[k].length}}
    }
    return {align,rows:out.sort((x,y)=>x.start-y.start||x.id-y.id)};
  }
  // Text-only evidence cannot distinguish real words from transcription typos
  // (leben/kleben, for example). Only whitespace/NFC and a terminal sentence
  // period after a letter are auto-safe. Lexical, sign, unit, case and other
  // punctuation changes are explicit review, irrespective of AI confidence.
  const protectedWords=/^(?:\d|no$|not$|never$|none$|nicht$|nie$|kein|ohne$|weder$|nein$|sans$|pas$|nunca$|kh[oô]ng$)/iu;
  function oneEdit(a,b){if(Math.abs(a.length-b.length)>1)return false;let i=0,j=0,n=0;while(i<a.length&&j<b.length){if(a[i]===b[j]){i++;j++;continue}if(++n>1)return false;if(a.length>=b.length)i++;if(b.length>=a.length)j++}return n+(a.length-i)+(b.length-j)<=1}
  // Preserve signs (including Unicode minus), complete numeric spelling and
  // nearby unit tokens. Do not equate decimal separators or drop percentages.
  const numeric=t=>Array.from(t.normalize('NFKC').replace(/−/gu,'-').matchAll(/(?:[+\-]\s*)?\p{Nd}[\p{Nd}.,:/%+\-]*(?:\s*(?:°\s*[CFK]\b|[%‰]|[\p{L}\p{M}]+))?/gu),m=>m[0].replace(/\s+/gu,'')).join('|');
  // Loose normalized text is useful for alignment, but not equivalence:
  // case, punctuation, signs and units can change meaning. Only NFC and
  // whitespace are interchangeable without language/audio evidence.
  function equivalent(a,b){return a===b||identity(a)===identity(b)}
  const sentencePeriod=t=>identity(t).replace(/(\p{L})\.$/u,'$1');
  function safeAutomatic(primary,support,text){
    if(!primary||!text||numeric(primary)!==numeric(text))return false;
    if(identity(primary)===identity(text))return true;
    return !!support&&identity(text)===identity(support)&&sentencePeriod(primary)===sentencePeriod(text);
  }
  function boundedCorrection(primary,support,text){
    if(typeof text!=='string'||!text.trim()||text.length>1200||text.includes('\0'))return false;
    if(numeric(primary||support)!==numeric(text))return false;
    const a=norm(primary||support).split(' '),b=norm(text).split(' ');if(a.length!==b.length)return false;
    let changes=0;for(let i=0;i<a.length;i++){if(a[i]===b[i])continue;if(++changes>2||!oneEdit(a[i],b[i])||/\d/u.test(a[i]+b[i])||protectedWords.test(a[i])||protectedWords.test(b[i]))return false}return true;
  }
  function batches(rows,reviewAll=false,contextLength=0){const out=[];let batch=[],length=0;
    for(const r of rows){const primary=r.primary?.text||'',support=r.support;if(!primary||(!reviewAll&&(!support||equivalent(primary,support))))continue;
      if(!nativeText(primary,1200)||!nativeText(support,1200))continue;
      const size=primary.length+support.length;if(batch.length>=8||length+size+contextLength>6000){out.push(batch);batch=[];length=0}batch.push({id:r.id,primary,support});length+=size;
    }if(batch.length)out.push(batch);return out;
  }
  function apply(rows,items,batch){
    if(!Array.isArray(items)||items.length!==batch.length)return false;
    const byId=new Map(batch.map(x=>[x.id,x])),seen=new Set(),proposals=[];
    for(const item of items){
      if(!item||Object.keys(item).length!==3||!byId.has(item.id)||seen.has(item.id)||!['primary','support','corrected','review'].includes(item.decision)||!nativeText(item.text,1200)||!item.text.trim())return false;
      const x=byId.get(item.id);seen.add(item.id);let proposal=item.text.trim();
      if(item.decision==='primary'&&(!x.primary||proposal!==x.primary))return false;
      if(item.decision==='review'&&proposal!==(x.primary||x.support))return false;
      if(item.decision==='support'&&(proposal!==x.support||!proposal))return false;
      if(item.decision==='corrected'&&!(proposal===x.primary||proposal===x.support||boundedCorrection(x.primary,x.support,proposal)))proposal='';
      if(item.decision==='review'&&proposal!==x.primary&&proposal!==x.support&&!boundedCorrection(x.primary,x.support,proposal))proposal='';
      proposals.push({id:item.id,x,proposal,decision:item.decision});
    }
    const rowById=new Map(rows.map(r=>[r.id,r]));
    for(const {id,x,proposal,decision} of proposals){const r=rowById.get(id);if(!r)continue;
      if(decision!=='primary'&&decision!=='review'&&proposal&&safeAutomatic(x.primary,x.support,proposal)&&!equivalent(x.primary,proposal)){r.text=proposal;continue}
      // Keep the original automatically. Offer a review only if there is a
      // distinct, attributable alternative, not a task to confirm the original.
      if(proposal&&!equivalent(x.primary,proposal)||x.support&&!equivalent(x.primary,x.support))r.review={proposal,reason:'Optional: compare the alternative after listening. Original retained.'};
    }return true;
  }
  // Preserve actual source word-time anchors when a corrected cue permits a
  // one-to-one token mapping. If not, retain the observed cue interval and
  // let the existing sentence parser handle untimed cuts; never invent times.
  function mappedWords(row,text){
    if(!row?.words?.length)return null;
    const source=[...row.text.matchAll(/\S+/gu)],target=[...text.matchAll(/\S+/gu)];if(source.length!==target.length)return null;
    const starts=new Map(source.map((m,i)=>[m.index,i])),ends=new Map(source.map((m,i)=>[m.index+m[0].length,i]));
    let cursor=0;const words=[];
    for(const word of row.words){const at=row.text.indexOf(word.text,cursor),end=at+word.text.length,first=starts.get(at),last=ends.get(end);
      if(at<cursor||first===undefined||last===undefined||last<first||!Number.isFinite(word.time))return null;
      words.push({text:text.slice(target[first].index,target[last].index+target[last][0].length),time:word.time});cursor=end;
    }return words;
  }
  function actionableReview(r){
    if(!r.review)return false;if(r.review.resolved)return true;
    const primary=r.primary?.text||r.text;
    if(r.review.reason?.startsWith('Supporting text spans several primary chunks;')||r.review.reason?.startsWith('Caption exceeds the safe AI text limit'))return false;
    return [r.support,r.review.proposal].some(t=>t&&!equivalent(primary,t));
  }
  function pruneReviews(rows){for(const r of rows)if(r.review&&!actionableReview(r))delete r.review;return rows}
  function materialize(rows){return rows.map(r=>{
    if(r.primary&&r.text===r.primary.text)return r.primary;
    if(r.supportRow&&r.text===r.supportRow.text)return r.supportRow;
    const words=mappedWords(r.primary,r.text);return {start:r.start,end:r.end,text:r.text,...(words?{words}:{})};
  }).filter(r=>r.text)}
  async function digest(value){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')}
  function validNative(payload){
    if(!payload||typeof payload!=='object')return false;if(payload.type==='smart_merge_context')return Object.keys(payload).length===1;
    return Object.keys(payload).length===5&&payload.type==='smart_merge'&&typeof payload.fingerprint==='string'&&/^[0-9a-f]{32}$/.test(payload.fingerprint)&&supported.has(payload.language)&&nativeText(payload.context,1000)&&Array.isArray(payload.items)&&payload.items.length>=1&&payload.items.length<=8&&new Set(payload.items.map(i=>i?.id)).size===payload.items.length&&payload.items.every(i=>i&&Object.keys(i).length===3&&Number.isInteger(i.id)&&i.id>=0&&i.id<40000&&nativeText(i.primary,1200)&&nativeText(i.support,1200)&&!!(i.primary.trim()||i.support.trim()))&&payload.items.reduce((n,i)=>n+i.primary.length+i.support.length,0)+payload.context.length<=6000;
  }
  globalThis.SubtitleMineSmartMerge={version,lang,supported,nativeText,clean,parseSite,parseUpload,alignment,plan,batches,apply,materialize,actionableReview,pruneReviews,pruneCachedGaps,digest,validNative};
})();
