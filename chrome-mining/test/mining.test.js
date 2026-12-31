const test=require('node:test'),assert=require('node:assert/strict');
require('../data/mining.js');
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
