const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('opaque exact track revisions remain stable across review-window sessions and cannot alias a changed binding',()=>{
 const source=fs.readFileSync(require.resolve('../page/smart-merge.js'),'utf8'),origin='https://www.youtube.com',location={origin,pathname:'/watch',href:origin+'/watch?v=fixture'};
 let listener,revision='A',signature='private-token-one',messages=[];
 const player={matches:()=>false,getAudioTrack:()=>({id:'de.1',languageCode:'de'}),getPlayerResponse:()=>({videoDetails:{videoId:'fixture'},captions:{playerCaptionsTracklistRenderer:{captionTracks:[{vssId:'.de',languageCode:'de',baseUrl:origin+'/api/timedtext?v=fixture&lang=de&revision='+revision+'&signature='+signature}]}}})};
 const window={fetch(){assert.fail('Catalog must not fetch')},postMessage(d){messages.push(d)},addEventListener(_,fn){listener=fn}};
 vm.runInNewContext(source,{URL,window,location,AbortController,document:{querySelector:()=>player,addEventListener(){}},setTimeout(){},clearTimeout(){}});
 function send(session,dualsub){listener({source:window,origin,data:{dualsub,videoId:'fixture',session,requestId:dualsub,fallback:'de'}})}
 function catalog(session){send(session,'smart-merge-catalog');return messages.at(-1).tracks[0]}
 const a=catalog('session-A');send('session-A','smart-merge-cancel');const same=catalog('session-B');assert.equal(a.bindingRevision,same.bindingRevision);
 send('session-B','smart-merge-cancel');revision='B';const b=catalog('session-C');assert.equal(b.key,a.key);assert.equal(b.sourceIdentity,a.sourceIdentity);assert.notEqual(b.bindingRevision,a.bindingRevision);
 send('session-C','smart-merge-cancel');revision='A';const reverted=catalog('session-D');assert.notEqual(reverted.bindingRevision,a.bindingRevision);assert.notEqual(reverted.bindingRevision,b.bindingRevision);
 send('session-D','smart-merge-cancel');signature='private-token-two';const signed=catalog('session-E');assert.notEqual(signed.bindingRevision,reverted.bindingRevision);assert.ok(!JSON.stringify(messages).includes('private-token'));
});
