const test=require('node:test'),assert=require('node:assert/strict');
require('../data/smart-merge.js');require('../data/smart-merge-cache.js');require('../data/smart-merge-ui.js');
const M=SubtitleMineSmartMerge,U=SubtitleMineSmartMergeUI;
function rng(seed){return ()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296}
test('indexed display coverage exactly matches scans for overlaps, equal boundaries, sparse review and seeks',()=>{
  const rand=rng(7031);
  for(let n=0;n<50;n++){
    const rows=[],eligible=new Set(),reviewed=new Set();
    for(let i=0;i<200;i++){
      const start=Math.floor(rand()*100),end=start+1+Math.floor(rand()*30);
      rows.push({id:i,start,end});
      if(rand()<.7){eligible.add(i);if(rand()<.4)reviewed.add(i)}
    }
    const coverage={eligible,reviewed},index=U.buildCoverageIndex(rows,coverage);
    for(let q=0;q<100;q++){
      const start=Math.floor(rand()*150),end=start+1+Math.floor(rand()*12);
      assert.equal(U.displayedCoverage(rows,coverage,start,end,index),U.displayedCoverage(rows,coverage,start,end));
    }
    for(const [start,end] of [[0,0],[20,20.001],[-3,0],[100,101],[NaN,1],[9,Infinity]])assert.equal(U.displayedCoverage(rows,coverage,start,end,index),U.displayedCoverage(rows,coverage,start,end));
  }
});
test('coverage index refresh after changing source timing, and fail-safe scan on invalid timing',()=>{
  const rows=[{id:0,start:1,end:2},{id:1,start:1.5,end:4},{id:2,start:4,end:5}],coverage={eligible:new Set([0,1,2]),reviewed:new Set([0,2])};
  assert.match(U.displayedCoverage(rows,coverage,1.5,2,U.buildCoverageIndex(rows,coverage)),/1\/2/);
  rows[0].start=0;rows[0].end=1;
  assert.match(U.displayedCoverage(rows,coverage,1.5,2,U.buildCoverageIndex(rows,coverage)),/0\/1/);
  assert.match(U.displayedCoverage(rows,coverage,4,5,U.buildCoverageIndex(rows,coverage)),/1\/1/);
  rows[1].end=NaN;assert.equal(U.buildCoverageIndex(rows,coverage),null);
});
test('bounded sequence-score reuse preserves split ownership across many DP rows',()=>{
  const primary=[],support=[];
  for(let i=0;i<20;i++){
    const t=i*4,word=['orchard','harbor','bridge','station','forest','cottage','village','garden','market','mountain','morning','evening','lantern','meadow','valley','river','kitchen','attic','cellar','theater'][i];
    primary.push({start:t,end:t+2.7,text:'We walked through the '+word+' together.'});
    support.push({start:t+.1,end:t+1.1,text:'We walked through'},{start:t+1.15,end:t+2.8,text:'the '+word+' together.'});
  }
  const aligned=M.sequenceAlignment(primary,support);
  assert.equal(aligned.skipped,0);assert.equal(aligned.pairs.length,primary.length);
  for(let i=0;i<aligned.pairs.length;i++){const p=aligned.pairs[i];assert.deepEqual([p.i,p.k,p.j,p.l,p.score,p.primary,p.support],[i,1,i*2,2,1,primary[i].text,primary[i].text])}
  const plan=M.plan(primary,support,{verified:true,language:'en'});
  assert.equal(M.batches(plan.rows).length,0);assert.deepEqual(M.materialize(plan.rows),primary);
});
