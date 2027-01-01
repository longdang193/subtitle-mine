const test=require('node:test'),assert=require('node:assert/strict');
require('../data/smart-merge.js');require('../data/smart-merge-cache.js');
const M=globalThis.SubtitleMineSmartMerge,C=globalThis.SubtitleMineSmartMergeCache;
const fixture=(a,b,opts={})=>{
 const row=(start,end,text)=>({start,end,text,...(opts.words?{words:[{text:text.split(' ')[0],time:start+.1}]}:{})});
 const first=row(0,1,'Heute beginnt eine neue Geschichte.'),pre=row(2,3,opts.before||'Das ist wunderbar.'),post=row(7,8,opts.after||'Wir gehen jetzt nach Hause.'),last=row(9,10,'Spaeter ist die Wohnung leer.');
 const pt=opts.pTiming||[5.1,6],st=opts.sTiming||[3.5,5];
 const primary=[first,pre,row(...pt,a),post,last],support=[first,{...pre,...(opts.invalidAnchor?{text:'Nicht dieselbe vorige Aussage.'}:{})},row(...st,b),post,last];
 if(opts.competing) support.splice(2,0,row(3.1,3.2,'Anderes Material.'));
 if(opts.primaryEarlier) primary.splice(1,0,row(1.1,1.8,opts.primaryEarlier));
 return {primary,support,pt,st,original:a,expected:b};
};
function probe(name,a,b,{accept=false,decision='support',...opts}={}){
 const f=fixture(a,b,opts),lang=opts.language||'de';const p=M.plan(f.primary,f.support,{verified:!opts.unverified,language:lang});const row=p.rows.find(x=>x.primary?.text===a);assert(row,name);
 const original=row.text;
 if(row.support){const batch=[{id:row.id,primary:a,support:row.support}],ctx=M.batchContext(opts.largeContext?'x'.repeat(998):'',p.rows,batch);const response=decision==='corrected'?{id:row.id,decision:'corrected',text:row.support}:decision==='primary'?{id:row.id,decision:'primary',text:a}:{id:row.id,decision:'support',text:row.support};assert(M.apply(p.rows,[response],batch,ctx.corroborated,lang),name+' apply');}
 assert.equal(row.text,accept?b:original,name+' materialized text');
 const rendered=M.materialize(p.rows).find(x=>x.text===(accept?b:a));assert(rendered,name+' rendered');
 assert.equal(rendered.start,(accept?f.st:f.pt)[0],name+' source start');assert.equal(rendered.end,(accept?f.st:f.pt)[1],name+' source end');
 if(accept){assert.equal(p.rows.filter(x=>x.text===b).length,1,name+' exact once');assert.equal(p.rows.filter(x=>x.text===a).length,0,name+' primary not duplicated');}
 return {row,p,f};
}
const bad='Mein Lieblingsgewicht.',good='Ah, Kartoffeln, mein Lieblingsgericht.';
test('held-out: heldout German ASR real word confusion, near-touch',()=>probe('heldout German ASR real word confusion, near-touch',bad,good,{accept:true,words:true}));
test('held-out: heldout German typo, earlier long source',()=>probe('heldout German typo, earlier long source','Mein Schokoladenkuchhen.','Ah, Schokolade, mein Schokoladenkuchen.',{accept:true}));
test('held-out: heldout German typo same span',()=>probe('heldout German typo same span','Meine Fahrradtassche.','Ach, Leder, meine Fahrradtasche.',{accept:true,pTiming:[4.5,5.5],sTiming:[4.5,5.5]}));
test('held-out: heldout German typo alternate leading noun',()=>probe('heldout German typo alternate leading noun','Mein Weihnachtsgeschenkk.','Ah, Buecher, mein Weihnachtsgeschenk.',{accept:true}));
test('held-out: heldout English suffix typo',()=>probe('heldout English suffix typo','Your chocolatecupcakees.','Ah, vanilla, your chocolatecupcakes.',{accept:true,language:'en'}));
test('held-out: primary selected despite source candidate',()=>probe('primary selected despite source candidate',bad,good,{decision:'primary'}));
test('held-out: corrected is not support decision',()=>probe('corrected is not support decision',bad,good,{decision:'corrected'}));
test('held-out: no bounded context',()=>probe('no bounded context',bad,good,{largeContext:true}));
test('held-out: unverified sources',()=>probe('unverified sources',bad,good,{unverified:true}));
test('held-out: unsupported language',()=>probe('unsupported language',bad,good,{language:'nl'}));
test('held-out: not unique between anchors',()=>probe('not unique between anchors',bad,good,{competing:true}));
test('held-out: no exact preceding anchor',()=>probe('no exact preceding anchor',bad,good,{invalidAnchor:true}));
test('held-out: primary source variant in nearby context',()=>probe('primary source variant in nearby context',bad,good,{before:'Das Lieblingsgewicht ist umstritten.'}));
test('held-out: competing full source variant nearby',()=>probe('competing full source variant nearby',bad,good,{after:'Das Lieblingsgericht wurde serviert.'}));
test('held-out: generic leading discourse',()=>probe('generic leading discourse',bad,'Ja, genau, mein Lieblingsgericht.'));
test('held-out: negation in supporting lead',()=>probe('negation in supporting lead',bad,'Ah, Nein, mein Lieblingsgericht.'));
test('held-out: number word in supporting lead',()=>probe('number word in supporting lead',bad,'Ah, Sieben, mein Lieblingsgericht.'));
test('held-out: long timing gap',()=>probe('long timing gap',bad,good,{sTiming:[3.5,4.7]}));
test('held-out: late supporting source',()=>probe('late supporting source',bad,good,{pTiming:[3.5,5],sTiming:[5.1,6]}));
test('held-out: unrelated short words',()=>probe('unrelated short words',bad,'Ah, Kartoffeln, mein Abendessen.'));
test('held-out: extra real middle word',()=>probe('extra real middle word',bad,'Ah, Kartoffeln, mein wirklich Lieblingsgericht.'));
test('held-out: no shared exact long token',()=>probe('no shared exact long token','Das Lieblingsgewicht.','Ah, Kartoffeln, das Lieblingsgericht.'));
test('held-out: changed grammar in shared suffix',()=>probe('changed grammar in shared suffix','Meine Lieblingsgewichte.','Ah, Kartoffeln, mein Lieblingsgewicht.'));
test('held-out: old-tail contradiction nearby',()=>probe('old-tail contradiction nearby','Mein Lieblingsmesser.','Ah, Nudeln, mein Lieblingsessen.',{before:'Das Messer schneidet wirklich gut.'}));


// Semantic anchor veto recovers a lexical compound suffix even when the
// changed suffix shares its initial letters with the alternative.
test('held-out: nearby compound suffix contradiction',()=>probe('compound suffix contradiction',bad,good,{before:'Das Gewicht ist wichtig bei der Waage.',after:'Die Waage zeigt mein ideales Gewicht.'}));
function cacheRoundTrip(rows){
 const meta={key:'0'.repeat(64),fingerprint:'1'.repeat(32),lang:'de',created:Date.now(),lowConfidence:false,limited:false};
 const encoded=C.encode({...meta,rows});assert.ok(encoded);const decoded=C.decode(encoded,meta);assert.ok(decoded);return decoded.rows;
}
test('held-out: automatically accepted support retains its exact timing and anchors in cache',()=>{
 const {p,f}=probe('automatic cached source',bad,good,{accept:true,words:true});
 const cached=cacheRoundTrip(p.rows),r=M.materialize(cached).find(x=>x.text===good);
 assert.equal(r.start,f.st[0]);assert.equal(r.end,f.st[1]);assert.equal(r.words[0].time,f.st[0]+.1);
});
test('held-out: optional support selection and keep original survive cache round-trip with both intervals',()=>{
 const {row,p,f}=probe('original optional cached source',bad,good,{decision:'primary',words:true});assert.ok(row.review);
 let cached=cacheRoundTrip(p.rows),r=cached.find(x=>x.id===row.id);assert.ok(r.review);
 M.setRowText(r,good);r.review.resolved=true;
 cached=cacheRoundTrip(cached);r=cached.find(x=>x.id===row.id);
 let actual=M.materialize([r])[0];assert.equal(actual.text,good);assert.equal(actual.start,f.st[0]);assert.equal(actual.end,f.st[1]);assert.equal(actual.words[0].time,f.st[0]+.1);
 M.setRowText(r,bad);r.review.resolved=true;
 cached=cacheRoundTrip(cached);r=cached.find(x=>x.id===row.id);
 actual=M.materialize([r])[0];assert.equal(actual.text,bad);assert.equal(actual.start,f.pt[0]);assert.equal(actual.end,f.pt[1]);assert.equal(actual.words[0].time,f.pt[0]+.1);
});

