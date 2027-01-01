// Local, source-grounded alignment. AI never receives or creates timings.
(() => {
  const version='smart-merge-v7-context',legacySequenceVersion='smart-merge-v6-sequence',legacyAdjacentVersion='smart-merge-v5-adjacent',legacyEvidenceVersion='smart-merge-v4-evidence',legacyVersion='smart-merge-v2',maxRows=20000,maxBytes=8*1024*1024;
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
  const sequenceLimits={cells:400000,blockCells:100000,rowWidth:256,featureChars:350000,group:3};
  const sequenceRange=(rows,t,upper=false)=>{let l=0,h=rows.length;while(l<h){const m=(l+h)>>1;if(rows[m].start<t||upper&&rows[m].start===t)l=m+1;else h=m}return l};
  function sequenceFeatures(text){
    const normalized=norm(text),tokens=normalized.split(' ').filter(Boolean),words=new Map(),grams=new Map(),padded=' '+normalized+' ';
    for(const word of tokens)words.set(word,(words.get(word)||0)+1);
    for(let i=0;i<padded.length-1;i++){const gram=padded.slice(i,i+2);grams.set(gram,(grams.get(gram)||0)+1)}
    return {normalized,wordCount:tokens.length,words,grams,chars:padded.length-1};
  }
  function sequenceSimilarity(x,y){
    if(!x.normalized||!y.normalized)return 0;if(x.normalized===y.normalized)return 1;
    const intersection=(a,b)=>{if(a.size>b.size)[a,b]=[b,a];let n=0;for(const [k,v] of a)n+=Math.min(v,b.get(k)||0);return n};
    return .72*(2*intersection(x.grams,y.grams)/(x.chars+y.chars))+.28*(2*intersection(x.words,y.words)/(x.wordCount+y.wordCount));
  }
  const continuation=(a,b)=>b.start-a.end<=1.5&&(/[,;:]\s*$/u.test(a.text)||(!/[.!?]\s*$/u.test(a.text)&&/^\p{Ll}/u.test(b.text.trim())));
  const tokenList=text=>norm(text).split(' ').filter(Boolean);
  function suffixEquals(words,tail){return tail.length>0&&words.length>=tail.length&&tail.every((t,i)=>words[words.length-tail.length+i]===t)}
  // A phrase already displayed may straddle more than one short cue. Match
  // only from the immediate neighbor's boundary, in the chosen direction;
  // no scanning past unrelated tokens or across completed dialogue. The
  // bounded local window tolerates pauses and imprecise subtitle timestamps.
  function neighboringPhrase(rows,index,phrase,direction,edge){
    if(!phrase.length)return false;
    function matches(expected){
      let at=direction>0?0:expected.length-1,previous=null;
      for(let n=0,i=index;n<3&&i>=0&&i<rows.length;n++,i+=direction){
        const cue=rows[i],words=tokenList(cue.text);if(!words.length||(direction>0?cue.start-edge:edge-cue.end)>10)return false;
        if(previous){const before=direction>0?previous:cue;if(/[.!?]\s*$/u.test(before.text))return false}
        if(direction>0){for(const word of words){if(word!==expected[at++])return false;if(at===expected.length)return true}}
        else {for(let j=words.length-1;j>=0;j--){if(words[j]!==expected[at--])return false;if(at<0)return true}}
        previous=cue;
      }
      return false;
    }
    // Veto the whole added phrase, or a substantial literal overlap at its
    // outer boundary. A lone short partial word is not meaningful evidence.
    for(let n=phrase.length;n>=1;n--){const boundary=direction>0?phrase.slice(-n):phrase.slice(0,n);if((n===phrase.length||n>=2||boundary[0].length>=6)&&matches(boundary))return true}
    return false;
  }
  function rollingBoundary(previous,next){
    if(next.start>=previous.end-.08)return false;
    const left=tokenList(previous.text),right=tokenList(next.text);
    for(let n=1;n<=Math.min(4,left.length,right.length);n++)if((n>=2||right[0].length>=6)&&suffixEquals(left,right.slice(0,n)))return true;
    return false;
  }
  function sequenceGroups(rows,limits){
    const groups=[];let chars=0;
    const joins=new Array(rows.length);
    function canJoin(i){if(joins[i]===undefined)joins[i]=rows[i].start-rows[i-1].end<=1.5&&!rollingBoundary(rows[i-1],rows[i]);return joins[i]}
    for(let i=0;i<rows.length;i++){const group=[];let text='',end=-Infinity;for(let n=1;n<=Math.min(sequenceLimits.group,rows.length-i);n++){
      const last=rows[i+n-1];if(n>1&&!canJoin(i+n-1))break;
      text+=(n>1?' ':'')+last.text;if(text.length>1200||!nativeText(text,1200))break;
      chars+=text.length;if(chars>limits)return null;
      end=Math.max(end,last.end);group.push({start:rows[i].start,end,mid:(rows[i].start+end)/2,text,f:sequenceFeatures(text)});
    }groups.push(group)}return {groups,chars};
  }
  // Two copies of a repeated phrase are not forced anchors. Discard all
  // crossing unique candidates rather than choosing an arbitrary order.
  function sequenceAnchors(a,b){
    const index=rows=>{const out=new Map();for(let i=0;i<rows.length;i++){const t=norm(rows[i].text);if(t.length>=8&&t.includes(' '))out.set(t,out.has(t)?-1:i)}return out};
    const left=index(a),right=index(b),pairs=[];
    for(const [text,i] of left){const j=right.get(text);if(i>=0&&j>=0&&Math.abs(a[i].start-b[j].start)<=8)pairs.push({i,j,d:a[i].start-b[j].start})}
    pairs.sort((x,y)=>x.i-y.i);const suffix=new Int32Array(pairs.length);let next=Infinity;
    for(let k=pairs.length-1;k>=0;k--){suffix[k]=Number.isFinite(next)?next:b.length;next=Math.min(next,pairs[k].j)}
    let prev=-1;return pairs.filter((pair,k)=>{const ordered=pair.j>prev&&pair.j<suffix[k];prev=Math.max(prev,pair.j);return ordered});
  }
  function sequenceGroupCompatible(groups,continues,start,count,other,otherCount,scoreAt,score,primary){
    if(count===1)return true;let best=0;
    for(let k=0;k<count;k++){if(!groups[start+k][0])return false;const similarity=primary?scoreAt(start+k,other,1,otherCount):scoreAt(other,start+k,otherCount,1);best=Math.max(best,similarity);
      // A wholly unrelated completed cue cannot be smuggled into a longer
      // matching group. A short unfinished fragment may be joined, but exact
      // lexical admission is a separate, much stricter gate below.
      if(similarity<.18&&!((k>0&&continues[start+k-1])||(k+1<count&&continues[start+k])))return false;
    }
    return !(best>=.92&&score<best-.03);
  }
  function sequenceBlock(a,b,fromA,toA,fromB,toB,offset,budget){
    const x=a.slice(fromA,toA),y=b.slice(fromB,toB),n=x.length,m=y.length;
    if(!n||!m)return {pairs:[...x.map((_,k)=>({i:fromA+k,k:1,j:fromB,l:0})),...y.map((_,k)=>({i:toA,k:0,j:fromB+k,l:1}))],cells:0};
    const bands=[];let cells=0;
    // A DP state is the next source index, not a timestamp. The broad window
    // uses the preceding and next primary boundaries so explicit skips can
    // cross an ordinary dialogue gap. Dense windows fail closed.
    for(let i=0;i<=n;i++){
      const lo=i===0?0:Math.max(0,sequenceRange(y,x[i-1].start-offset-12)-3),hi=i===n?m:Math.min(m,sequenceRange(y,x[i].start-offset+12,true)+3),width=hi-lo+1;
      if(width<=0||width>sequenceLimits.rowWidth||cells+width>Math.min(sequenceLimits.blockCells,budget))return null;
      cells+=width;bands.push({lo,hi});
    }
    const xf=sequenceGroups(x,sequenceLimits.featureChars);if(!xf)return null;
    const yf=sequenceGroups(y,sequenceLimits.featureChars-xf.chars);if(!yf)return null;
    const X=xf.groups,Y=yf.groups;for(const z of bands){z.cost=new Float64Array(z.hi-z.lo+1).fill(Infinity);z.prev=new Uint8Array(z.cost.length)}
    const xc=x.map((r,i)=>i+1<n&&continuation(r,x[i+1])),yc=y.map((r,j)=>j+1<m&&continuation(r,y[j+1]));
    // Reuse scores between candidate groups and component checks. Only the
    // current DP row and at most two lookahead rows can be referenced. Keep
    // a three-row bounded cache; out-of-band component checks still run
    // exactly as before. Float64 preserves the original arithmetic/ties.
    const groupLimit=sequenceLimits.group,scoreStride=groupLimit*groupLimit,scores=new Array(groupLimit);
    function scoreAt(i,j,k,l){
      const u=X[i][k-1],v=Y[j][l-1],z=bands[i];
      if(j<z.lo||j>z.hi)return sequenceSimilarity(u.f,v.f);
      const slot=i%groupLimit,width=z.hi-z.lo+1;
      let cached=scores[slot];if(cached?.i!==i){cached={i,values:new Float64Array(width*scoreStride).fill(NaN)};scores[slot]=cached}
      const at=(j-z.lo)*scoreStride+(k-1)*groupLimit+l-1,previous=cached.values[at];
      if(!Number.isNaN(previous))return previous;
      const score=sequenceSimilarity(u.f,v.f);cached.values[at]=score;return score;
    }
    const set=(i,j,c,code)=>{const z=bands[i],k=j-z.lo;if(j<z.lo||j>z.hi||c>=z.cost[k]-1e-8)return;z.cost[k]=c;z.prev[k]=code};
    set(0,0,0,0);
    for(let i=0;i<=n;i++){const z=bands[i];for(let j=z.lo;j<=z.hi;j++){
      const value=z.cost[j-z.lo];if(!Number.isFinite(value))continue;
      if(i<n)set(i+1,j,value+1,1);
      if(j<m)set(i,j+1,value+(yc[j]?1.65:1),2);
      if(i===n||j===m||Math.abs(x[i].start-y[j].start-offset)>12)continue;
      for(let k=1;k<=X[i].length;k++)for(let l=1;l<=Y[j].length;l++){
        const u=X[i][k-1],v=Y[j][l-1],distance=Math.abs(u.mid-v.mid-offset);if(distance>8||Math.abs(u.start-v.start-offset)>9)continue;
        const score=scoreAt(i,j,k,l);if(score<.32||!sequenceGroupCompatible(X,xc,i,k,j,l,scoreAt,score,true)||!sequenceGroupCompatible(Y,yc,j,l,i,k,scoreAt,score,false))continue;
        const cost=(1-score)*(k+l)*1.5+.18*(k+l-2)+.045*distance;if(cost<k+l-.04)set(i+k,j+l,value+cost,10+k*4+l);
      }
    }}
    const output=[];let i=n,j=m;while(i||j){const z=bands[i],code=z.prev[j-z.lo];if(code===1){i--;output.push({i:fromA+i,k:1,j:fromB+j,l:0})}else if(code===2){j--;output.push({i:fromA+i,k:0,j:fromB+j,l:1})}else if(code>=15){const k=Math.floor((code-10)/4),l=(code-10)%4;if(!k||!l)return {pairs:[],cells,skipped:true};i-=k;j-=l;const u=X[i][k-1],v=Y[j][l-1];output.push({i:fromA+i,k,j:fromB+j,l,score:sequenceSimilarity(u.f,v.f),primary:u.text,support:v.text})}else return {pairs:[],cells,skipped:true}}
    return {pairs:output.reverse(),cells};
  }
  function sequenceAlignment(a,b){
    const anchors=sequenceAnchors(a,b),out=[];let fromA=0,fromB=0,offset=0,cells=0,skipped=0,skippedPrimary=0;
    for(const anchor of [...anchors,{i:a.length,j:b.length,d:offset,terminal:true}]){
      const bias=anchor.terminal?offset:fromA&&Math.abs(offset-anchor.d)<=3?(offset+anchor.d)/2:anchor.d;
      const block=sequenceBlock(a,b,fromA,anchor.i,fromB,anchor.j,bias,sequenceLimits.cells-cells);
      if(block){for(const pair of block.pairs)out.push(pair);cells+=block.cells}
      if(!block||block.skipped){skipped++;skippedPrimary+=anchor.i-fromA}
      if(anchor.terminal)break;
      out.push({i:anchor.i,k:1,j:anchor.j,l:1,score:1,primary:a[anchor.i].text,support:b[anchor.j].text,anchor:true});
      fromA=anchor.i+1;fromB=anchor.j+1;offset=anchor.d;
    }
    return {pairs:out,cells,skipped,skippedPrimary,anchors:anchors.length};
  }
  function plan(primary,support,{verified=false,language="",glossary=""}={}){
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
    const agreed=verified&&ordered&&['de','en'].includes(language)?new Map(resolved.map(x=>[x.leftIndex,x])):null,aliases=agreed?verifiedAliases(glossary):null,contradictions=agreed?[nearbyIndex(a),nearbyIndex(b)]:null;
    const agreedBySupport=agreed?new Map([...agreed.values()].map(x=>[x.rightIndex,x])):null,adjacent=[];
    const adjusted=b.map((r,k)=>{const proven=localOffset(align,r),offset=proven??0;return {...r,sourceIndex:k,locallyAligned:proven!==null,start:r.start+offset,end:r.end+offset,...(r.words?{words:r.words.map(w=>({...w,time:w.time+offset}))}:{})}}).sort((a,b)=>a.start-b.start||a.sourceIndex-b.sourceIndex);
    const sameText=new Map();for(const r of a){const key=norm(r.text);if(!sameText.has(key))sameText.set(key,[]);sameText.get(key).push(r.start)}
    function nearbyDuplicate(x){const times=sameText.get(norm(x.text))||[];let lo=0,hi=times.length;while(lo<hi){const mid=(lo+hi)>>1;if(times[mid]<x.start-10)lo=mid+1;else hi=mid}return lo<times.length&&times[lo]<=x.end+10}
    for(const x of adjusted){
      if(resolvedSupport.has(x.sourceIndex))continue;
      while(i<a.length&&a[i].end<=x.start+.06)i++;
      const hits=[];for(j=i;j<a.length&&a[j].start<x.end-.06;j++){
        if(j-i>64){const fallback=out.slice(0,a.length);return {align:{...align,confident:false},...(verified&&b.length?overlaySequence(a,b,fallback,language):{rows:fallback})}};if(Math.min(a[j].end,x.end)-Math.max(a[j].start,x.start)>.08)hits.push(j);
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
        // A non-overlapping near-touch alternative can still be the same
        // fragment, but only with a uniquely bounded and lexical source pair.
        // Defer assignment until overlap groups are complete.
        if(agreedBySupport&&x.locallyAligned){const pair=adjacentAlternative(a,b,x,agreedBySupport,language,contradictions);if(pair)adjacent.push(pair)}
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
        if(coverage<(p.end-p.start)*.65)continue;out[h].support=text;out[h].reason=rows.length>1?'split':'matched';
        if(agreed&&rows.length===1){
          const expansion=first.locallyAligned&&adjacentAlternative(a,b,first,agreedBySupport,language,contradictions);
          if(expansion&&expansion.h===h){out[h].supportRow=expansion.supportRow;out[h].evidence=expansion.evidence;out[h].reason='source-expansion'}
          else {const evidence=independentNameEvidence(a,b,h,first,agreed,language,aliases,contradictions);if(evidence)out[h].evidence=evidence}
        }
        continue;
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
    for(const {h,supportRow,evidence} of adjacent){
      if(owner.has(h)||out[h].support)continue;
      out[h].support=supportRow.text;out[h].supportRow=supportRow;out[h].reason='source-expansion';out[h].evidence=evidence;
    }
    const planned=verified&&b.length?overlaySequence(a,b,out,language):{rows:out};planned.rows.sort((x,y)=>x.start-y.start||x.id-y.id);return {align,...planned};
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
  // Initial contextual auto-correction deliberately covers only a narrow
  // name-like phrase in DE/EN, not dictionary-free ordinary word replacement.
  // Capitalization/spelling are bounds, never evidence: require distinct,
  // independently agreed and locally aligned utterances on *both* sides.
  const nameToken=/^\p{Lu}[\p{Ll}\p{M}]{1,23}$/u,plainWord=/^\p{L}[\p{L}\p{M}]*$/u;
  // Conservative browser-side DE/EN spoken-fact screen. This mirrors the
  // native protections but abstains for an entire fact-bearing caption, not
  // merely a changed fact. It is not a universal spoken-number parser.
  const deOne='(?:ein|zwei|zwo|drei|vier|fünf|fuenf|sechs|sieben|acht|neun)',deSmall='(?:null|eins|zwei|zwo|drei|vier|fünf|fuenf|sechs|sieben|acht|neun|zehn|elf|zwölf|zwoelf|dreizehn|vierzehn|fünfzehn|fuenfzehn|sechzehn|siebzehn|achtzehn|neunzehn)',deTens='(?:zwanzig|dreißig|dreissig|vierzig|fünfzig|fuenfzig|sechzig|siebzig|achtzig|neunzig)';
  const deUnder100=`(?:(?:${deOne}und)?${deTens}|${deSmall})`,deHundred=`(?:(?:${deOne})?hundert(?:${deUnder100})?)`,deThousand=`(?:(?:${deHundred}|${deUnder100}|ein)?tausend(?:${deHundred}|${deUnder100})?)`,deCardinal=`(?:${deThousand}|${deHundred}|${deUnder100}|million(?:en)?|milliard(?:e|en)|billion(?:en)?|trillion(?:en)?)`;
  const spokenFacts={
    de:new RegExp(`^(?:${deCardinal}|(?:erst|zweit|dritt|viert|fünft|fuenft|sechst|siebt|acht|neunt|zehnt|elft|zwölft|zwoelft)(?:e[rmns]?)?|${deCardinal}(?:st|t)(?:e[rmns]?)?|halb(?:e[rmns]?)?|hälfte(?:n)?|haelfte(?:n)?|drittel|viertel|fünftel|fuenftel|anderthalb|${deOne}(?:einhalb|viertel|drittel|fünftel|fuenftel)|doppel(?:t|te[rmns]?)?|grad(?:e|en)?|celsius|fahrenheit|kelvin|(?:kilo|zenti|milli|mikro)?meter(?:n)?|(?:kilo|milli|mikro)?gramm(?:e|en)?|tonne(?:n)?|(?:milli|zenti|dezi)?liter(?:n)?|sekunde(?:n)?|minute(?:n)?|stunde(?:n)?|tag(?:e|en)?|woche(?:n)?|monat(?:e|en)?|jahr(?:e|en)?|euro(?:s)?|dollar(?:s)?|cent(?:s)?|pfund(?:e)?|franken|yen|meile(?:n)?|zoll|knoten|bar|(?:kilo|milli)?watt|volt|ampere|prozent(?:e)?|promille|nicht|kein(?:e|en|em|er|es)?|nie|niemals|niemand(?:en|em|es)?|nichts|ohne|weder|nein|keinesfalls|keineswegs|mitnichten|keinerlei|nirgendwo|nirgends|nimmer|nimmermehr|kaum|selten|schwerlich|unmöglich|unmoeglich|minus|plus|negativ|positiv)$`,'iu'),
    en:/^(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|dozen|zeroth|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth|fortieth|fiftieth|sixtieth|seventieth|eightieth|ninetieth|hundredth|thousandth|half|halves|quarter|quarters|thirds|double|twice|triple|degrees?|celsius|fahrenheit|kelvin|(?:kilo|centi|milli|micro)?met(?:er|re)s?|(?:kilo|milli|micro)?grams?|tonnes?|tons?|(?:milli|centi|deci)?lit(?:er|re)s?|seconds?|minutes?|hours?|days?|weeks?|months?|years?|euros?|dollars?|cents?|pounds?|francs?|yen|miles?|inch(?:es)?|foot|feet|yards?|knots?|bar|(?:kilo|milli)?watts?|volts?|amperes?|percent(?:age)?|permille|not|never|no|none|without|nowhere|neither|nor|nothing|nobody|cannot|hardly|barely|seldom|rarely|impossible|unlikely|unable|minus|plus|negative|positive)$/iu
  };
  const unitSymbol=/^(?:kg|g|mg|µg|ug|km|cm|mm|µm|m|kmh|mph|ml|l|cl|dl|s|min|h|kW|mW|MW|W|kWh|Hz|kHz|MHz)$/iu;
  function spokenFact(word,language){const normalized=word.normalize('NFKC');return !!spokenFacts[language]?.test(normalized)||unitSymbol.test(normalized)}
  function factBearing(text,language){
    const normalized=text.normalize('NFKC').replace(/\u2019/gu,"'");
    // Preserve contractions as a word. Treating the 'm' in I'm as a
    // standalone metre symbol rejects legitimate names in ordinary dialogue.
    const words=Array.from(normalized.matchAll(/\p{L}[\p{L}\p{M}]*(?:'\p{L}[\p{L}\p{M}]*)*/gu),m=>m[0]);
    return numeric(normalized)||words.some(word=>spokenFact(word,language)||language==='en'&&/n't$/iu.test(word));
  }
  // Also decline name-shaped typos of common number/ordinal stems, even if
  // they are not recognized as a valid spoken quantity.
  function protectedNameWord(word,language){const w=word.normalize('NFKC');return spokenFact(w,language)||/^(?:ein|zwei|zwo|drei|vier|f[uü]nf|sechs|sieben|acht|neun|zehn|elf|zw[oö]lf|erst|zweit|dritt|viert|fuenf|zwoelf)/iu.test(w)||/(?:hundert|tausend|million|milliard|billion|zwanzig|drei[ßs]ig|vierzig|f[uü]nfzig|sechzig|siebzig|achtzig|neunzig)$/iu.test(w)}
  function similarNameSpelling(a,b){
    const x=[...a.toLowerCase()],y=[...b.toLowerCase()];if(Math.min(x.length,y.length)<3)return false;
    let left=0,right=0;while(left<Math.min(x.length,y.length)&&x[left]===y[left])left++;
    while(left+right<Math.min(x.length,y.length)&&x.at(-1-right)===y.at(-1-right))right++;
    return left+right>=Math.ceil(Math.min(x.length,y.length)/2)&&Math.max(x.length,y.length)-left-right<=2;
  }
  function sequenceAt(words,phrase){for(let i=0;i+phrase.length<=words.length;i++)if(phrase.every((t,k)=>words[i+k]===t))return i;return -1}
  function wordsOnly(text){return Array.from(text.matchAll(/\p{L}[\p{L}\p{M}]*/gu),m=>m[0])}
  const contradictionFold=word=>word.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/ß/gu,'ss');
  function matchingExcerpt(text,phrase){const words=identity(text).split(' '),at=sequenceAt(words,phrase);if(at<0)return '';const result=words.slice(Math.max(0,at-2),at+phrase.length+2).join(' ');return nativeText(result,160)&&result.isWellFormed?.()!==false?result:''}
  // An explicitly authored mapping is materially different from a bare
  // glossary term. It names the exact old and new spelling; repeated source
  // evidence is still mandatory. Do not infer aliases from arbitrary prose.
  const personMarker=/^(?:Herrn?|Frau|Mr\.?|Mrs\.?|Ms\.?|Dr\.?|Doktor|Professor(?:in)?|Prof\.?)$/u;
  function verifiedAliases(glossary){
    const out=new Map();for(const line of String(glossary).slice(0,650).split(/\r?\n/u)){
      const m=/^Alias:\s*(.*?)\s*=>\s*(.*?)\s*$/iu.exec(line.trim());if(!m)continue;
      const old=identity(m[1]),next=identity(m[2]);if(old===next||![old,next].every(s=>s.split(' ').length===2&&s.split(' ').every(t=>nameToken.test(t))))continue;
      out.set(old,out.has(old)&&out.get(old)!==next?null:next);
    }
    for(const [old,next] of out)if(next&&out.has(next)){out.set(old,null);out.set(next,null)}return out;
  }
  function nearbyIndex(rows){
    let end=-Infinity;
    return rows.map(r=>end=Math.max(end,r.end));
  }
  function oldVariantNearby(rows,ends,index,oldToken,excludeEnd=index+1){
    const target=rows[index],folded=new Set((Array.isArray(oldToken)?oldToken:[oldToken]).map(contradictionFold));
    // Search the entire time window, not a fixed number of neighbor indexes.
    // Prefix max end also finds earlier long overlapping cues. If a pathological
    // dense window exceeds the work bound, abstain rather than skip evidence.
    let lo=0,hi=rows.length;
    while(lo<hi){const m=(lo+hi)>>1;if(ends[m]<target.start-10)lo=m+1;else hi=m}
    const from=lo;lo=from;hi=rows.length;
    while(lo<hi){const m=(lo+hi)>>1;if(rows[m].start<=target.end+10)lo=m+1;else hi=m}
    if(lo-from>128)return true;
    for(let k=from;k<lo;k++){
      if(k>=index&&k<excludeEnd)continue;const r=rows[k];if(Math.max(target.start-r.end,r.start-target.end)>10)continue;
      if(wordsOnly(r.text).some(word=>folded.has(contradictionFold(word))))return true;
    }return false;
  }
  // Only surface a near-touch earlier source when a complete, uniquely
  // delimited fragment corresponds closely, not merely a nearby sentence.
  // Ordinary distinct adjacent dialogue remains out of the candidate set.
  function closeLongCompound(a,b){
    if(a===b||Math.min(a.length,b.length)<12||Math.max(a.length,b.length)>40||Math.abs(a.length-b.length)>2)return false;
    let prefix=0;while(prefix<Math.min(a.length,b.length)&&a[prefix]===b[prefix])prefix++;
    if(prefix<8||prefix<Math.ceil(Math.min(a.length,b.length)*.6))return false;
    const x=a.slice(prefix),y=b.slice(prefix);let prev=Array.from({length:y.length+1},(_,i)=>i);
    for(let i=0;i<x.length;i++){const next=[i+1];for(let j=1;j<=y.length;j++)next.push(Math.min(next[j-1]+1,prev[j]+1,prev[j-1]+Number(x[i]!==y[j-1])));prev=next}
    return prev.at(-1)<=2;
  }
  function adjacentAlternative(a,b,other,agreed,language,contradictions){
    const k=other.sourceIndex,left=agreed.get(k-1),right=agreed.get(k+1),q=b[k];
    if(!left||!right||right.leftIndex!==left.leftIndex+2)return null;
    const h=left.leftIndex+1,p=a[h],before=a[h-1],after=a[h+1],beforeSupport=b[k-1],afterSupport=b[k+1],offset=other.start-q.start;
    const gap=p.start-other.end,overlap=Math.min(p.end,other.end)-Math.max(p.start,other.start),duration=other.end-other.start,primaryDuration=p.end-p.start;
    const sameSpan=Math.abs(p.start-other.start)<=.2&&Math.abs(p.end-other.end)<=.2&&overlap>=.9*Math.max(duration,primaryDuration);
    if(!sameSpan&&(gap<0||gap>.25)||duration>6||primaryDuration>6||duration>3*primaryDuration||contradictions[0][h-1]>Math.min(other.start,p.start)||contradictions[1][k-1]>q.start||other.start<0||other.end<=other.start||before.end>other.start||Math.max(p.end,other.end)>after.start||beforeSupport.end>q.start||q.end>afterSupport.start||p.start-before.end>10||after.start-p.end>10||q.start-beforeSupport.end>10||afterSupport.start-q.end>10||Math.abs(left.d-offset)>.18||Math.abs(right.d-offset)>.18)return null;
    if(!leadingExpansion(a,b,h,k,1,q.text,language,contradictions))return null;
    const excerpts=[before.text,after.text].map(identity);if(excerpts.some(t=>!nativeText(t,160)||t.isWellFormed?.()===false))return null;
    const {sourceIndex,locallyAligned,...supportRow}=other;
    return {h,supportRow,evidence:{before:excerpts[0],after:excerpts[1]}};
  }
  function leadingExpansion(a,b,h,k,l,supportText,language,contradictions){
    const p=a[h],q={text:supportText};
    if(factBearing(p.text,language)||factBearing(q.text,language))return false;
    const old=norm(p.text).split(' '),next=norm(q.text).split(' '),extra=next.length-old.length;
    // Only the very narrow spoken pattern `interjection, content noun, ...`
    // qualifies for a leading expansion. Generic discourse such as `yes,
    // exactly, ...` is common in distinct back-to-back utterances.
    const lead=language==='de'?/^(?:Ah|Ach|Oh|Aha),\s+(\p{Lu}[\p{Ll}\p{M}]{3,15}),\s+/u:/^(?:Ah|Oh|Aha),\s+(\p{L}[\p{L}\p{M}]{3,15}),\s+/u;
    const leading=lead.exec(q.text),content=leading?.[1];
    if(old.length<2||old.length>10||extra!==2||!content||/^(?:genau|natürlich|okay|richtig|morgen|heute|gestern|wirklich|ja|well|right|exactly|really|okay|sure|today|tomorrow|yesterday)$/iu.test(content)||next.some(w=>!plainWord.test(w)))return false;
    // Do not copy a rolling/repeated leading fragment already present in an
    // adjacent cue, even if the remaining compound correspondence is strong.
    const prefixWords=next.slice(0,extra);if(neighboringPhrase(a,h-1,prefixWords,-1,p.start)||neighboringPhrase(b,k-1,prefixWords,-1,b[k].start))return false;
    let changed=-1,common=false;
    for(let i=0;i<old.length;i++){const word=next[i+extra];if(old[i]===word){if(word.length>=4)common=true;continue}if(changed>=0||!closeLongCompound(old[i],word)||protectedNameWord(old[i],language)||protectedNameWord(word,language))return false;changed=i}
    if(!common||changed<0)return false;
    // Normalized tokens establish lexical correspondence, but they must not
    // authorize changed punctuation or ambiguous pronoun capitalization.
    const shape=t=>identity(t).match(/[\p{L}\p{M}]+|[^\p{L}\p{M}]+/gu)||[],pParts=shape(p.text),qParts=shape(q.text.slice(leading[0].length));
    if(pParts.length!==qParts.length)return false;
    let lexicalAt=0;
    for(let i=0;i<pParts.length;i++){
      const x=pParts[i],y=qParts[i];if(!plainWord.test(x)){if(x!==y)return false;continue}
      if(!plainWord.test(y))return false;
      if(lexicalAt===changed){if(!/^\p{Lu}?[\p{Ll}\p{M}]+$/u.test(x)||!/^\p{Lu}?[\p{Ll}\p{M}]+$/u.test(y)||/^\p{Lu}/u.test(x)!==/^\p{Lu}/u.test(y))return null}
      else if(x!==y&&!(lexicalAt===0&&x.toLowerCase()===y&&/^(?:mein(?:e|en|em|er|es)?|dein(?:e|en|em|er|es)?|unser(?:e|en|em|er|es)?|der|die|das|den|dem|des|my|your|our|the)$/u.test(y)))return false;
      lexicalAt++;
    }
    if(lexicalAt!==old.length)return false;
    let prefix=0;while(prefix<Math.min(old[changed].length,next[changed+extra].length)&&old[changed][prefix]===next[changed+extra][prefix])prefix++;
    const variants=[old[changed],next[changed+extra]];
    // The common prefix may contain the first letters of a compound suffix
    // (Lieblingsge-wicht vs Lieblingsge-richt). Include a few preceding
    // characters in the suffix veto rather than guessing a dictionary split.
    for(let i=Math.max(0,prefix-3);i<=prefix;i++){const tail=old[changed].slice(i);if(tail.length>=4)variants.push(tail)}
    if(oldVariantNearby(a,contradictions[0],h,variants)||oldVariantNearby(b,contradictions[1],k,variants,k+l))return false;
    return true;
  }
  function sameSequenceText(pair){return !!(pair?.k&&pair.l&&identity(pair.primary)===identity(pair.support))}
  function competitionFeatures(){
    const cache=new Map();let chars=0;
    return text=>{
      let value=cache.get(text);if(value)return value;
      value=sequenceFeatures(text);
      // Local FIFO only. No raw tracks or features survive this plan.
      while(cache.size&&(cache.size>=128||chars+text.length>32768)){const first=cache.keys().next().value;chars-=first.length;cache.delete(first)}
      cache.set(text,value);chars+=text.length;return value;
    };
  }
  function sequenceCompeting(a,b,pair,budget,features){
    const source=features(pair.primary),other=features(pair.support),p=a[pair.i],q=b[pair.j],limit=Math.max(.42,pair.score-.045);
    function near(rows,at,count,target,clock){
      const left=sequenceRange(rows,clock-8),right=sequenceRange(rows,clock+8,true);
      if(right-left>48)return true;
      for(let j=left;j<right;j++){let text='';for(let l=1;l<=3&&j+l<=rows.length;l++){
        if(l>1&&rows[j+l-1].start-rows[j+l-2].end>1.5)break;
        text+=(l>1?' ':'')+rows[j+l-1].text;if(text.length>1200)break;
        // Different partition of the already selected same span is not a
        // competing utterance. Do not ignore entirely different nearby cues.
        if(j<at+count&&j+l>at)continue;
        if(--budget.remaining<0)return true;
        // Preserve the same budget consumption even for a rejected time
        // candidate, but avoid normalization/gram construction when timing
        // alone already rules out a competing utterance.
        if(Math.abs(rows[j].start-clock)>Math.abs(rows[at].start-clock)+2.5)continue;
        if(sequenceSimilarity(target,features(text))>=limit)return true;
      }}return false;
    }
    return near(b,pair.j,pair.l,source,p.start)||near(a,pair.i,pair.k,other,q.start);
  }
  function repeatedLongRepair(primary,support,before,after){
    // Real short-word substitutions (leben/kleben) are not reliable lexical
    // corrections. A long near-spelling token must be explicitly repeated in
    // BOTH independently agreed neighboring utterances and keep the raw shape.
    const parts=t=>identity(t).match(/[\p{L}\p{M}]+|[^\p{L}\p{M}]+/gu)||[],a=parts(primary),b=parts(support);if(a.length!==b.length)return null;
    let changed=null,exact=0;for(let i=0;i<a.length;i++){
      if(a[i]===b[i]){if(plainWord.test(a[i]))exact++;continue}
      if(changed||!plainWord.test(a[i])||!plainWord.test(b[i])||!closeLongCompound(norm(a[i]),norm(b[i]))||/^\p{Lu}/u.test(a[i])!==/^\p{Lu}/u.test(b[i]))return null;
      changed={old:a[i],next:b[i]};
    }
    if(exact<2||!changed||![before,after].every(t=>wordsOnly(t).includes(changed.next)))return null;return changed;
  }
  function exactTrailingExpansion(primary,support){
    // A genuinely unfinished cue can acquire a short exact ending from the
    // other source, not a new unrelated sentence or changed existing words.
    if(/[.!?;:]\s*$/u.test(primary)||!/[.!?]\s*$/u.test(support)||!support.startsWith(primary+' '))return false;
    const old=norm(primary).split(' '),tail=support.slice(primary.length).trim(),extra=norm(tail).split(' ');
    // Capitalized additions may be a name/identity claim, and are not licensed
    // by this generic incomplete-clause path. Keep them optional instead.
    return old.length>=4&&extra.length>=1&&extra.length<=2&&extra.every(t=>plainWord.test(t))&&/^[\p{Ll}\p{M}]+(?: [\p{Ll}\p{M}]+)?[.!?]$/u.test(tail);
  }
  function sequenceEvidence(a,b,sequence,position,pair,language,contradictions){
    const p=a[pair.i],supportRows=b.slice(pair.j,pair.j+pair.l),first=supportRows[0],last=supportRows.at(-1),q={start:first.start,end:Math.max(...supportRows.map(r=>r.end)),text:pair.support};
    if(pair.k!==1||pair.score<.5||factBearing(p.text,language)||factBearing(q.text,language))return null;
    // Adjacency of the previous independently agreed group is essential for
    // local disambiguation; the next agreed anchor may be farther away when
    // one transcript omitted dialogue or split it differently.
    const before=sequence[position-1];if(!sameSequenceText(before)||before.i+before.k!==pair.i||before.j+before.l!==pair.j||p.start-a[before.i+before.k-1].end>10||q.start-b[before.j+before.l-1].end>10)return null;
    let after=null;for(let i=position+1;i<sequence.length;i++){const candidate=sequence[i];if(candidate.i>=a.length||candidate.j>=b.length||a[candidate.i].start-p.end>18||b[candidate.j].start-q.end>18)break;if(sameSequenceText(candidate)){after=candidate;break}}
    if(!after)return null;
    // Time is not the alignment search's identity, but automatic display of
    // a lexical change must still refer to the same nearby utterance. A later
    // or widely separated distinct line is a proposal only.
    const gap=p.start-q.end,overlap=Math.min(p.end,q.end)-Math.max(p.start,q.start);
    if(overlap<=.08&&(gap<0||gap>.25||after!==sequence[position+1]||after.i!==pair.i+pair.k||after.j!==pair.j+pair.l||q.end-q.start>3*(p.end-p.start))||Math.abs(p.start-q.start)>2.5||q.end-q.start>6||p.end-p.start>6||supportRows.some((r,i)=>i>0&&(r.start<supportRows[i-1].end-.08||/[.!?]\s*$/u.test(supportRows[i-1].text)))||contradictions[0][pair.i-1]>Math.min(p.start,q.start)||Math.max(p.end,q.end)>(a[pair.i+1]?.start??Infinity))return null;
    const excerpts=[before.primary,after.primary].map(identity);if(excerpts.some(t=>!nativeText(t,160)||t.isWellFormed?.()===false))return null;
    const repaired=repeatedLongRepair(p.text,q.text,...excerpts);
    const repeated=!!repaired&&!protectedNameWord(repaired.old,language)&&!protectedNameWord(repaired.next,language)&&!oldVariantNearby(a,contradictions[0],pair.i,repaired.old)&&!oldVariantNearby(b,contradictions[1],pair.j,repaired.old,pair.j+pair.l);
    const trailingWords=tokenList(q.text.slice(p.text.length));
    const trailing=exactTrailingExpansion(p.text,q.text)&&!neighboringPhrase(a,pair.i+1,trailingWords,1,p.end)&&!neighboringPhrase(b,pair.j+pair.l,trailingWords,1,q.end);
    if(!leadingExpansion(a,b,pair.i,pair.j,pair.l,q.text,language,contradictions)&&!repeated&&!trailing)return null;
    // Retain a source interval only if the existing cache can restore either
    // alternative without overlap. Otherwise display at the observed primary
    // cue interval, which is not an invented support timestamp.
    const span=q.end-q.start,primarySpan=p.end-p.start,sameSpan=Math.abs(p.start-q.start)<=.2&&Math.abs(p.end-q.end)<=.2&&overlap>=.9*Math.max(span,primarySpan);
    const safeTiming=(sameSpan||gap>=0&&gap<=.25)&&span<=3*primarySpan&&contradictions[0][pair.i-1]<=Math.min(p.start,q.start)&&Math.max(p.end,q.end)<=(a[pair.i+1]?.start??Infinity)&&pair.l===1;
    return {evidence:{before:excerpts[0],after:excerpts[1]},supportRow:safeTiming?first:null};
  }
  function nearbySourceNotes(a,b,pair,evidence){
    const p=a[pair.i],q=b[pair.j],supportEnd=Math.max(...b.slice(pair.j,pair.j+pair.l).map(r=>r.end));
    // These are exact complete neighboring source cues, not a reconstruction
    // of spoken audio. The bounds mirror the local alignment evidence window.
    function neighbors(rows,index,direction,edge){
      const out=[];for(let i=index,n=0;n<2&&i>=0&&i<rows.length;n++,i+=direction){
        const cue=rows[i],text=identity(cue.text),distance=direction>0?cue.start-edge:edge-cue.end;
        if(distance>(direction>0?18:10)||!nativeText(text,100)||!text||text.isWellFormed?.()===false)break;
        out.push({...cue,text});
      }return out;
    }
    const afterA=neighbors(a,pair.i+pair.k,1,p.end),afterB=neighbors(b,pair.j+pair.l,1,supportEnd),notes=[];
    const list=rows=>JSON.stringify(rows.map(r=>r.text)),offset=n=>`${n>=0?'+':''}${Math.round(n*10)/10}s`;
    // Report relative cue coverage neutrally: "no primary cue at this time"
    // is an observation about subtitle records, not evidence that speech was
    // omitted. Labels identify source tracks rather than ranking them.
    function following(x,y){
      let note=`Separate next cues (start offsets from candidate end): primary ${offset(x[0].start-p.end)} ${list(x)}; support ${offset(y[0].start-supportEnd)} ${list(y)}.`;
      const earlyA=x.filter(r=>r.end<=y[0].start).length,earlyB=y.filter(r=>r.end<=x[0].start).length;
      if(earlyA||earlyB)note+=` ${earlyA||earlyB} shown ${earlyA?'primary':'support'} cue${(earlyA||earlyB)===1?' ends':'s end'} before the other track's next cue.`;
      return note;
    }
    if(afterA.length&&afterB.length&&!(afterA.length===1&&afterB.length===1&&afterA[0].text===evidence.after&&afterB[0].text===evidence.after)){let note=following(afterA,afterB);if(!nativeText(note,240))note=following(afterA.slice(0,1),afterB.slice(0,1));if(nativeText(note,240))notes.push(note)}
    const beforeA=neighbors(a,pair.i-1,-1,p.start),beforeB=neighbors(b,pair.j-1,-1,q.start);
    // If the immediate preceding cue was already supplied as the agreed
    // anchor, skip just that redundant text. Keep the prior complete cue(s).
    if(beforeA[0]?.text===evidence.before&&beforeB[0]?.text===evidence.before){beforeA.shift();beforeB.shift()}
    if(beforeA.length&&beforeB.length){const note=`Separate previous cues (oldest first): primary ${list(beforeA.reverse())}; support ${list(beforeB.reverse())}.`;if(nativeText(note,Math.min(160,340-(notes[0]?.length||0))))notes.push(note)}
    return notes;
  }
  function overlaySequence(a,b,rows,language){
    const sequence=sequenceAlignment(a,b),conflicts=['de','en'].includes(language)?[nearbyIndex(a),nearbyIndex(b)]:null,used=new Set(),covered=new Set(),unmatchedSupport=new Set(),competitionBudget={remaining:30000},features=competitionFeatures();
    let notesRemaining=64*1024; // optional only; checkpoint has its own total bound
    function attachNotes(row,pair){
      if(!notesRemaining)return;const notes=nearbySourceNotes(a,b,pair,row.evidence),size=notes.reduce((n,t)=>n+t.length,0);
      if(size&&size<=notesRemaining){row.evidence.notes=notes;notesRemaining-=size}
    }
    function clear(row){row.support='';row.reason='';delete row.evidence;delete row.supportRow}
    for(let i=0;i<sequence.pairs.length;i++){
      const pair=sequence.pairs[i];if(!pair.k){for(let j=pair.j;j<pair.j+pair.l;j++)unmatchedSupport.add(j);continue}
      for(let h=pair.i;h<pair.i+pair.k;h++)covered.add(h);
      if(!pair.l){for(let h=pair.i;h<pair.i+pair.k;h++)clear(rows[h]);continue}
      for(let j=pair.j;j<pair.j+pair.l;j++)used.add(j);
      if(pair.k>1){
        const parts=a.slice(pair.i,pair.i+pair.k).map(r=>r.text.match(/\S+/gu)||[]),tokens=pair.support.match(/\S+/gu)||[],original=parts.flat();
        // Without exact normalized token boundaries, never distribute one
        // supporting span among multiple primary IDs or duplicate it.
        let at=0;for(let h=0;h<pair.k;h++){const row=rows[pair.i+h];clear(row);if(tokens.length===original.length&&original.every((t,k)=>norm(t)===norm(tokens[k]))){row.support=tokens.slice(at,at+parts[h].length).join(' ');row.reason='sequence-split';at+=parts[h].length}}
        continue;
      }
      const row=rows[pair.i];
      if(row.support===pair.support&&row.evidence){
        attachNotes(row,pair);
        continue; // existing strict name/near-touch proof
      }
      clear(row);
      if(!equivalent(pair.primary,pair.support)&&sequenceCompeting(a,b,pair,competitionBudget,features))continue;
      row.support=pair.support;row.reason='sequence';
      const admitted=conflicts&&sequenceEvidence(a,b,sequence.pairs,i,pair,language,conflicts);if(admitted){row.evidence=admitted.evidence;attachNotes(row,pair);if(admitted.supportRow){row.supportRow=admitted.supportRow;row.reason='source-expansion'}}
    }
    // A supporting cue consumed by sequence alignment cannot survive the
    // older timing planner as an additional independent gap insertion.
    // A skipped work-budget/ambiguous block has no sequence ownership.
    // Never resurrect its old timing-only candidates or support gaps.
    for(let i=0;i<a.length;i++)if(!covered.has(i))clear(rows[i]);
    const retained=rows.filter(r=>r.id<a.length||unmatchedSupport.has(r.id-a.length)&&!used.has(r.id-a.length)).sort((x,y)=>x.start-y.start||x.id-y.id);
    // Every optional source interval must be independently restorable even if
    // a genuinely unmatched old gap or another alternate remains nearby.
    // Check both possible intervals in linear time; keep primary timing on
    // any collision. The text proposal remains eligible.
    const starts=retained.map(r=>Math.min(r.start,r.supportRow?.start??r.start)),ends=retained.map(r=>Math.max(r.end,r.supportRow?.end??r.end));
    let last=-Infinity;const right=new Array(retained.length);let next=Infinity;for(let i=retained.length-1;i>=0;i--){right[i]=next;next=Math.min(next,starts[i])}
    for(let i=0;i<retained.length;i++){const r=retained[i];if(r.reason==='source-expansion'&&r.supportRow&&(last>starts[i]||right[i]<ends[i])){delete r.supportRow;r.reason='sequence'}last=Math.max(last,ends[i])}
    // Count only paired source alternatives that could not safely be
    // attributed to the primary cues; ordinary exact matches and explicit
    // unmatched primary rows are not ambiguity. Work-budget-aborted blocks
    // are a separate, disjoint count. These diagnostics do not admit text.
    let ambiguousPrimary=0;for(const p of sequence.pairs)if(p.k&&p.l)for(let h=p.i;h<p.i+p.k;h++)if(!rows[h].support)ambiguousPrimary++;
    return {rows:retained,alignmentCoverage:{primaryCues:a.length,skippedBlocks:sequence.skipped,skippedPrimary:sequence.skippedPrimary,ambiguousPrimary}};
  }
  function independentNameEvidence(a,b,h,other,agreed,language,aliases,contradictions){
    const p=a[h],q=b[other.sourceIndex],primary=identity(p.text),support=identity(q.text);
    if(!['de','en'].includes(language)||!other.locallyAligned||numeric(primary)!==numeric(support)||Math.abs(p.start-other.start)>.2||Math.abs(p.end-other.end)>.2)return null;
    const intersection=Math.min(p.end,other.end)-Math.max(p.start,other.start);if(intersection<.9*Math.max(p.end-p.start,other.end-other.start))return null;
    const beforeWords=primary.split(' '),afterWords=support.split(' ');if(beforeWords.length!==afterWords.length||beforeWords.length<4||beforeWords.length>40)return null;
    const changed=beforeWords.reduce((ids,t,i)=>t!==afterWords[i]?[...ids,i]:ids,[]);if(changed.length!==1)return null;
    const at=changed[0],old=beforeWords[at],next=afterWords[at];
    if(!nameToken.test(old)||!nameToken.test(next)||protectedNameWord(old,language)||protectedNameWord(next,language)||!similarNameSpelling(old,next))return null;
    // Do not touch any caption carrying explicit negation/numeric content in
    // this initial policy. Other words are exact anyway; fail conservatively.
    if(factBearing(primary,language)||factBearing(support,language))return null;
    // In German both name-shaped tokens ending in an ordinary infinitive
    // suffix are not distinctive enough (e.g. Leben/Kleben as names or verbs).
    if(language==='de'&&/(?:en|ern|eln)$/iu.test(old)&&/(?:en|ern|eln)$/iu.test(next))return null;
    // Contradictions need not be unique, agreed, or well aligned. Any nearby
    // exact old token in either source, including repeated surname references
    // and case/diacritic variants, defeats automatic correction.
    if(oldVariantNearby(a,contradictions[0],h,old)||oldVariantNearby(b,contradictions[1],other.sourceIndex,old))return null;
    const candidates=[];
    for(const start of [at-1,at]){const finish=start+2;if(start<1||finish>=afterWords.length)continue;
      const name=afterWords.slice(start,finish),oldName=beforeWords.slice(start,finish),marked=personMarker.test(afterWords[start-1]),alias=aliases?.get(oldName.join(' '))===name.join(' '),prefix=marked?start-2:start-1;
      // Two capitalized words alone are not proof of a person (e.g. Schloss
      // Burg / Schloss Berg). Require a literal person title or an explicit
      // verified alias mapping, and unchanged lowercase context on both sides.
      if((!marked&&!alias)||prefix<0||!name.every(t=>nameToken.test(t)&&!protectedNameWord(t,language)))continue;
      const context=afterWords.slice(prefix,finish+1);
      if(!plainWord.test(context[0])||!plainWord.test(context.at(-1))||!/^\p{Ll}/u.test(context[0])||!/^\p{Ll}/u.test(context.at(-1))||Math.max(context[0].length,context.at(-1).length)<4||Math.min(context[0].length,context.at(-1).length)<2)continue;
      let before='',after='';const offset=other.start-q.start;
      for(let k=Math.max(0,h-3);k<=Math.min(a.length-1,h+3);k++){if(k===h)continue;const anchor=agreed.get(k);if(!anchor||Math.abs(anchor.rightIndex-other.sourceIndex)>3||Math.abs(anchor.d-offset)>.18)continue;
        const l=a[k],r=b[anchor.rightIndex],earlier=k<h;
        if(earlier?(l.end>p.start||r.end>q.start||p.start-l.end>10||anchor.rightIndex>=other.sourceIndex):(l.start<p.end||r.start<q.end||l.start-p.end>10||anchor.rightIndex<=other.sourceIndex))continue;
        // Both independently acquired tracks agree on the entire neighboring
        // cue (the anchor map already guarantees unique exact text).
        if(identity(l.text)!==identity(r.text))continue;
        const excerpt=matchingExcerpt(l.text,context);if(!excerpt)continue;
        if(earlier)before=excerpt;else if(!after)after=excerpt;
      }
      if(before&&after)candidates.push({before,after});
    }
    return candidates.length===1?candidates[0]:null;
  }
  // Reuse the existing bounded native context field. Send only complete
  // agreed excerpts; if a batch has no room, it gets no lexical auto-admission.
  function batchContext(base,rows,batch){
    let context=base;const corroborated=new Set(),byId=rows instanceof Map?rows:new Map(rows.filter(r=>r.evidence).map(r=>[r.id,r])),size=batch.reduce((n,r)=>n+r.primary.length+r.support.length,0);
    for(const item of batch){const e=byId.get(item.id)?.evidence;if(!e)continue;
      const addition=`\nAgreed nearby item ${item.id} (context only): before: ${e.before}; after: ${e.after}`;
      if(context.length+addition.length>1000||context.length+addition.length+size>6000||!nativeText(addition,1000))continue;
      context+=addition;corroborated.add(item.id);
    }
    // First fit every mandatory agreed excerpt above. Optional context cannot
    // displace any admitted item, change the batch, or authorize a correction.
    // Spend any remaining space on following cues across items before older
    // preceding context; each note is balanced and complete or omitted.
    for(let n=0;n<2;n++)for(const item of batch){
      if(!corroborated.has(item.id))continue;
      const note=byId.get(item.id)?.evidence?.notes?.[n];if(!note||!nativeText(note,240))continue;
      const addition=`\nNearby source item ${item.id} (context only): ${note}`;
      if(context.length+addition.length>1000||context.length+addition.length+size>6000)continue;
      context+=addition;
    }
    return {context,corroborated};
  }
  function boundedCorrection(primary,support,text){
    if(typeof text!=='string'||!text.trim()||text.length>1200||text.includes('\0'))return false;
    if(numeric(primary||support)!==numeric(text))return false;
    const a=norm(primary||support).split(' '),b=norm(text).split(' ');if(a.length!==b.length)return false;
    let changes=0;for(let i=0;i<a.length;i++){if(a[i]===b[i])continue;if(++changes>2||!oneEdit(a[i],b[i])||/\d/u.test(a[i]+b[i])||protectedWords.test(a[i])||protectedWords.test(b[i]))return false}return true;
  }
  function singleTrackProposal(primary,text,language){
    if(!['de','en'].includes(language)||!primary||!text||primary===text||factBearing(primary,language)||factBearing(text,language))return false;
    const words=t=>Array.from(t.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu),m=>m[0]);
    const a=words(primary),b=words(text);if(a.length!==b.length)return false;
    const changes=a.reduce((n,w,i)=>w===b[i]?n:[...n,i],[]);if(changes.length!==1)return false;
    const k=changes[0],x=a[k],y=b[k];if(Math.min(x.length,y.length)<3||!plainWord.test(x)||!plainWord.test(y)||/^\p{Lu}/u.test(x)!==/^\p{Lu}/u.test(y)||protectedNameWord(x,language)||protectedNameWord(y,language))return false;
    // Whole-text raw edit: no punctuation, spacing, separate case or word
    // boundary change. NFC is only for the fact screen, not rewrite authority.
    let left=0,right=0;while(left<Math.min(primary.length,text.length)&&primary[left]===text[left])left++;
    while(left+right<Math.min(primary.length,text.length)&&primary[primary.length-1-right]===text[text.length-1-right])right++;
    const old=primary.slice(left,primary.length-right),next=text.slice(left,text.length-right);
    return Math.max(old.length,next.length)===1&&(!old||/^\p{L}$/u.test(old))&&(!next||/^\p{L}$/u.test(next));
  }
  function batches(rows,reviewAll=false,contextLength=0){const out=[];let batch=[],length=0;
    for(const r of rows){const primary=r.primary?.text||'',support=r.support;if(!primary||(!reviewAll&&(!support||equivalent(primary,support))))continue;
      if(!nativeText(primary,1200)||!nativeText(support,1200))continue;
      const size=primary.length+support.length;if(batch.length>=8||length+size+contextLength>6000){out.push(batch);batch=[];length=0}batch.push({id:r.id,primary,support});length+=size;
    }if(batch.length)out.push(batch);return out;
  }
  function apply(rows,items,batch,corroborated=new Set(),language=''){
    if(!Array.isArray(items)||items.length!==batch.length)return false;
    const byId=new Map(batch.map(x=>[x.id,x])),seen=new Set(),proposals=[];
    for(const item of items){
      if(!item||Object.keys(item).length!==3||!byId.has(item.id)||seen.has(item.id)||!['primary','support','corrected','review'].includes(item.decision)||!nativeText(item.text,1200)||!item.text.trim())return false;
      const x=byId.get(item.id);seen.add(item.id);let proposal=item.text.trim();
      if(item.decision==='primary'&&(!x.primary||proposal!==x.primary))return false;
      if(item.decision==='review'&&proposal!==(x.primary||x.support))return false;
      if(item.decision==='support'&&(proposal!==x.support||!proposal))return false;
      if(item.decision==='corrected'&&!(proposal===x.primary||proposal===x.support||(x.support?boundedCorrection(x.primary,x.support,proposal):singleTrackProposal(x.primary,proposal,language))))proposal='';
      if(item.decision==='review'&&proposal!==x.primary&&proposal!==x.support&&!boundedCorrection(x.primary,x.support,proposal))proposal='';
      proposals.push({id:item.id,x,proposal,decision:item.decision});
    }
    const rowById=new Map(rows.map(r=>[r.id,r]));
    for(const {id,x,proposal,decision} of proposals){const r=rowById.get(id);if(!r)continue;
      if(decision!=='primary'&&decision!=='review'&&proposal&&safeAutomatic(x.primary,x.support,proposal)&&!equivalent(x.primary,proposal)){r.text=proposal;continue}
      if(decision==='support'&&proposal===x.support&&r.primary?.text===x.primary&&r.support===x.support&&r.evidence&&corroborated.has(id)){setRowText(r,proposal);continue}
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
  function setRowText(r,text){
    r.text=text;if(r.reason!=='source-expansion')return;
    const source=text===r.supportRow?.text?r.supportRow:r.primary;
    if(source){r.start=source.start;r.end=source.end}
  }
  function materialize(rows){return rows.map(r=>{
    if(r.primary&&r.text===r.primary.text)return r.primary;
    if(r.supportRow&&r.text===r.supportRow.text)return r.supportRow;
    const words=mappedWords(r.primary,r.text);return {start:r.start,end:r.end,text:r.text,...(words?{words}:{})};
  }).filter(r=>r.text)}
  // Export only the materialized playback track. Do not clean/deduplicate it
  // again: overlapping cues, accepted edits and source timing are deliberate.
  function serializeSrt(rows){
    if(!Array.isArray(rows)||!rows.length)throw Error('empty_track');
    const stamp=ms=>`${String(Math.floor(ms/3600000)).padStart(2,'0')}:${String(Math.floor(ms/60000)%60).padStart(2,'0')}:${String(Math.floor(ms/1000)%60).padStart(2,'0')},${String(ms%1000).padStart(3,'0')}`;
    const cues=rows.map(({start,end,text})=>{
      if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||typeof text!=='string'||!text.trim())throw Error('invalid_timing');
      const a=Math.round(start*1000),b=Math.max(a+1,Math.round(end*1000));
      if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b))throw Error('invalid_timing');
      // Blank lines are SRT record separators, and literal angle brackets
      // must not become subtitle formatting markup on import.
      const body=text.replace(/\r\n?/g,'\n').split('\n').filter(line=>line.trim()).join('\r\n').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      return {start,a,b,body};
    }).sort((x,y)=>x.start-y.start);
    return cues.map(({a,b,body},i)=>`${i+1}\r\n${stamp(a)} --> ${stamp(b)}\r\n${body}\r\n`).join('\r\n');
  }
  function srtFilename(title,id,language,partial=false){
    const encoder=new TextEncoder(),safe=(value,limit)=>{
      let text='',bytes=0;
      for(const c of String(value||'').replace(/[<>:"/\\|?*\p{C}]/gu,' ').replace(/\s+/gu,' ').trim()){
        bytes+=encoder.encode(c).length;if(bytes>limit)break;text+=c;
      }
      return text.replace(/[ .]+$/u,'');
    };
    return `${safe(title,140)||'Subtitle Mine'} - ${safe(id,32)||'video'} - ${safe(language,16)||'und'} - smart-merge${partial?'-partial-review':''}.srt`;
  }
  async function digest(value){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')}
  function validNative(payload){
    if(!payload||typeof payload!=='object')return false;if(payload.type==='smart_merge_context')return Object.keys(payload).length===1;
    return Object.keys(payload).length===5&&payload.type==='smart_merge'&&typeof payload.fingerprint==='string'&&/^[0-9a-f]{32}$/.test(payload.fingerprint)&&supported.has(payload.language)&&nativeText(payload.context,1000)&&Array.isArray(payload.items)&&payload.items.length>=1&&payload.items.length<=8&&new Set(payload.items.map(i=>i?.id)).size===payload.items.length&&payload.items.every(i=>i&&Object.keys(i).length===3&&Number.isInteger(i.id)&&i.id>=0&&i.id<40000&&nativeText(i.primary,1200)&&nativeText(i.support,1200)&&!!(i.primary.trim()||i.support.trim()))&&payload.items.reduce((n,i)=>n+i.primary.length+i.support.length,0)+payload.context.length<=6000;
  }
  globalThis.SubtitleMineSmartMerge={version,legacySequenceVersion,legacyAdjacentVersion,legacyEvidenceVersion,legacyVersion,lang,supported,nativeText,clean,parseSite,parseUpload,alignment,sequenceAlignment,plan,batches,batchContext,apply,setRowText,materialize,actionableReview,pruneReviews,pruneCachedGaps,serializeSrt,srtFilename,digest,validNative};
})();
