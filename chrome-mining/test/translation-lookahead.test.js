const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const modules=['translation.js','translation-ui.js'].map(file=>fs.readFileSync(path.join(__dirname,'../data',file),'utf8'));
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(mode='online',latency=5,rate=1,interval=2,cap=8){
  const element=()=>({children:[],textContent:'',hidden:false,append(...x){this.children.push(...x)},setAttribute(){},addEventListener(){}});
  let t=0,active=0,change,sourceKey='original',seekGeneration=0;const requests=[],pending=[],video={currentTime:0,paused:false,seeking:false};
  const cues=Array.from({length:1200},(_,i)=>({start:i*interval,end:(i+1)*interval,text:'Caption '+i}));
  const sandbox=vm.createContext({clearTimeout,setTimeout,document:{visibilityState:'visible',createElement:element,addEventListener(){}},window:{addEventListener(){},postMessage(){}},location:{href:'https://www.youtube.com/watch?v=fixture'},Translator:{availability:async()=>'available',create:async()=>({translate:text=>new Promise(resolve=>{requests.push({t,texts:[text]});pending.push({due:t+(typeof latency==='function'?latency(t):latency),resolve,text})}),destroy(){}})},chrome:{storage:{local:{get:async()=>({subtitleMineTranslation:{mode,target:'en'}})},onChanged:{addListener(cb){change=cb}}},runtime:{sendMessage:({payload})=>payload.type==='translation_capabilities'?Promise.resolve(cap===8?{status:'rejected'}:{status:'ok',translationProtocol:2,maxTexts:cap}):new Promise(resolve=>{requests.push({t,texts:Array.from(payload.texts),target:payload.target});pending.push({due:t+(typeof latency==='function'?latency(t):latency),resolve,texts:payload.texts})})}}});
  for(const module of modules)vm.runInContext(module,sandbox);
  const ctl=sandbox.SubtitleMineTranslationUI.create(()=>({id:'fixture',sourceKey,site:'youtube',language:'de',valid:true,cue:cues[active],cues,active,historyRows:[],fragment:false,seekGeneration,video}));ctl.build();
  const available=cue=>ctl.peek.reader()(cue);
  async function step(time,position=time*rate,fail=''){
    t=time;video.currentTime=position;active=Math.floor(position/interval);
    for(const item of pending.filter(q=>q.due===t))if(item.texts)item.resolve(fail?{status:fail}:{status:'ok',texts:item.texts.map(s=>'translated '+s)});else item.resolve('translated '+item.text);
    await flush();ctl.update();await flush();return !!available(cues[active]);
  }
  return {ctl,requests,cues,video,available,step,hide(){sandbox.document.visibilityState='hidden'},show(){sandbox.document.visibilityState='visible'},seek(){seekGeneration++},source(key){sourceKey=key},mode(next,target='en'){change({subtitleMineTranslation:{newValue:{mode:next,target}}},'local')}};
}
test('online buffer avoids recurring gaps with a slow five-second mock provider',async()=>{
  const h=fixture();await flush();let missing=[];for(let t=0;t<=60;t++)if(!await h.step(t))missing.push(t);
  assert.deepEqual(missing,[0,1,2,3,4]);assert.equal(h.requests.length,12);
  assert.deepEqual(h.requests.slice(0,4).map(x=>x.t),[0,5,10,15]);
  assert.equal(new Set(h.requests.flatMap(x=>x.texts)).size,h.requests.flatMap(x=>x.texts).length);
  assert.ok(h.requests.every(x=>x.texts.length<=8&&x.texts.join('').length<=6000));
});
test('local translation fills forward serially rather than waiting at every cue onset',async()=>{
  const h=fixture('local',1);await flush();const missing=[];for(let t=0;t<=20;t++)if(!await h.step(t))missing.push(t);
  assert.deepEqual(missing,[0]);assert.equal(h.requests.length,21);
});
test('paused refill stops, transcript reads do not request, and seek reprioritizes after existing request finishes',async()=>{
  const h=fixture();await flush();h.video.paused=true;for(let t=0;t<=25;t++)await h.step(t,0);
  assert.equal(h.requests.length,4);for(let i=0;i<h.cues.length;i++)h.available(h.cues[i]);assert.equal(h.requests.length,4);
  h.seek();h.video.seeking=true;await h.step(26,200);assert.equal(h.requests.length,4);h.video.seeking=false;
  await h.step(27,200);assert.equal(h.requests.at(-1).texts[0],'Caption 100');
  h.seek();await h.step(28,400);assert.equal(h.requests.length,5);
  for(let t=29;t<=32;t++)await h.step(t,400);
  assert.equal(h.requests.at(-1).texts[0],'Caption 200');assert.ok(h.available(h.cues[100]));
});
test('visibility, source changes, failures and opt-out never trigger extra native requests',async()=>{
  const h=fixture();await flush();h.hide();for(let t=0;t<=5;t++)await h.step(t,0);assert.equal(h.requests.length,1);
  h.show();await h.step(6,0);assert.equal(h.requests.length,2);
  h.source('other');h.seek();await h.step(7,100);for(let t=8;t<=11;t++)await h.step(t,100);
  assert.equal(h.requests.at(-1).texts[0],'Caption 50');assert.equal(h.available(h.cues[8]),'');
  for(let t=12;t<=16;t++)await h.step(t,100,'rate_limited');const failed=h.requests.length;
  for(let t=17;t<=25;t++)await h.step(t,100);assert.equal(h.requests.length,failed);h.mode('off');await h.step(26,100);assert.equal(h.requests.length,failed);
});
test('fast playback with slow responses retargets latest current without parallel requests',async()=>{
  const h=fixture('online',12,2);await flush();for(let t=0;t<=30;t++)await h.step(t);
  assert.deepEqual(h.requests.map(r=>r.t),[0,12,24]);assert.equal(h.requests[1].texts[0],'Caption 12');assert.equal(h.requests[2].texts[0],'Caption 24');
});
test('output failure explicit retry is a single caption and waits for playback to move',async()=>{
  const h=fixture();await flush();for(let t=0;t<=5;t++)await h.step(t,0,'translation_count_mismatch');assert.equal(h.requests.length,1);
  h.ctl.update(true);await flush();assert.deepEqual(h.requests.at(-1).texts,['Caption 0']);
  for(let t=6;t<=10;t++)await h.step(t,0);assert.equal(h.requests.length,2);
  await h.step(11,2);assert.equal(h.requests.at(-1).texts[0],'Caption 1');
});

test('negotiated 32-caption serial batches avoid recurring dense gaps even at 12-second latency',async()=>{
  for(const interval of [1,.5]){
    const h=fixture('online',12,1,interval,32);await flush();
    const missing=[];for(let t=0;t<=100;t++)if(!await h.step(t))missing.push(t);
    assert.ok(missing.length<=24&&missing.every(t=>t<40),JSON.stringify({interval,missing}));
    console.log(JSON.stringify({interval,latency:12,cap:32,missing:missing.length,lastMissing:missing.at(-1),requests:h.requests.length}));
    assert.ok(h.requests.every((r,i)=>r.texts.length<=32&&r.texts.join('').length<=6000&&(!i||r.t-h.requests[i-1].t>=12)));
    assert.ok(h.requests.some(r=>r.texts.length===32));
  }
  const old=fixture('online',12,1,1,8);await flush();
  let missing=0;for(let t=0;t<=100;t++)if(!await old.step(t))missing++;
  assert.ok(missing>30,'legacy host throughput remains bounded');console.log(JSON.stringify({interval:1,latency:12,cap:8,missing,requests:old.requests.length}));
});
test('larger rolling reserve retains previously translated text for replay and accommodates a slow interval',async()=>{
  const h=fixture('online',t=>t<100?5:12,1,1,32);await flush();
  let missing=0;for(let t=0;t<=350;t++)if(!await h.step(t))missing++;
  assert.equal(missing,5);
  assert.ok(h.available(h.cues[0]),'replay results remain cached beyond 256 entries');
  h.seek();await h.step(351,10);assert.ok(h.available(h.cues[10]));
});
