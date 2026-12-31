// Source-grounded sentence and exact UTF-16 range extraction. No inference or AI.
(() => {
  const maxSentence = 4000, maxExpression = 300;
  function validPayload(p) {
    return p && Object.keys(p).length === 5 && p.type === 'mine' &&
      typeof p.sentence === 'string' && typeof p.expression === 'string' &&
      p.sentence.trim() && p.expression.trim() && p.sentence.length <= maxSentence &&
      p.expression.length <= maxExpression && !p.sentence.includes('\0') && !p.expression.includes('\0') &&
      Number.isInteger(p.start) && Number.isInteger(p.end) && p.start >= 0 &&
      p.end > p.start && p.end <= p.sentence.length && p.sentence.slice(p.start,p.end) === p.expression &&
      !/[\uDC00-\uDFFF]/u.test(p.sentence[p.start]) && !/[\uD800-\uDBFF]/u.test(p.sentence[p.end-1]);
  }
  function segmenter(lang, granularity) {
    try { return new Intl.Segmenter(lang || undefined, {granularity}); }
    catch { return new Intl.Segmenter(undefined, {granularity}); }
  }
  // Groups only contiguous actual captions. Preserve each displayed cue's position
  // in the joined source, including repeated identical words. A gap or missing
  // sentence-ending punctuation falls back to the actual cue.
  const completeSentence=sentence=>/[.!?。！？…][\p{Pe}\p{Pf}"'”’]*$/u.test(sentence);
  function miningCues(pieces, lang) {
    const groups = [];
    let group = [], length = 0;
    for (const cue of pieces) {
      if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.end <= cue.start ||
          typeof cue.text !== 'string' || !cue.text.trim() || cue.text.length > maxSentence) continue;
      const prev = group.at(-1);
      if (prev && (cue.start < prev.start || cue.start-prev.end > 2 || length+cue.text.length+1 > maxSentence)) {
        groups.push(group); group=[]; length=0;
      }
      group.push(cue); length+=cue.text.length+1;
    }
    if (group.length) groups.push(group);
    const out=[];
    const sentences=segmenter(lang,'sentence');
    for (const block of groups) {
      let text='';
      const positions=block.map(cue=>{
        if(text && !(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(text) &&
          /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(cue.text))) text+=' ';
        const start=text.length; text+=cue.text; return {cue,start,end:text.length,parts:[]};
      });
      let cursor=0;
      for(const row of sentences.segment(text)) {
        const sentence=row.segment.trim();
        if(!sentence) continue;
        const start=row.index+row.segment.indexOf(sentence), end=start+sentence.length;
        const complete=completeSentence(sentence);
        while(cursor<positions.length && positions[cursor].end<=start) cursor++;
        for(let i=cursor;i<positions.length && positions[i].start<end;i++) {
          const p=positions[i], left=Math.max(start,p.start), right=Math.min(end,p.end);
          if(left>=right) continue;
          const raw=text.slice(left,right), part=raw.trim(); if(!part) continue;
          const from=left+raw.indexOf(part), to=from+part.length;
          p.parts.push({from:from-p.start,text:part,
            sentence:complete?sentence:part,offset:complete?from-start:0});
        }
      }
      for(const {cue,parts} of positions) {
        if(!parts.length)continue;
        // A sentence boundary is a single shared timestamp, including the
        // whitespace that was trimmed from the displayed fragments.
        const span=cue.end-cue.start;
        const bounds=[cue.start,...parts.slice(1).map(part=>cue.start+span*part.from/cue.text.length),cue.end];
        // Real JSON3 chunks can begin at a sentence boundary. Use those anchors
        // only if all chunk times and placements describe a valid source cue.
        // Leave unanchored cuts proportionally spaced between the real anchors.
        if(parts.length>1&&cue.words?.length) {
          let cursor=0,last=cue.start,valid=true;
          const times=new Map();
          for(const word of cue.words) {
            const at=typeof word.text==='string'&&word.text?cue.text.indexOf(word.text,cursor):-1;
            if(at<0||!Number.isFinite(word.time)||word.time<last) {valid=false;break}
            // The shared parser clips overlapping raw cues at the next cue's
            // start; a trailing chunk outside that clipped window is not a
            // usable anchor, but must not invalidate earlier real timestamps.
            if(word.time>=cue.end)break;
            times.set(at,word.time);cursor=at+word.text.length;last=word.time;
          }
          if(valid) {
            const anchors=[[0,0,cue.start]];
            for(let i=1;i<parts.length;i++) {
              const time=times.get(parts[i].from);
              if(time!==undefined && time>anchors.at(-1)[2])anchors.push([i,parts[i].from,time]);
            }
            anchors.push([parts.length,cue.text.length,cue.end]);
            for(let j=1;j<anchors.length;j++) {
              const [i0,pos0,t0]=anchors[j-1],[i1,pos1,t1]=anchors[j];
              bounds[i0]=t0;bounds[i1]=t1;
              for(let i=i0+1;i<i1;i++)bounds[i]=t0+(t1-t0)*(parts[i].from-pos0)/(pos1-pos0);
            }
          }
        }
        parts.forEach(({from,...part},i)=>out.push({...part,start:bounds[i],end:bounds[i+1]}));
      }
    }
    return out;
  }
  // The actual preceding subtitle remains selectable in silence. Unlike
  // activeLine this uses only start times and returns -1 before the first cue.
  function displayedLine(cues,time) {
    let lo=0,hi=cues.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(cues[mid].start<=time)lo=mid+1;else hi=mid}
    return lo-1;
  }
  function selectedPayload(cue, from, to) {
    if(!cue || !Number.isInteger(from)||!Number.isInteger(to)||from<0||to>cue.text.length||to<=from) return null;
    const p={type:'mine',sentence:cue.sentence,expression:cue.text.slice(from,to),
      start:cue.offset+from,end:cue.offset+to};
    return validPayload(p)?p:null;
  }
  function words(text,lang) {
    return [...segmenter(lang,'word').segment(text)].map(x=>({text:x.segment,start:x.index,end:x.index+x.segment.length,word:!!x.isWordLike}));
  }
  globalThis.SubtitleMine = {miningCues,displayedLine,selectedPayload,validPayload,words,completeSentence};
})();
