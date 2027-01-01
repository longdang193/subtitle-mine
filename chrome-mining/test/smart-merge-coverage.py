"""Offline real Chromium: explicit review windows on a long synthetic track."""
import json,shutil,subprocess,tempfile
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
html='''<!doctype html><meta charset=utf-8><style>body{background:#121212;color:white}video{width:600px;height:340px}#below{width:900px;max-width:100%}</style>
<div id=player><div id=movie_player><video muted src='/fixture.mp4'></video><button class=ytp-subtitles-button aria-pressed=true>CC</button></div></div><div id=below></div><script>
const p=document.querySelector('#movie_player'),v=p.querySelector('video');window.revision='A';
p.getAudioTrack=()=>({id:'de.1',languageCode:'de'});
p.getPlayerResponse=()=>{const id=new URL(location.href).searchParams.get('v');return {videoDetails:{videoId:id,title:'Fictional long track'},captions:{playerCaptionsTracklistRenderer:{captionTracks:[
{vssId:'.de',languageCode:'de',name:{simpleText:'German (Germany)'},baseUrl:location.origin+'/api/timedtext?v='+id+'&lang=de&fmt=json3&revision='+window.revision}]}}}};
p.seekTo=(seconds,exact)=>{v.currentTime=seconds};p.playVideo=()=>v.play();p.pauseVideo=()=>v.pause();</script>'''
rows=[(i*2000 if i else 500,1500 if i else 1000,'Mein Lieblingsmesser.' if i==630 else f'Fictional cue {i}.') for i in range(1206)]
track={'events':[{'tStartMs':s,'dDurationMs':d,'segs':[{'utf8':t}]} for s,d,t in rows]}
with tempfile.TemporaryDirectory(prefix='sm-coverage-') as tmp:
    base=Path(tmp);ext=base/'extension';shutil.copytree(root/'build'/'chrome-mining',ext)
    bg=ext/'background.js';actual=bg.read_text(encoding='utf-8-sig').replace('chrome.runtime.sendNativeMessage','fixtureNative')
    stub='''globalThis.nativeCalls=[];globalThis.fingerprint='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';globalThis.failAt=0;
    function fixtureNative(name,payload){if(payload.type==='smart_merge_context')return Promise.resolve({status:'ok',fingerprint});if(payload.type==='smart_merge'){const f=fingerprint,fail=failAt===nativeCalls.length+1;nativeCalls.push({ids:payload.items.map(i=>i.id),fail});return Promise.resolve(fail?{status:'provider_error'}:{status:'ok',fingerprint:f,items:payload.items.map(i=>({id:i.id,decision:'primary',text:i.primary}))})}return Promise.resolve({status:'ok'})}
    '''
    bg.write_text(stub+actual,encoding='utf-8');media=base/'fixture.mp4'
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=0x203433:s=64x64:r=1','-t','2420','-c:v','libx264','-preset','ultrafast','-g','1','-pix_fmt','yuv420p',str(media)],check=True);data=media.read_bytes()
    with sync_playwright() as pw:
      ctx=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)],viewport={'width':1280,'height':900})
      try:
        page=ctx.pages[0];errors=[];page.on('pageerror',lambda e: errors.append(str(e)));worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker',timeout=15000)
        def route(r):
          u=r.request.url
          if '/watch?' in u:r.fulfill(status=200,content_type='text/html',body=html)
          elif '/fixture.mp4' in u:
            rng=r.request.headers.get('range','')
            if rng.startswith('bytes='):
              a,b=rng[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1);r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
            else:r.fulfill(status=200,content_type='video/mp4',headers={'Accept-Ranges':'bytes'},body=data)
          elif '/api/timedtext?' in u:r.fulfill(status=200,content_type='application/json',body=json.dumps(track))
          else:r.fulfill(status=404,body='')
        ctx.route('**/*',route)
        mode=page.get_by_role('combobox',name='CC mode');line=page.locator('.sm-line');status=page.locator('.sm-merge-note').first;coverage=page.locator('.sm-merge-coverage');more=page.get_by_role('button',name='Review more (AI)',exact=True)
        def seek(t):
          page.evaluate('t=>{const v=document.querySelector("video");v.pause();v.currentTime=t}',t);page.wait_for_function('t=>{const v=document.querySelector("video");return !v.seeking&&Math.abs(v.currentTime-t)<.1}',arg=t)
        def count():return worker.evaluate('nativeCalls.length')
        def calls():return worker.evaluate('nativeCalls')
        def active():page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Smart Merge active')",timeout=60000)
        def start(video='coverage1'):
          page.goto('https://www.youtube.com/watch?v='+video);page.wait_for_selector('#subtitle-mine-bar')
          page.evaluate("fetch('/api/timedtext?v='+new URL(location.href).searchParams.get('v')+'&lang=de&fmt=json3&revision=A')");page.wait_for_function("document.querySelector('video').readyState>=3")
          print('Fixture ready:',page.locator('.sm-line').inner_text(),flush=True)
          seek(1260.4);page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Mein Lieblingsmesser')")
          mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Choose two tracks')")
          page.get_by_role('combobox',name='Supporting track').press('End');active()
        start();assert count()==64 and 630 in calls()[0]['ids'];assert len({i for c in calls() for i in c['ids']})==512
        assert '512/1206 eligible cues' in status.inner_text() and 'cap reached' in status.inner_text() and 'suggestions only' in status.inner_text();assert '1/1' in coverage.inner_text();assert more.is_visible()
        assert worker.evaluate("chrome.storage.local.get('subtitleMineSmartMergeCacheV1').then(x=>x.subtitleMineSmartMergeCacheV1?.entries.length??0)")==0
        seek(20.3);page.wait_for_function("document.querySelector('.sm-merge-coverage').textContent.includes('0/1')");assert count()==64
        page.set_viewport_size({'width':390,'height':844});assert page.locator('#subtitle-mine-bar').evaluate('e=>e.scrollWidth<=e.clientWidth+1');page.set_viewport_size({'width':1280,'height':900})
        worker.evaluate('failAt=66');more.click();page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('AI review: provider_error')",timeout=30000);assert count()==66 and 10 in calls()[64]['ids']
        worker.evaluate('failAt=0');page.get_by_role('button',name='Retry',exact=True).click();active();assert count()==130 and more.is_visible()
        more.click();active();assert count()==152 and '1206/1206 eligible cues' in status.inner_text();assert not more.is_visible()
        ok=[i for c in calls() if not c['fail'] for i in c['ids']];assert len(ok)==1206 and len(set(ok))==1206
        page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('saved locally')")
        mode.press('Home');mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Cached Smart Merge reused')");assert count()==152
        # A partial plan is not persisted, and an explicit clear invalidates in-tab continuation without further sends.
        start('coverage2');assert count()==216 and more.is_visible()
        page.get_by_role('button',name='Change',exact=True).click();page.locator('.sm-merge-context summary').click();page.get_by_role('button',name='Clear cached smart subtitles').click();page.wait_for_function("document.querySelector('.sm-merge-cache-note').textContent.includes('cleared')")
        assert not more.is_visible() and 'progress cannot be resumed' in status.inner_text();seek(20.3);page.wait_for_timeout(200);assert count()==216
        # Exact binding change under the same catalog key must never acquire a different paid run via continuation.
        start('coverage3');assert count()==280 and more.is_visible();page.evaluate("window.revision='B'")
        if more.is_visible():more.click()
        page.wait_for_function("document.querySelector('[aria-label=\"CC mode\"]').value==='original'||document.querySelector('.sm-merge-note').textContent.includes('stale_progress')",timeout=15000)
        assert count()==280 and not errors,errors
        print('PASS Chromium: current-position first, 64-request cap, exact coverage, no seek spend, explicit continuation, retry without duplicate accepted rows, full persistent cache, clear and revision guards.')
      finally:ctx.close()

