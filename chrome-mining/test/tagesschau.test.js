const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../data/tagesschau.js'),'utf8');
const base='https://www.tagesschau.de';
const url=base+'/video/untertitel-123.xml';
const embed=(tracks)=>({
  closest(selector){
    assert.match(selector,/MediaPlayer/);
    return {getAttribute:()=>JSON.stringify({mc:{subtitles:tracks}})};
  }
});
const captions=(u=url,languageCode='de')=>({kind:'normal',languageCode,sources:[{kind:'ebutt',url:u}]});
function context(overrides={}){
  const sandbox={URL,location:{href:base+'/multimedia',origin:base},TextDecoder,...overrides};
  vm.runInNewContext(source,sandbox);
  return sandbox.SubtitleMineTagesschau;
}
test('Tagesschau uses the selected video nearest player subtitle declaration only',()=>{
  const api=context();
  const result=api.sourceFor(embed([captions(base+'/video/untertitel-123.xml','de-DE')]));
  assert.equal(result.key,url);
  assert.equal(result.url,url);
  assert.equal(result.lang,'de-DE');
  assert.equal(api.sourceFor(embed([])),null);
  assert.equal(api.sourceFor({closest:()=>({getAttribute:()=>'{broken'})}),null);
  assert.equal(api.sourceFor({closest:()=>null}),null);
});
test('Tagesschau rejects external origins, media URLs and non-German tracks',()=>{
  const api=context();
  for(const u of ['https://evil.test/video/untertitel-1.xml','http://www.tagesschau.de/video/untertitel-1.xml',
    base+'/video/media.mp4',base+'/video/untertitel-1.xml?x=1',base+'/video/untertitel-1.xml#x',
    'https://user@www.tagesschau.de/video/untertitel-1.xml',base+'/video/untertitel-a.xml'])
    assert.equal(api.sourceFor(embed([captions(u)])),null,u);
  assert.equal(api.sourceFor(embed([captions(url,'en')])),null);
  assert.equal(api.sourceFor(embed([{...captions(),kind:'forced'}])),null);
  assert.equal(context({location:{origin:'https://evil.test',href:'https://evil.test/'}}).sourceFor(embed([captions()])),null);
});
test('Tagesschau fetch uses caller abort and forbids redirects before parsing or accepting bytes',async()=>{
  let called=0;
  const controller=new AbortController();
  const api=context({fetch:async(u,opts)=>{
    called++;
    assert.equal(u,url);
    assert.equal(opts.credentials,'same-origin');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.signal,controller.signal);
    return {ok:true,redirected:true,url:'https://evil.test/untertitel-1.xml',headers:new Headers()};
  }});
  await assert.rejects(api.load({url:'https://evil.test/video/untertitel-123.xml'},controller.signal),/Invalid/);
  assert.equal(called,0);
  await assert.rejects(api.load({url},controller.signal),/request failed/);
  assert.equal(called,1);
});
test('Tagesschau cancels an oversized streamed body and rejects hostile XML before parsing',async()=>{
  let cancelled=false;
  const api=context({fetch:async()=>({ok:true,url,redirected:false,headers:new Headers(),
    body:new ReadableStream({
      pull(controller){controller.enqueue(new Uint8Array(8*1024*1024+1));},
      cancel(){cancelled=true;}
    })
  })});
  await assert.rejects(api.load({url}),/size limit/);
  assert.ok(cancelled);
  assert.throws(()=>api.parseTTML('<!DOCTYPE tt SYSTEM "https://evil.test">'),/Invalid/);
  assert.throws(()=>api.parseTTML('x'.repeat(8*1024*1024+1)),/oversized/);
});
