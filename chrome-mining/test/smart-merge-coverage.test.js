const test=require('node:test'),assert=require('node:assert/strict');
require('../data/smart-merge.js');require('../data/smart-merge-cache.js');require('../data/smart-merge-ui.js');
const M=SubtitleMineSmartMerge,U=SubtitleMineSmartMergeUI;
const primary=Array.from({length:1206},(_,i)=>({start:i*2,end:i*2+1.5,text:i===630?'Mein Lieblingsmesser.':`Fictional cue ${i}.`}));
test('current playback region receives first bounded review window rather than chronologically truncated prefix',()=>{
 const result=M.plan(primary,null),batches=M.batches(result.rows,true),completed=new Set(),reviewed=new Set();
 assert.equal(batches.length,151);assert.equal(batches.findIndex(b=>b.some(x=>x.id===630)),78);
 const first=U.pendingBatches(batches,result.rows,completed,1260).slice(0,64);
 assert.equal(first.length,64);assert.ok(batches[first[0]].some(x=>x.id===630));
 for(const i of first){completed.add(i);for(const x of batches[i])reviewed.add(x.id)}
 const c=U.coverageInfo({result,batches,reviewed});assert.equal(c.reviewed.size,512);assert.equal(c.pending,694);
 assert.equal(U.displayedCoverage(result.rows,c,1260,1261.5),'Current display: AI reviewed 1/1 eligible source cues.');
 assert.equal(U.displayedCoverage(result.rows,c,20,21.5),'Current display: AI reviewed 0/1 eligible source cues.');
 const second=U.pendingBatches(batches,result.rows,completed,20).slice(0,64);
 assert.equal(second.length,64);assert.ok(batches[second[0]].some(x=>x.id===10));assert.ok(second.every(i=>!completed.has(i)));
 for(const i of second){completed.add(i);for(const x of batches[i])reviewed.add(x.id)}
 const last=U.pendingBatches(batches,result.rows,completed,20);assert.equal(last.length,23);
 for(const i of last){completed.add(i);for(const x of batches[i])reviewed.add(x.id)}
 assert.equal(reviewed.size,1206);assert.equal(U.coverageInfo({result,batches,reviewed}).pending,0);assert.deepEqual(M.materialize(result.rows),primary);
});
test('review coverage distinguishes manually resolved rows and ineligible oversized cues',()=>{
 const p=M.plan([{start:1,end:2,text:'x'.repeat(1201)},{start:3,end:4,text:'Second.'},{start:5,end:6,text:'Third.'}],null),b=M.batches(p.rows,true);
 p.rows[1].review={resolved:true};const c=U.coverageInfo({result:p,batches:b,reviewed:new Set([2])});
 assert.equal(c.eligible.size,2);assert.equal(c.manual,1);assert.equal(c.pending,0);assert.equal(c.reviewed.size,1);
 assert.match(U.displayedCoverage(p.rows,c,1,2),/no source cues queued/);assert.match(U.displayedCoverage(p.rows,c,3,6),/1\/2/);
});

test('retry identity matches only the exact retained source, configuration, revision and generation',()=>{
 const token=Symbol('accepted'),checkpoint={resumeToken:token,generation:7,key:'full-source-and-model-digest',revisions:'A'};
 assert.equal(U.matchesCheckpoint(checkpoint,7,checkpoint.key,'A',token),true);
 assert.equal(U.matchesCheckpoint(checkpoint,7,'different-model-or-source-digest','A',token),false);
 assert.equal(U.matchesCheckpoint(checkpoint,7,checkpoint.key,'B',token),false);
 assert.equal(U.matchesCheckpoint(checkpoint,8,checkpoint.key,'A',token),false);
 assert.equal(U.matchesCheckpoint(null,7,checkpoint.key,'A',token),false);
 assert.equal(U.matchesCheckpoint({...checkpoint,resumeToken:Symbol('new')},7,checkpoint.key,'A',token),false);
});

test('collapse only routine complete status while closed; errors, progress and partial review remain visible',()=>{
 assert.equal(U.collapseStatus({limited:false},false,false),true);
 assert.equal(U.collapseStatus({limited:false,cachedReuse:true},false,false),true);
 assert.equal(U.collapseStatus({limited:false},true,false),false);
 assert.equal(U.collapseStatus({limited:false},false,true),false);
 assert.equal(U.collapseStatus({limited:true},false,false),false);
 assert.equal(U.collapseStatus(null,false,false),false);
});
