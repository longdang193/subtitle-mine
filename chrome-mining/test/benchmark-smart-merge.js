// Offline benchmark. Optionally pass the path to a reference checkout's
// chrome-mining/data directory to verify exact outputs and compare latency.
// No browser, provider, or actual subtitle files are used.
const {performance}=require('node:perf_hooks'),path=require('node:path'),assert=require('node:assert/strict');
function load(dir){
  require(path.resolve(dir,'smart-merge.js'));
  const merge=globalThis.SubtitleMineSmartMerge;
  require(path.resolve(dir,'smart-merge-cache.js'));require(path.resolve(dir,'smart-merge-ui.js'));
  return {merge,ui:globalThis.SubtitleMineSmartMergeUI};
}
const candidate=load(path.join(__dirname,'../data')),reference=process.argv[2]?load(process.argv[2]):null;
const words='We have been talking about something completely different today and the other people are going back home tomorrow everyone wants to see what happened yesterday before they came into the room because this was very important really nothing else matters anymore sometimes we speak together for a while'.split(' ');
let seed=17;const rand=()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296;
const row=(start,end,text)=>({start,end,text});
function corpus(n,anchors,split){
  const a=[],b=[];for(let i=0;i<n;i++){
    const text=Array.from({length:10},()=>words[Math.floor(rand()*words.length)]).join(' ')+'.',other=anchors&&i%8===0?text:text.replace(/\b\w+/,'Well'),t=i*2.7;
    a.push(row(t,t+2.6,text));
    if(split&&i%5===3){const tokens=other.split(' ');b.push(row(t+.1,t+1.3,tokens.slice(0,4).join(' ')),row(t+1.3,t+2.5,tokens.slice(4).join(' ')))}
    else b.push(row(t+.1,t+2.5,other));
  }return [a,b];
}
const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
for(const [name,a,b] of [['unanchored 250',...corpus(250,false,false)],['unanchored split 220',...corpus(220,false,true)],['anchored 1200',...corpus(1200,true,true)],['dense repeated',Array.from({length:6000},(_,i)=>row(i,i+.9,'Wir haben alles vorbereitet.')),Array.from({length:6000},(_,i)=>row(i,i+.9,i===3000?'Wir haben alles bearbeitet.':'Wir haben alles vorbereitet.'))]]){
  const options={verified:true,language:'en'},run=M=>M.plan(a,b,options),actual=run(candidate.merge);
  if(reference)assert.deepEqual(actual,run(reference.merge),name);
  const versions=reference?[reference.merge,candidate.merge]:[candidate.merge],samples=versions.map(()=>[]);
  for(let i=0;i<7;i++)for(let j=0;j<versions.length;j++){const v=(i+j)%versions.length,t=performance.now();run(versions[v]);samples[v].push(performance.now()-t)}
  console.log(name,{cues:[a.length,b.length],eligible:candidate.merge.batches(actual.rows).flat().length,medianMs:samples.map(v=>median(v).toFixed(2))});
}
for(const n of [1206,20000]){
  const rows=Array.from({length:n},(_,i)=>({id:i,start:i*1.6,end:i*1.6+1+rand()*2})),eligible=new Set(rows.filter(r=>r.id%7!==0).map(r=>r.id)),reviewed=new Set([...eligible].slice(0,512)),coverage={eligible,reviewed};
  const queries=Array.from({length:10000},()=>{const t=rand()*n*1.6;return [t,t+3.1]});
  let t=performance.now();const index=candidate.ui.buildCoverageIndex(rows,coverage),init=performance.now()-t;
  t=performance.now();const scan=queries.map(([a,b])=>(reference?.ui||candidate.ui).displayedCoverage(rows,coverage,a,b)),scanMs=performance.now()-t;
  t=performance.now();const indexed=queries.map(([a,b])=>candidate.ui.displayedCoverage(rows,coverage,a,b,index)),indexedMs=performance.now()-t;
  assert.deepEqual(indexed,scan);
  console.log('coverage',{n,queries:queries.length,indexMs:init.toFixed(2),scanMs:scanMs.toFixed(2),indexedMs:indexedMs.toFixed(2),indexBytes:Object.values(index).reduce((n,x)=>n+x.byteLength,0)});
}
