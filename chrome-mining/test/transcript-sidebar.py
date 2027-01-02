"""Actual unpacked Chromium transcript sidebar regression, no external traffic or AI.
Build first: node chrome-mining/build.js; python chrome-mining/test/transcript-sidebar.py
"""
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
original = {"events": [
    {"tStartMs": 1000, "dDurationMs": 2000, "segs": [{"utf8": "Wir lernen heute"}]},
    {"tStartMs": 3000, "dDurationMs": 2000, "segs": [{"utf8": "zusammen Deutsch."}]},
    {"tStartMs": 6000, "dDurationMs": 2000, "segs": [{"utf8": "Ein neuer Satz."}]},
    *[{"tStartMs": (10+i*3)*1000, "dDurationMs": 1000, "segs": [{"utf8": f"Zeile Nummer {i}."}]} for i in range(120)]
]}
translated = {"events": [
    {"tStartMs": 1000, "dDurationMs": 2000, "segs": [{"utf8": "We study today"}]},
    {"tStartMs": 3000, "dDurationMs": 2000, "segs": [{"utf8": "German together."}]},
    {"tStartMs": 6000, "dDurationMs": 2000, "segs": [{"utf8": "A new sentence."}]},
]}
html = """<!doctype html><meta charset=utf-8>
<style>body{margin:8px;background:#121212;color:white}
ytd-watch-flexy{display:grid;grid-template-columns:minmax(0,1fr) 350px;gap:12px}
video{width:100%;height:280px;background:#202020}
@media(max-width:999px){ytd-watch-flexy{display:block}#secondary{display:none}}
</style>
<ytd-watch-flexy><main><div id=player><div id=movie_player>
<video muted src='/fixture.mp4'></video><button class=ytp-subtitles-button aria-pressed=true>CC</button>
</div></div><div id=below></div></main><div id=secondary><div id=secondary-inner></div></div></ytd-watch-flexy>
"""
netflix = """<!doctype html><meta charset=utf-8><style>body{margin:0;background:#111;color:white}
.watch-video{position:relative;width:100vw;height:100vh}video{width:100%;height:100%}
.player-timedtext{position:absolute;bottom:15%;width:100%;text-align:center}</style>
<div class=watch-video><video muted src='/fixture.mp4'></video><div class=player-timedtext></div></div>
<script>window.v=document.querySelector('video');window.caption=t=>document.querySelector('.player-timedtext').textContent=t;</script>
"""
with tempfile.TemporaryDirectory(prefix='sm-transcript-') as tmp:
    base=Path(tmp); ext=base/'extension'
    shutil.copytree(root/'build'/'chrome-mining',ext)
    (ext/'background.js').write_text("""
    globalThis.received=[];
    chrome.runtime.onMessage.addListener((message,sender,reply)=>{
      received.push(message);
      if(message.payload.type==='translate')reply({status:'ok',texts:message.payload.texts.map(t=>'Online: '+t)});
      else reply({status:'ok'});
    });
    """,encoding='utf-8')
    video=base/'fixture.mp4'
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=0x203433:s=320x180:r=2','-t','400','-c:v','libx264','-pix_fmt','yuv420p',str(video)],check=True)
    data=video.read_bytes()
    with sync_playwright() as pw:
        ctx=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,args=[
            '--disable-extensions-except='+str(ext),'--load-extension='+str(ext)],viewport={'width':1280,'height':800})
        try:
            page=ctx.pages[0];errors=[]
            page.on('pageerror',lambda e: errors.append(str(e)))
            worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker',timeout=15000)
            requests=[]
            def route(r):
                url=r.request.url
                if '/watch?' in url:r.fulfill(status=200,content_type='text/html',body=html)
                elif 'netflix.com/watch/' in url:r.fulfill(status=200,content_type='text/html',body=netflix)
                elif '/fixture.mp4' in url:
                    rng=r.request.headers.get('range','')
                    if rng.startswith('bytes='):
                        a,b=rng[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1)
                        r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
                    else:r.fulfill(status=200,content_type='video/mp4',body=data)
                elif '/api/timedtext?' in url:
                    requests.append(url)
                    body=translated if 'tlang=' in url else original
                    if 'v=fixture2' in url:body={'events':[{'tStartMs':1000,'dDurationMs':10000,'segs':[{'utf8':'Neuer Film.'}]}]}
                    r.fulfill(status=200,content_type='application/json',body=json.dumps(body))
                else:r.fulfill(status=404,body='')
            ctx.route('**/*',route)
            page.goto('https://www.youtube.com/watch?v=fixture1')
            page.wait_for_selector('#subtitle-mine-bar')
            page.evaluate("fetch('/api/timedtext?v=fixture1&lang=de&fmt=json3')")
            page.wait_for_function("document.querySelector('video').readyState>=2")
            def seek(t):page.evaluate("(t)=>document.querySelector('video').currentTime=t",t)
            seek(1.5)
            page.get_by_role('button',name='Mine lernen',exact=True).wait_for()
            sidebar=page.locator('#subtitle-mine-transcript')
            assert not sidebar.is_visible() and sidebar.locator('.sm-tr-row').count()==0
            toggle=page.get_by_role('button',name='Toggle transcript',exact=True)
            toggle.click();sidebar.wait_for()
            assert sidebar.evaluate("e=>e.parentElement.id")=='secondary-inner'
            assert sidebar.locator('.sm-tr-row').count()==60
            assert sidebar.locator('.sm-tr-active').inner_text().find('Wir lernen heute')>=0
            assert len(requests)==1
            query=sidebar.get_by_role('searchbox',name='Search transcript')
            query.fill('Nummer 119')
            assert sidebar.locator('.sm-tr-row').count()==1
            assert 'Nummer 119' in sidebar.inner_text()
            query.fill('does not exist')
            assert 'No matching subtitles.' in sidebar.inner_text()
            query.fill('heute zusammen')
            assert sidebar.locator('.sm-tr-row').count()==2
            query.fill('zusammen')
            word=sidebar.get_by_role('button',name='Mine zusammen from transcript',exact=True)
            word.click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate('received.at(-1).payload')=={'type':'mine','sentence':'Wir lernen heute zusammen Deutsch.','expression':'zusammen','start':17,'end':25}
            assert page.evaluate("document.querySelector('video').paused")
            page.keyboard.press('Space');page.wait_for_function("!document.querySelector('video').paused")
            page.keyboard.press('Space');page.wait_for_function("document.querySelector('video').paused")
            # Drag an exact phrase across word spans in the same row.
            left=word.bounding_box();right=sidebar.get_by_role('button',name='Mine Deutsch from transcript',exact=True).bounding_box()
            page.mouse.move(left['x']+1,left['y']+left['height']/2);page.mouse.down()
            page.mouse.move(right['x']+right['width']-1,right['y']+right['height']/2,steps=6);page.mouse.up()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate('received.at(-1).payload.expression')=='zusammen Deutsch'
            word.focus();page.keyboard.press('Enter')
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate('received.at(-1).payload.expression')=='zusammen'
            sidebar.locator('.sm-tr-row').filter(has_text='zusammen Deutsch.').get_by_role('button',name='Mine complete sentence').click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate('received.at(-1).payload')=={'type':'mine','sentence':'Wir lernen heute zusammen Deutsch.','expression':'Wir lernen heute zusammen Deutsch.','start':0,'end':34}
            query.fill('');seek(370)
            page.wait_for_function("document.querySelector('.sm-tr-active')?.textContent?.includes('Nummer 119')")
            assert sidebar.locator('.sm-tr-row').count()==3
            sidebar.get_by_role('button',name='Jump to current subtitle').click()
            query.fill('Ein neuer Satz')
            sidebar.get_by_role('button',name='Seek to 0:06').click()
            page.wait_for_function("document.querySelector('video').currentTime>=6&&document.querySelector('video').currentTime<8&&!document.querySelector('video').seeking&&!document.querySelector('video').paused")
            page.evaluate("document.querySelector('video').pause()")
            # Existing site translation fetch is reused, and searching all cues sends no requests.
            worker.evaluate("chrome.storage.local.set({subtitleMineTranslation:{mode:'site',target:'en',source:''}})")
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='A new sentence.'")
            query.fill('German together')
            page.wait_for_function("document.querySelector('.sm-tr-translation')?.textContent==='German together.'")
            assert len(requests)==2
            assert 'zusammen Deutsch.' in sidebar.inner_text()
            sidebar.get_by_role('button',name='Toggle transcript translations').click()
            assert 'No matching subtitles.' in sidebar.inner_text()
            sidebar.get_by_role('button',name='Toggle transcript translations').click()
            assert 'German together.' in sidebar.inner_text()
            # Online cache is a read-only source for the sidebar, even when searching the entire track.
            query.fill('');worker.evaluate("chrome.storage.local.set({subtitleMineTranslation:{mode:'online',target:'en',source:''}})")
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent.startsWith('Online:')")
            # Allow the bounded playback refill to finish before measuring
            # passive searches. It covers the current cue and nearby rows,
            # not the far-away transcript page.
            page.wait_for_function("Array.from(document.querySelectorAll('.sm-tr-translation')).some(x=>x.textContent.includes('Online: Zeile Nummer 18.'))")
            n=worker.evaluate("received.filter(x=>x.payload.type==='translate').length")
            assert n==3
            assert not worker.evaluate("received.filter(x=>x.payload.type==='translate').flatMap(x=>x.payload.texts).some(t=>t.includes('Nummer 119'))")
            query.fill('Online:');query.fill('Nummer 119');query.fill('')
            page.wait_for_timeout(300)
            assert worker.evaluate("received.filter(x=>x.payload.type==='translate').length")==n
            worker.evaluate("chrome.storage.local.set({subtitleMineTranslation:{mode:'off',target:'en',source:''}})")
            page.set_viewport_size({'width':390,'height':844})
            page.wait_for_function("document.querySelector('#subtitle-mine-transcript').previousElementSibling?.id==='subtitle-mine-bar'")
            assert sidebar.evaluate('e=>e.scrollWidth<=e.clientWidth') and page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            page.screenshot(path=str(base/'transcript-mobile.png'),full_page=True)
            page.set_viewport_size({'width':1280,'height':800})
            page.wait_for_function("document.querySelector('#subtitle-mine-transcript').parentElement.id==='secondary-inner'")
            page.screenshot(path=str(base/'transcript-desktop.png'))
            # SPA changes invalidate source and clear old rows before new captions.
            page.evaluate("history.pushState({},'', '/watch?v=fixture2');document.dispatchEvent(new Event('yt-navigate-finish'))")
            page.wait_for_function("document.querySelectorAll('.sm-tr-row').length===0")
            page.evaluate("fetch('/api/timedtext?v=fixture2&lang=de&fmt=json3')")
            page.wait_for_function("document.querySelector('.sm-tr-text')?.textContent==='Neuer Film.'")
            query.focus();page.keyboard.press('Escape')
            assert not sidebar.is_visible() and sidebar.locator('.sm-tr-row').count()==0
            # Streaming fallback history is explicitly observed-only and cleared on seek.
            page.goto('https://www.netflix.com/watch/81234567')
            page.wait_for_selector('#subtitle-mine-bar');page.wait_for_function('v.readyState>=2')
            page.evaluate("caption('Erster Satz.')")
            page.get_by_role('button',name='Mine Erster',exact=True).wait_for()
            page.evaluate("caption('Zweiter Satz.')")
            page.get_by_role('button',name='Mine Zweiter',exact=True).wait_for()
            toggle.click();sidebar.wait_for()
            assert 'Observed captions only' in sidebar.inner_text()
            assert sidebar.locator('.sm-tr-row').count()==2
            assert all(sidebar.locator('.sm-tr-time').nth(i).is_disabled() for i in range(2))
            sidebar.get_by_role('button',name='Mine Erster from transcript',exact=True).click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate('received.at(-1).payload.sentence')=='Erster Satz.'
            # Verify side-by-side layout does not cover the main stream panel.
            a=page.locator('#subtitle-mine-bar').bounding_box();b=sidebar.bounding_box()
            assert a['x']+a['width']<=b['x']
            page.evaluate('v.currentTime=12')
            page.wait_for_function("document.querySelectorAll('.sm-tr-row').length===0")
            page.evaluate("caption('Neuer Abschnitt.')")
            page.wait_for_function("document.querySelector('.sm-tr-text')?.textContent==='Neuer Abschnitt.'")
            assert 'Erster Satz' not in sidebar.inner_text()
            page.evaluate("history.pushState({},'', '/watch/81234568')")
            sidebar.wait_for(state='hidden')
            assert sidebar.locator('.sm-tr-row').count()==0
            assert not errors,errors
            print('PASS transcript sidebar: bounded pages, follow, original and cached translation search, exact word/drag/full-sentence capture, Space, safe seeking, no extra AI, responsive layout, route reset and fragment history invalidation')
        finally:ctx.close()
