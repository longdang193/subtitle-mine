// Local, source-grounded alignment. AI never receives or creates timings.
(() => {
  const version='smart-merge-v1',maxRows=20000,maxBytes=8*1024*1024;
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
  function anchors(rows){const map=new Map();for(const r of rows){const t=norm(r.text);if(t.length<8)continue;map.set(t,map.has(t)?null:r)}return map}
  function alignment(a,b){
    const left=anchors(a),right=anchors(b),samples=[];
    for(const [text,x] of left){const y=right.get(text);if(x&&y&&Math.abs(x.start-y.start)<=10&&Math.abs((x.end-x.start)-(y.end-y.start))<=.7)samples.push({d:x.start-y.start,t:x.start})}
    if(samples.length<3)return {offset:0,confident:false};
    const ranked=samples.map(x=>x.d).sort((a,b)=>a-b),mid=ranked[Math.floor(ranked.length/2)],inliers=samples.filter(x=>Math.abs(x.d-mid)<=.18),spread=Math.max(...inliers.map(x=>x.t))-Math.min(...inliers.map(x=>x.t));
    return inliers.length>=3&&inliers.length>=samples.length*.8&&spread>=6?{offset:mid,confident:true}:{offset:0,confident:false};
  }
  function plan(primary,support){
    const a=clean(primary),b=support?.length?clean(support):[],align=alignment(a,b),out=a.map((r,id)=>({id,primary:r,support:'',reason:'',start:r.start,end:r.end,text:r.text}));
    // Connect overlapping intervals only when matching coverage is plausible.
    // A wide supporting cue must not be copied to each narrower primary cue.
    let i=0,j=0;const pairs=new Map(),used=new Set();
    const adjusted=b.map(r=>({...r,start:r.start+align.offset,end:r.end+align.offset,...(r.words?{words:r.words.map(w=>({...w,time:w.time+align.offset}))}:{})}));
    for(const [k,x] of adjusted.entries()){
      while(i<a.length&&a[i].end<=x.start+.06)i++;
      const hits=[];for(j=i;j<a.length&&a[j].start<x.end-.06;j++){
        if(j-i>64)throw Error('ambiguous_track');if(Math.min(a[j].end,x.end)-Math.max(a[j].start,x.start)>.08)hits.push(j);
      }
      if(hits.length!==1){if(hits.length){
        for(const h of hits)used.add(h);
        const parts=hits.map(h=>a[h].text.match(/\S+/gu)||[]),tokens=x.text.match(/\S+/gu)||[],joined=parts.flat();
        // If a supporting cue covers several source chunks, an exact token
        // sequence already agrees. For near-identical equal-length sequences,
        // partition only at existing primary token boundaries, never timings.
        if(norm(joined.join(' '))===norm(x.text))continue;
        let diffs=0;const sameLength=joined.length===tokens.length&&tokens.length&&joined.every((t,k)=>norm(t)===norm(tokens[k])||++diffs<=2);
        if(sameLength&&Math.abs(a[hits[0]].start-x.start)<=.5&&Math.abs(a[hits.at(-1)].end-x.end)<=.5){
          let cursor=0;for(let k=0;k<hits.length;k++){const h=hits[k];out[h].support=tokens.slice(cursor,cursor+parts[k].length).join(' ');out[h].reason='split';cursor+=parts[k].length}
        }else out[hits[0]].review={proposal:'',reason:'Supporting text spans several primary chunks; boundaries are ambiguous. Keep the original or edit after listening.'};
        continue;
      }
        // Missing captions require several reliable matching timing anchors and
        // must fit wholly in a genuine gap. Use only a source cue's own time.
        if(hits.length===0&&align.confident&&x.start>=0&&x.end>x.start&&(!a[i-1]||a[i-1].end<=x.start)&&(!a[i]||a[i].start>=x.end)&&
          !(a[i-1]&&x.start-a[i-1].end<.75&&norm(a[i-1].text)===norm(x.text))&&!(a[i]&&a[i].start-x.end<.75&&norm(a[i].text)===norm(x.text)))
          out.push({id:a.length+k,primary:null,support:x.text,reason:'gap',supportRow:x,start:x.start,end:x.end,text:x.text});
        continue;
      }
      const h=hits[0];if(!pairs.has(h))pairs.set(h,[]);pairs.get(h).push(x);
    }
    for(const [h,rows] of pairs){if(used.has(h))continue;
      const p=a[h],first=rows[0],last=rows.at(-1),coverage=rows.reduce((n,x)=>n+Math.max(0,Math.min(p.end,x.end)-Math.max(p.start,x.start)),0);
      if(Math.abs(first.start-p.start)>.5||Math.abs(last.end-p.end)>.5||coverage<(p.end-p.start)*.65)continue;
      const text=rows.map(r=>r.text).join(' ');if(text.length>1200)continue;out[h].support=text;out[h].reason=rows.length>1?'split':'matched';
    }
    return {align,rows:out.sort((x,y)=>x.start-y.start||x.id-y.id)};
  }
  // Match exact source text after normalization; factual words and numbers
  // are not automatically replaced. A single supported lowercase Latin insertion/deletion typo may
  // be accepted only if it cannot affect a protected numeric/negation token.
  const protectedWords=/^(?:\d|no$|not$|never$|none$|nicht$|nie$|kein|ohne$|weder$|nein$|sans$|pas$|nunca$|kh[oô]ng$)/iu;
  function oneEdit(a,b){if(Math.abs(a.length-b.length)>1)return false;let i=0,j=0,n=0;while(i<a.length&&j<b.length){if(a[i]===b[j]){i++;j++;continue}if(++n>1)return false;if(a.length>=b.length)i++;if(b.length>=a.length)j++}return n+(a.length-i)+(b.length-j)<=1}
  const numeric=t=>(t.match(/[+\-]?\d[\d.,:/%+-]*/gu)||[]).join('|');
  function safeAutomatic(primary,support,text){
    if(!primary||!text||numeric(primary)!==numeric(text))return false;if(norm(primary)===norm(text))return !(/[?!]/.test(primary)!==/[?!]/.test(text));
    if(!support||norm(text)!==norm(support))return false;
    const a=primary.match(/[\p{L}\p{M}\p{N}]+/gu)||[],b=text.match(/[\p{L}\p{M}\p{N}]+/gu)||[];
    if(a.length!==b.length)return false;let differences=0;
    for(let i=0;i<a.length;i++){if(a[i].toLowerCase()===b[i].toLowerCase())continue;
      if(++differences>1||a[i].length<5||b[i].length<5||Math.abs(a[i].length-b[i].length)!==1||!/^[\p{Script=Latin}\p{M}]+$/u.test(a[i])||!/^[\p{Script=Latin}\p{M}]+$/u.test(b[i])||a[i]!==a[i].toLowerCase()||b[i]!==b[i].toLowerCase()||protectedWords.test(a[i])||protectedWords.test(b[i])||!oneEdit(a[i],b[i]))return false;
    }return differences===1;
  }
  function boundedCorrection(primary,support,text){
    if(typeof text!=='string'||!text.trim()||text.length>1200||text.includes('\0'))return false;
    if(numeric(primary||support)!==numeric(text))return false;
    const a=norm(primary||support).split(' '),b=norm(text).split(' ');if(a.length!==b.length)return false;
    let changes=0;for(let i=0;i<a.length;i++){if(a[i]===b[i])continue;if(++changes>2||!oneEdit(a[i],b[i])||/\d/u.test(a[i]+b[i])||protectedWords.test(a[i])||protectedWords.test(b[i]))return false}return true;
  }
  function batches(rows,reviewAll=false,contextLength=0){const out=[];let batch=[],length=0;
    for(const r of rows){const primary=r.primary?.text||'',support=r.support;if(!primary||!nativeText(primary,1200)||!nativeText(support,1200)||(!reviewAll&&(!support||primary===support)))continue;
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
      if(decision==='primary'){if(x.support&&!safeAutomatic(x.primary,x.support,x.support))r.review={proposal:x.primary,reason:'Sources differ in meaning; original retained.'};continue}
      if(decision!=='review'&&proposal&&safeAutomatic(x.primary,x.support,proposal)){r.text=proposal;continue}
      if(x.support&&x.primary!==x.support||proposal&&proposal!==x.primary||decision==='review')r.review={proposal,reason:'Choose the source or edit after listening.'};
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
  globalThis.SubtitleMineSmartMerge={version,lang,supported,nativeText,clean,parseUpload,alignment,plan,batches,apply,materialize,digest,validNative};
})();
