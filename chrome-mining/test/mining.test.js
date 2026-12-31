const test=require('node:test'),assert=require('node:assert/strict');
require('../data/mining.js');
require('../../browser-extension/data/captions.js');
const {miningCues,selectedPayload,validPayload,words}=SubtitleMine;
const make=(...texts)=>texts.map((text,i)=>({text,start:i*2,end:i*2+2}));
test('full sentence crosses caption lines and retains exact selected occurrence',()=>{
  const units=miningCues(make('Was ich auch interessant finde:','Beim Haustausch lernt man ein Land','ganz anders kennen. Man lebt hier.'),'de');
  const cue=units[1];const token=words(cue.text,'de').find(w=>w.text==='Haustausch');
  const p=selectedPayload(cue,token.start,token.end);
  assert.equal(p.sentence,'Was ich auch interessant finde: Beim Haustausch lernt man ein Land ganz anders kennen.');
  assert.equal(p.expression,'Haustausch'); assert.equal(p.sentence.slice(p.start,p.end),'Haustausch');
  assert.equal(units[3].sentence,'Man lebt hier.');
});
test('repeated expressions retain their occurrence, phrase and Unicode range',()=>{
  const rows=miningCues(make('Garten und Garten','sind schön.'),'de');
  const tokens=words(rows[0].text,'de').filter(x=>x.word);
  assert.equal(selectedPayload(rows[0],tokens[2].start,tokens[2].end).start,11);
  assert.equal(selectedPayload(rows[0],tokens[0].start,tokens[2].end).expression,'Garten und Garten');
  const unicode=miningCues(make('😀 Grüße','aus Köln.'),'de');
  const term=words(unicode[0].text,'de').find(t=>t.word);
  assert.equal(selectedPayload(unicode[0],term.start,term.end).start,3);
  assert.equal(selectedPayload(unicode[0],1,2),null);
});
test('unpunctuated or disconnected fragments fall back to actual cue',()=>{
  assert.equal(miningCues(make('one incomplete','next incomplete'),'en')[0].sentence,'one incomplete');
  const pieces=[{start:0,end:1,text:'Er geht'},{start:8,end:9,text:'nach Hause.'}];
  assert.equal(miningCues(pieces,'de')[0].sentence,'Er geht');
});
test('long punctuated sentence is not truncated at old 120 character cap',()=>{
  const prefix='Ein langer Satz mit vielen wichtigen Wörtern '.repeat(5).trim();
  const result=miningCues(make(prefix,'und seinem Ende.'),'de');
  assert.equal(result[1].sentence,prefix+' und seinem Ende.');
});
test('strict native payload validation',()=>{
  const p={type:'mine',sentence:'verfolgt wurde.',expression:'verfolgt',start:0,end:8};
  assert.ok(validPayload(p));
  for(const bad of [{...p,action:'other'},{...p,expression:'verfolgen'},{...p,start:1},{...p,end:4001},{...p,start:0.1},{...p,sentence:'\0'+p.sentence},{...p,type:'command'}])assert.ok(!validPayload(bad));
});

test('sentence splits share an exact boundary, preserve source interval and payload',()=>{
  const units=miningCues([{start:0,end:5,text:'Hello. World!'},{start:6,end:7,text:'Next line.'}],'en');
  assert.equal(units[0].start,0);
  assert.equal(units[0].end,units[1].start);
  assert.equal(units[1].end,5);
  assert.equal(DualSub.activeLine(units,2.4),0);
  assert.equal(DualSub.activeLine(units,5.5),-1);
  assert.equal(SubtitleMine.displayedLine(units,5.5),1);
  assert.equal(SubtitleMine.displayedLine(units,-1),-1);
  assert.equal(SubtitleMine.displayedLine(units,99),2);
  assert.equal(selectedPayload(units[1],0,5).expression,'World');
});
test('real JSON3 cut offset controls shared sentence transition',()=>{
  const pieces=DualSub.parseCaptions(JSON.stringify({events:[{tStartMs:1000,dDurationMs:5000,segs:[
    {utf8:'Hello.',tOffsetMs:0},{utf8:' World!',tOffsetMs:4000}]}]}));
  const units=miningCues(pieces,'en');
  assert.deepEqual(units.map(x=>[x.start,x.end]),[[1,5],[5,6]]);
  assert.equal(DualSub.activeLine(units,4.9),0);
  assert.equal(DualSub.activeLine(units,5),1);
});
test('invalid timed chunks fall back to contiguous proportional boundaries',()=>{
  for(const time of [0,20,NaN]) {
    const units=miningCues([{start:1,end:6,text:'Hello. World!',words:[{text:'Hello.',time:1},{text:'World!',time}]}],'en');
    assert.equal(units[0].end,units[1].start);
    assert.ok(units[0].end>1&&units[1].start<6);
  }
  const units=miningCues([{start:1,end:7,text:'Hello. World! Again.',words:[{text:'Hello.',time:1},{text:'Again.',time:6}]}],'en');
  assert.equal(units[1].end,6);
  assert.ok(units[0].end>1&&units[0].end<6);
});

test('clipped overlapping JSON3 cue retains valid earlier timing anchors',()=>{
  const pieces=DualSub.parseCaptions(JSON.stringify({events:[
    {tStartMs:1000,dDurationMs:5000,segs:[
      {utf8:'Hello.',tOffsetMs:0},{utf8:' World!',tOffsetMs:2000},{utf8:' Again.',tOffsetMs:4000}]},
    {tStartMs:4500,dDurationMs:2000,segs:[{utf8:'Next line.'}]}]}));
  const units=miningCues(pieces,'en');
  assert.equal(units[0].end,3);
  assert.equal(units[1].start,3);
  assert.equal(units[2].end,4.5);
  assert.equal(units[3].start,4.5);
});
