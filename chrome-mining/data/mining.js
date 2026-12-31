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
        const start=text.length; text+=cue.text; return {cue,start,end:text.length};
      });
      let cursor=0;
      for(const row of sentences.segment(text)) {
        const sentence=row.segment.trim();
        if(!sentence) continue;
        const start=row.index+row.segment.indexOf(sentence), end=start+sentence.length;
        const complete=/[.!?。！？…][\p{Pe}\p{Pf}"'”’]*$/u.test(sentence);
        while(cursor<positions.length && positions[cursor].end<=start) cursor++;
        for(let i=cursor;i<positions.length && positions[i].start<end;i++) {
          const p=positions[i], left=Math.max(start,p.start), right=Math.min(end,p.end);
          if(left>=right) continue;
          const raw=text.slice(left,right), part=raw.trim(); if(!part) continue;
          const from=left+raw.indexOf(part), to=from+part.length;
          const cue=p.cue, span=cue.end-cue.start;
          const timeAt=pos=>cue.start+span*(pos-p.start)/cue.text.length;
          out.push({start:timeAt(from),end:timeAt(to),text:part,
            sentence:complete?sentence:part,offset:complete?from-start:0});
        }
      }
    }
    return out;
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
  globalThis.SubtitleMine = {miningCues,selectedPayload,validPayload,words};
})();
