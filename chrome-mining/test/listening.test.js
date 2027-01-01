const test=require('node:test'),assert=require('node:assert/strict');
require('../data/mining.js');require('../data/listening.js');require('../data/streams.js');require('../../browser-extension/data/captions.js');
const {mode,plan,create,nextAfter}=SubtitleMineListening;
const row=(start,end,text)=>({start,end,text});
test('chunk pauses use actual cue ends, sentence pauses use final sentence fragment including a timed cut',()=>{
  const raw=[row(1,2,'Wir lernen'),{...row(2,5,'Deutsch. Weiter.'),words:[{text:'Deutsch.',time:2},{text:'Weiter.',time:4}]},row(6,7,'Unfinished')];
  const cues=SubtitleMine.miningCues(raw,'de');
  assert.deepEqual(plan(raw,cues),{chunk:[2,5,7],sentence:[4,5]});
  assert.equal(mode('invalid'),'off');assert.equal(mode('sentence'),'sentence');
});
test('overlap groups pause only after simultaneous cues finish, not at ambiguous sentence cuts',()=>{
  const raw=[row(1,3,'A.'),row(2,4,'B.'),row(4,5,'C.')];
  assert.deepEqual(plan(raw,SubtitleMineStreams.timeline(raw,'en')),{chunk:[4,5],sentence:[5]});
});
test('pause each boundary once and hold the completed cue through pause, resume, replay and seeks',()=>{
  const state=create(),ends=[2,4,6];
  assert.equal(state.sample(ends,1,true).deadline,2);
  assert.equal(state.sample(ends,1.999,true).deadline,2);
  assert.deepEqual(state.sample(ends,2.01,true),{pause:2,held:2});
  assert.equal(state.sample(ends,2.01,false).held,2);
  assert.equal(state.sample(ends,2.01,true,{resume:true}).deadline,4);
  assert.equal(state.sample(ends,4.03,true).pause,4);
  assert.equal(state.sample(ends,5,false,{resetClock:true}).held,null);
  assert.equal(state.sample(ends,5,true,{resume:true}).deadline,6);
  assert.equal(state.sample(ends,1.5,true,{resetClock:true}).deadline,2);
  assert.equal(state.sample(ends,2.1,true).pause,2);
});
test('manual pauses, clock discontinuities, track replacement, end-of-track and off never trigger stale pauses',()=>{
  const s=create(),a=[2,4],b=[3,5];
  assert.equal(s.sample(a,1,true).deadline,2);
  assert.equal(s.sample(a,1.5,false).held,null);
  assert.equal(s.sample(a,1.5,true).deadline,2);
  assert.equal(s.sample(a,3,true,{resetClock:true}).deadline,4);
  assert.equal(s.sample(b,3.2,true).deadline,5);
  assert.deepEqual(s.sample(null,5,true),{});
  assert.equal(s.sample(b,5,true).deadline,undefined);
  assert.equal(nextAfter(b,3),5);
  assert.equal(s.sample(b,1,true).deadline,3);
});

test('asynchronous native pause settles once, without retrying or holding forever after failure',()=>{
  const s=create(),ends=[2,4];
  s.sample(ends,1,true);assert.equal(s.sample(ends,2,true).pause,2);
  assert.deepEqual(s.sample(ends,2.1,true),{held:2});
  assert.equal(s.sample(ends,2.2,false).held,2);
  assert.equal(s.sample(ends,2.2,true,{resume:true}).deadline,4);
  s.sample(ends,1,true,{resetClock:true});s.sample(ends,2,true);
  assert.equal(s.sample(ends,2.5,true).deadline,4);
});

test('consumed boundary survives a small backward media-clock correction but deliberate seek rearms it',()=>{
  const s=create(),ends=[279.8,283.1];
  assert.equal(s.sample(ends,279.7,true).deadline,279.8);
  assert.equal(s.sample(ends,279.805,true).pause,279.8);
  // The decoder reports a slightly earlier position on its pause event.
  assert.equal(s.sample(ends,279.79,false).held,279.8);
  assert.equal(s.sample(ends,279.79,true,{resume:true}).deadline,283.1);
  assert.equal(s.sample(ends,279.805,true).pause,undefined);
  // Explicit seek to the prior sentence, even within the same frame, can replay.
  assert.equal(s.sample(ends,279.79,true,{resetClock:true}).deadline,279.8);
  assert.equal(s.sample(ends,279.805,true).pause,279.8);
});

test('sentence panel keeps only spoken fragments of the same occurrence, latest three',()=>{
  const texts=['Earlier.','Achtet auf Anzeichen von Unterk\u00fchlung,','wie undeutliches Sprechen und irrationales Verhalten.',
    'Ich sehe','in vielen Situationen','mit vielen Menschen','einen gro\u00dfen Unterschied','und lerne dabei.','Weiter.'];
  const cues=SubtitleMine.miningCues(texts.map((text,i)=>row(i,i+1,text)),'de');
  const panel=SubtitleMineListening.createPanel();
  const starts=cues.map((_,i)=>panel.sample(cues,i,true));
  assert.deepEqual(starts,[0,1,1,3,3,3,4,5,8]);
  panel.reset();assert.equal(panel.sample(cues,5,true),5);
  assert.equal(panel.sample(cues,6,true),5);
  assert.equal(panel.sample(cues,7,true),5);
  assert.equal(panel.sample(cues,7,true),5); // held while decoder crosses boundary
  assert.equal(panel.sample(cues,8,true),8);
  assert.equal(panel.sample(cues,6,true),6); // backward discontinuity
  assert.equal(panel.sample(cues,7,false),7);
  assert.equal(panel.sample(cues,7,true),7);
  assert.equal(panel.sample([...cues],7,true),7);
});
test('repeated, overlapping, incomplete and disconnected cues do not bridge sentence panel occurrences',()=>{
  const panel=SubtitleMineListening.createPanel();
  const repeated=SubtitleMine.miningCues(['Wir lernen','Deutsch.','Wir lernen','Deutsch.'].map((text,i)=>row(i,i+1,text)),'de');
  assert.deepEqual(repeated.map((_,i)=>panel.sample(repeated,i,true)),[0,0,2,2]);
  const incomplete=SubtitleMine.miningCues([row(0,1,'We go'),row(1,2,'home')],'en');
  assert.deepEqual(incomplete.map((_,i)=>panel.sample(incomplete,i,true)),[0,1]);
  const overlap=SubtitleMineStreams.timeline([row(1,3,'We go'),row(2,4,'home.'),row(4,5,'Next.')],'en');
  assert.deepEqual(overlap.map((_,i)=>panel.sample(overlap,i,true)),overlap.map((_,i)=>i));
  const disconnected=SubtitleMine.miningCues([row(0,1,'We go'),row(4,5,'home.')],'en');
  assert.deepEqual(disconnected.map((_,i)=>panel.sample(disconnected,i,true)),[0,1]);
  const cjk=SubtitleMine.miningCues([row(0,1,'\u4eca\u65e5'),row(1,2,'\u306f\u6674\u308c\u3002')],'ja');
  assert.deepEqual(cjk.map((_,i)=>panel.sample(cjk,i,true)),[0,0]);
});

test('replay starts the entire same sentence occurrence only in sentence mode',()=>{
  const texts=['Earlier.','We','see','a','long','sentence.','We','see','a','long','sentence.','Next.'];
  const cues=SubtitleMine.miningCues(texts.map((text,i)=>row(i,i+1,text)),'en');
  const replay=SubtitleMineListening.replayIndex;
  assert.equal(replay(cues,5,'sentence'),1);
  assert.equal(replay(cues,10,'sentence'),6);
  assert.equal(replay(cues,10,'chunk'),10);
  assert.equal(replay(cues,10,'off'),10);
  assert.equal(replay(cues,-1,'sentence'),-1);
  assert.equal(replay([],0,'sentence'),-1);
  // A cut inside a single raw subtitle follows the mining parser's exact
  // word-timing anchor, not the raw cue's earlier sentence.
  const split=SubtitleMine.miningCues([{...row(1,5,'First. We see'),words:[{text:'First.',time:1},{text:'We see',time:4}]},row(5,6,'it.')],'en');
  assert.equal(split[replay(split,2,'sentence')].start,4);
  const overlap=SubtitleMineStreams.timeline([row(1,3,'A.'),row(1,4,'B.'),row(4,5,'C.')],'en');
  assert.equal(overlap[replay(overlap,0,'sentence')].start,1);
  assert.equal(overlap[replay(overlap,1,'sentence')].start,3);
  assert.equal(overlap[replay(overlap,1,'chunk')].start,3);
});


test('Android #22 six-cue ordinal and abbreviation fixture shares sentence pause, panel and replay boundaries',()=>{
  const texts=['Am','19.','Januar kommt er zur\u00fcck.','Wir sprechen z.','B.','\u00fcber Autos.'];
  const raw=texts.map((text,i)=>row(1+i*2,2.5+i*2,text));
  const cues=SubtitleMine.miningCues(raw,'de');
  assert.deepEqual(plan(raw,cues),{chunk:[2.5,4.5,6.5,8.5,10.5,12.5],sentence:[6.5,12.5]});
  assert.deepEqual(cues.map(c=>c.text),texts);
  assert.equal(cues[1].sentence,texts.slice(0,3).join(' '));
  assert.deepEqual(SubtitleMine.selectedPayload(cues[1],0,2),{type:'mine',sentence:texts.slice(0,3).join(' '),expression:'19',start:3,end:5});
  const panel=SubtitleMineListening.createPanel();
  assert.deepEqual(cues.map((_,i)=>panel.sample(cues,i,true)),[0,0,0,3,3,3]);
  assert.deepEqual(cues.map((_,i)=>SubtitleMineListening.replayIndex(cues,i,'sentence')),[0,0,0,3,3,3]);
  assert.deepEqual(cues.map((_,i)=>SubtitleMineListening.replayIndex(cues,i,'chunk')),[0,1,2,3,4,5]);
});
test('dot disambiguation preserves actual numbers and letter ends, quotes, decimals and incomplete ellipses',()=>{
  const whole=['Am 19. Januar kommt er zur\u00fcck.','Das ist das 1. Kapitel.','1. Kapitel: Wir lernen.','Wir sprechen z. B. \u00fcber Autos.','Dr. Meyer kommt morgen.','Er wohnt in der Hauptstr. 12.','Dr. Meyer sagt: 3.5 ist richtig.'];
  for(const sentence of whole){
    const raw=[row(1,5,sentence)],cues=SubtitleMine.miningCues(raw,'de');
    assert.deepEqual(cues.map(c=>c.sentence),[sentence]);
    assert.deepEqual(plan(raw,cues).sentence,[5]);
  }
  for(const [text,expected] of [['Er ist 19. Morgen kommt er zur\u00fcck.',['Er ist 19.','Morgen kommt er zur\u00fcck.']],['Das ist Vitamin A. Vitamin B fehlt.',['Das ist Vitamin A.','Vitamin B fehlt.']],['\u201eJa!\u201c Danach geht er.',['\u201eJa!\u201c','Danach geht er.']]]){
    const raw=[row(1,5,text)],cues=SubtitleMine.miningCues(raw,'de');
    assert.deepEqual(cues.map(c=>c.sentence),expected);
    assert.deepEqual(plan(raw,cues).sentence,[cues[0].end,5]);
  }
  const raw=['Wir lernen','mit Dr.','M\u00fcller...','bis morgen'].map((text,i)=>row(1+i*2,2.5+i*2,text));
  assert.deepEqual(plan(raw,SubtitleMine.miningCues(raw,'de')).sentence,[]);
});
