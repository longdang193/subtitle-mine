// A listening pause is based on actual timed source cues, never guessed from
// the synthetic timestamps assigned to live DOM caption fragments.
(() => {
  const mode=value=>['chunk','sentence'].includes(value)?value:'off';
  function plan(raw,cues){
    const rows=raw.filter(c=>Number.isFinite(c.start)&&Number.isFinite(c.end)&&c.end>c.start&&typeof c.text==='string'&&c.text.trim()&&c.text.length<=4000)
      .sort((a,b)=>a.start-b.start);
    // Do not stop midway through an overlapping speaker's cue.
    const groups=[];
    for(const row of rows){
      const last=groups.at(-1);
      if(last&&row.start<last.end){last.end=Math.max(last.end,row.end);last.overlap=true}
      else groups.push({start:row.start,end:row.end,overlap:false});
    }
    const sentence=[];let g=0;
    for(const cue of cues){
      while(g<groups.length&&groups[g].end<cue.end)g++;
      if(!cue.nativeOnly&&!cue.incomplete&&groups[g]&&!groups[g].overlap&&cue.offset+cue.text.length===cue.sentence.length&&
        SubtitleMine.completeSentence(cue.sentence)&&cue.end>cue.start)sentence.push(cue.end);
    }
    return {chunk:groups.map(g=>g.end),sentence};
  }
  function nextAfter(ends,time){
    let lo=0,hi=ends.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(ends[mid]<=time)lo=mid+1;else hi=mid}
    return ends[lo];
  }
  function create(){
    let ends=null,target,held=null,lastTime,consumed=null;
    function reset(){ends=null;target=undefined;held=null;lastTime=undefined;consumed=null}
    function sample(list,time,playing,{resetClock=false,resume=false}={}){
      if(!list?.length||!Number.isFinite(time)){reset();return {}}
      // A paused media clock can settle a fraction of a frame behind the
      // just-consumed boundary. A genuine seek still resets via resetClock;
      // a small backward correction must not re-arm the same pause forever.
      const smallCorrection=consumed!==null&&time>=consumed-.1&&
        (lastTime-time<=.1||(held!==null&&time<=consumed+.1));
      if(ends!==list||resetClock||(time<lastTime&&!smallCorrection)){reset();ends=list}
      if(resume){held=null;target=undefined}
      lastTime=time;
      if(!playing){target=undefined;return {held}}
      // Disney's native control can acknowledge a pause before its video
      // emits the pause event. Keep the just-heard cue briefly while that
      // command settles, but release it if the player continues.
      if(held!==null){
        if(time-held<.4)return {held};
        held=null;target=undefined;
      }
      if(target!==undefined&&time>=target){
        held=target;consumed=target;target=undefined;return {pause:held,held};
      }
      if(target===undefined)target=nextAfter(ends,Math.max(time,consumed??-Infinity));
      return {deadline:target};
    }
    return {sample,reset};
  }
  // The mining parser already identifies complete sentences and the exact
  // position of each cue inside that sentence. Follow only the same ordered
  // occurrence, not merely equal sentence text (a repeated line is new).
  function sameSentence(a,b){
    return !!a&&!!b&&!a.nativeOnly&&!b.nativeOnly&&a.sentence===b.sentence&&
      a.offset<b.offset&&a.offset+a.text.length<=b.offset&&
      !a.sentence.slice(a.offset+a.text.length,b.offset).trim();
  }
  function replayIndex(cues,index,listeningMode){
    if(!Number.isInteger(index)||index<0||index>=cues.length)return -1;
    if(listeningMode==='sentence'){
      // The visible panel intentionally retains only three spoken chunks.
      // Replay follows the whole source occurrence, independent of that cap.
      while(index>0&&sameSentence(cues[index-1],cues[index]))index--;
    }
    return index;
  }
  function createPanel(){
    let track=null,first=-1,last=-1,enabled=false;
    function reset(){track=null;first=-1;last=-1;enabled=false}
    function sample(cues,index,accumulate){
      if(index<0||!accumulate||cues[index]?.nativeOnly){reset();return index}
      if(!enabled||track!==cues||index<last){track=cues;first=index;enabled=true}
      last=index;
      let start=index;
      // A seek begins a new listening window even inside the same sentence.
      while(start>first&&index-start<2&&sameSentence(cues[start-1],cues[start]))start--;
      return start;
    }
    return {sample,reset};
  }
  globalThis.SubtitleMineListening={mode,plan,create,nextAfter,createPanel,replayIndex};
})();
