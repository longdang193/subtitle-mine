const test=require('node:test'),assert=require('node:assert/strict');require('../data/smart-merge.js');const M=SubtitleMineSmartMerge;
const row=(start,end,text)=>({start,end,text});
test('Smart Merge SRT serializes the materialized track, with overlaps, support timing and manual edits',()=>{
 const p={primary:row(2.1,3.2,'Original'),supportRow:row(1.95,3.55,'Accepted source'),reason:'source-expansion',start:2.1,end:3.2,text:'Original'};
 const manual={primary:row(3,4,'Old'),start:3,end:4,text:'Öl & <Tee>.'};
 const gap={start:5,end:5.25,text:'Gap retained.'};
 M.setRowText(p,p.supportRow.text);
 const snapshot=JSON.stringify([manual,p,gap]),srt=M.serializeSrt(M.materialize([manual,p,gap]));
 assert.equal(srt,'1\r\n00:00:01,950 --> 00:00:03,550\r\nAccepted source\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nÖl &amp; &lt;Tee&gt;.\r\n\r\n3\r\n00:00:05,000 --> 00:00:05,250\r\nGap retained.\r\n');
 assert.deepEqual(M.parseUpload(srt,'result.srt'),[p.supportRow,row(3,4,manual.text),gap]);assert.equal(JSON.stringify([manual,p,gap]),snapshot);
});
test('SRT timestamps round across hours and retain every overlapping or submillisecond cue',()=>{
 const data=[row(3599.9996,3600.0004,'One\n\nTwo'),row(3600.0001,3600.1,'Second'),row(3600.0001,3600.1,'Second')];
 const out=M.serializeSrt(data);assert.match(out,/01:00:00,000 --> 01:00:00,001/);assert.match(out,/One\r\nTwo/);assert.equal((out.match(/Second/g)||[]).length,2);assert.equal((out.match(/ --> /g)||[]).length,3);
 for(const invalid of [[],[row(NaN,1,'X')],[row(-1,1,'X')],[row(1,1,'X')],[row(1,2,'')],[row(1,Number.MAX_VALUE,'X')]])assert.throws(()=>M.serializeSrt(invalid));
});
test('SRT filename stays portable, identifiable, bounded and marks partial review',()=>{
 assert.equal(M.srtFilename('Episode: A/B?','abc123','de'),'Episode A B - abc123 - de - smart-merge.srt');
 assert.equal(M.srtFilename('','id','en',true),'Subtitle Mine - id - en - smart-merge-partial-review.srt');
 const name=M.srtFilename('😀'.repeat(250),'../bad:id','de',true);assert.ok(new TextEncoder().encode(name).length<=240);assert.ok(!/[<>:"/\\|?*\x00-\x1f]/.test(name));assert.match(name,/bad id - de - smart-merge-partial-review\.srt$/);
});
