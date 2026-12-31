const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../page/player-controls.js'),'utf8');
function fixture({path='/watch',search='?v=fixture',ad=false,api=true}={}){
  const calls=[];
  let listener;
  const video={closest:selector=>selector==='#movie_player'?player:null};
  const player={
    querySelector:selector=>selector==='video'?video:null,
    matches:()=>ad,
    ...(api?{seekTo:(...args)=>calls.push(['seek',...args]),playVideo:()=>calls.push(['play']),pauseVideo:()=>calls.push(['pause'])}:{})
  };
  vm.runInNewContext(source,{location:{origin:'https://www.youtube.com',pathname:path,search},URLSearchParams,document:{addEventListener:(name,fn)=>{if(name==='subtitle-mine:player-control')listener=fn}}});
  function command(action,seconds,target=video){
    let accepted=false;
    listener({detail:{action,seconds},target,preventDefault:()=>{accepted=true}});
    return accepted;
  }
  return {calls,command,player,video};
}
test('YouTube controller accepts only normal playback commands for the active watch video',()=>{
  const {calls,command,player}=fixture();
  assert.equal(command('seek',279.1),true);
  assert.equal(command('play'),true);
  assert.equal(command('pause'),true);
  assert.equal(command('seek',-1),false);
  assert.equal(command('seek',Infinity),false);
  assert.equal(command('seek','1'),false);
  assert.equal(command('unknown'),false);
  assert.equal(command('play',undefined,{closest:()=>player}),false);
  assert.deepEqual(calls,[['seek',279.1,true],['play'],['pause']]);
});
test('YouTube player falls back when controller unavailable; never handles ads or non-watch pages',()=>{
  for(const options of [{api:false},{ad:true},{path:'/'},{search:''}]){
    const {calls,command}=fixture(options);
    assert.equal(command('seek',10),false);
    assert.equal(command('play'),false);
    assert.equal(command('pause'),false);
    assert.deepEqual(calls,[]);
  }
});
