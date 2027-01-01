"""Offline caption lifecycle regression using actual unpacked Chromium content scripts.
Run node chrome-mining/build.js, then python chrome-mining/test/caption-timing.py.
No real browser profile, YouTube traffic, native bridge, or provider is touched.
"""
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
from fixture_settings import open_settings

root=Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory(prefix='subtitle-captions-') as tmp:
    base=Path(tmp)
    ext=base/'extension'
    shutil.copytree(root/'build'/'chrome-mining',ext)
    # Capture the exact native payload envelope without activating the user's AHK.
    (ext/'background.js').write_text("""
    globalThis.received=[];
    chrome.runtime.onMessage.addListener((message,sender,reply)=>{
      received.push({message,url:sender.url});reply({status:'ok'});
    });
    """,encoding='utf-8')
    video=base/'fixture.mp4'
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i',
        'color=c=0x203433:s=320x180:r=10','-t','24','-c:v','libx264','-pix_fmt','yuv420p',str(video)],check=True)
    data=video.read_bytes()
    body={'events':[
        {'tStartMs':1000,'dDurationMs':5000,'segs':[{'utf8':'Hello.','tOffsetMs':0},{'utf8':' World!','tOffsetMs':4000}]},
        {'tStartMs':7000,'dDurationMs':1000,'segs':[{'utf8':'Next line.'}]}]}
    html="""<!doctype html><meta charset=utf-8><style>body{background:#121212;color:white}
       video{width:min(600px,100%);height:340px}#below{width:min(700px,100%)}</style>
       <div id=player><div id=movie_player><video muted src='/fixture.mp4'></video><div class='ytp-caption-window-container' hidden>Native caption</div></div></div><div id=below></div>
       <script>window.ccClicks=0;window.addCC=(load=true,pressed=false)=>{
         const cc=document.createElement('button');cc.className='ytp-subtitles-button';
         cc.textContent='CC';cc.setAttribute('aria-pressed',String(pressed));document.querySelector('.ytp-caption-window-container').hidden=!pressed;
         cc.onclick=()=>{ccClicks++;const on=cc.getAttribute('aria-pressed')!=='true';cc.setAttribute('aria-pressed',String(on));document.querySelector('.ytp-caption-window-container').hidden=!on;
           if(load&&on)fetch('/api/timedtext?v='+new URLSearchParams(location.search).get('v')+'&lang=en&fmt=json3')};
         document.querySelector('#movie_player').append(cc)
       };</script>"""
    with sync_playwright() as pw:
        context=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,args=[
            '--disable-extensions-except='+str(ext),'--load-extension='+str(ext)],viewport={'width':1000,'height':768})
        try:
            page=context.pages[0]
            worker=context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker',timeout=15000)
            errors=[];page.on('pageerror',lambda e: errors.append(str(e)))
            def route(r):
                url=r.request.url
                if '/watch?' in url:r.fulfill(status=200,content_type='text/html',body=html)
                elif '/fixture.mp4' in url:
                    rng=r.request.headers.get('range','')
                    if rng.startswith('bytes='):
                        a,b=rng[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1)
                        r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
                    else:r.fulfill(status=200,content_type='video/mp4',headers={'Accept-Ranges':'bytes'},body=data)
                elif '/api/timedtext?' in url:r.fulfill(status=200,content_type='application/json',body=json.dumps(body))
                else:r.fulfill(status=404,body='')
            page.route('https://www.youtube.com/**',route)
            page.goto('https://www.youtube.com/watch?v=fixture1')
            page.wait_for_selector('#subtitle-mine-bar')
            page.wait_for_function("document.querySelector('video').readyState>=2")
            line=page.locator('.sm-line')
            assert line.inner_text()=='Waiting for YouTube captions.'
            # Mount precedes the asynchronously inserted caption control.
            page.keyboard.press('Control+c');page.wait_for_timeout(600);page.evaluate("addCC()")
            page.wait_for_function('ccClicks===1')
            page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')")
            def seek(t,expected):
                page.evaluate("(t)=>document.querySelector('video').currentTime=t",t)
                page.wait_for_function("(x)=>document.querySelector('.sm-line').textContent===x",arg=expected)
            seek(4.9,'Hello.')
            page.evaluate("document.querySelector('video').play()")
            page.wait_for_function("document.querySelector('.sm-line').textContent==='World!'")
            assert 5<=page.evaluate("document.querySelector('video').currentTime")<5.35
            page.evaluate("document.querySelector('video').pause()")
            seek(5.1,'World!')
            toggle=page.get_by_role('button',name='Settings',exact=True)
            panel=page.locator('#subtitle-mine-bar');settings=page.locator('#subtitle-mine-settings')
            assert toggle.get_attribute('aria-expanded')=='false' and not settings.is_visible()
            assert page.get_by_role('button',name='Toggle transcript',exact=True).is_visible() and page.get_by_role('button',name='Replay subtitle').is_visible()
            assert panel.evaluate("p=>p.querySelector('.sm-line').getBoundingClientRect().bottom<=p.querySelector('.sm-footer-actions').getBoundingClientRect().top+1")
            panel.screenshot(path=str(root/'build'/'compact-controls-closed.png'))
            closed=panel.evaluate('p=>p.getBoundingClientRect().height');pref=worker.evaluate("chrome.storage.local.get(['showNativeYoutubeCaptions','subtitleMineListening','subtitleMineTranslation'])")
            toggle.press('Enter');assert toggle.get_attribute('aria-expanded')=='true' and settings.is_visible()
            assert panel.evaluate("p=>p.querySelector('.sm-line').getBoundingClientRect().bottom<=p.querySelector('.sm-settings').getBoundingClientRect().top+1")
            assert panel.evaluate('p=>p.getBoundingClientRect().height')>closed
            panel.screenshot(path=str(root/'build'/'compact-controls-open.png'))
            toggle.press('Enter');assert not settings.is_visible() and line.inner_text()=='World!'
            assert worker.evaluate("chrome.storage.local.get(['showNativeYoutubeCaptions','subtitleMineListening','subtitleMineTranslation'])")==pref and page.evaluate('ccClicks')==1
            page.set_viewport_size({'width':320,'height':768});assert panel.evaluate('p=>p.scrollWidth<=p.clientWidth+1');panel.screenshot(path=str(root/'build'/'compact-controls-mobile.png'))
            open_settings(page);assert panel.evaluate('p=>p.scrollWidth<=p.clientWidth+1')
            page.set_viewport_size({'width':1000,'height':768});print('PASS compact settings disclosure, caption-first order, keyboard access, no preference changes, desktop/mobile layout',flush=True)
            # Default preserves the old layout. Toggle shows native captions
            # immediately without touching the actual YouTube CC control.
            setting=page.get_by_role('checkbox',name='Show native captions')
            native=page.locator('.ytp-caption-window-container')
            assert not setting.is_checked() and not native.is_visible()
            page.set_viewport_size({'width':320,'height':768})
            assert page.locator('#subtitle-mine-bar .sm-head').evaluate('(el)=>el.scrollWidth<=el.clientWidth')
            page.set_viewport_size({'width':1000,'height':768})
            setting.check()
            native.wait_for(state='visible')
            assert page.evaluate('ccClicks')==1 and line.inner_text()=='World!'
            assert worker.evaluate("chrome.storage.local.get('showNativeYoutubeCaptions').then(x=>x.showNativeYoutubeCaptions)")
            # A second tab uses the stored setting. Changes synchronize in
            # place, including the first tab while its video stays paused.
            other=context.new_page()
            other.route('https://www.youtube.com/**',route)
            other.goto('https://www.youtube.com/watch?v=other')
            open_settings(other)
            other_setting=other.get_by_role('checkbox',name='Show native captions')
            other.wait_for_function("document.querySelector('.sm-native-caption input')?.checked")
            other.evaluate("addCC()")
            other.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')")
            other.evaluate("document.querySelector('video').currentTime=5.1")
            other.get_by_role('button',name='Mine World').wait_for()
            other.locator('.ytp-caption-window-container').wait_for(state='visible')
            other_setting.uncheck()
            native.wait_for(state='hidden')
            page.wait_for_function("!document.querySelector('.sm-native-caption input').checked")
            assert page.evaluate('ccClicks')==1 and line.inner_text()=='World!'
            setting.check()
            native.wait_for(state='visible')
            other.wait_for_function("document.querySelector('.sm-native-caption input').checked")
            other.close()
            seek(6.5,'World!')
            assert page.locator('.sm-title').inner_text()=='Subtitle Mine · Previous subtitle'
            assert not page.locator('html').evaluate("(el)=>el.classList.contains('subtitle-mine-active')")
            page.get_by_role('button',name='Mine World',exact=True).click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate('received.at(-1).message')=={
                'watchUrl':'https://www.youtube.com/watch?v=fixture1',
                'payload':{'type':'mine','sentence':'World!','expression':'World','start':0,'end':5}}
            assert page.evaluate("document.querySelector('video').paused")
            page.keyboard.press('Space');page.wait_for_function("!document.querySelector('video').paused")
            page.keyboard.press('Space');page.wait_for_function("document.querySelector('video').paused")
            seek(7.2,'Next line.')
            a=page.get_by_role('button',name='Mine Next',exact=True).bounding_box()
            b=page.get_by_role('button',name='Mine line',exact=True).bounding_box()
            page.mouse.move(a['x']+1,a['y']+a['height']/2);page.mouse.down()
            page.mouse.move(b['x']+b['width']-1,b['y']+b['height']/2,steps=8);page.mouse.up()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate('received.at(-1).message.payload.expression')=='Next line'
            seek(.1,'Captions ready. Waiting for the first subtitle.')
            seek(5.1,'World!')
            # Real ad class change while paused must clear words, even without timeupdate.
            page.evaluate("document.querySelector('#movie_player').classList.add('ad-showing')")
            page.wait_for_function("document.querySelector('.sm-line').textContent==='Captions resume after the ad.'")
            assert not page.locator('.sm-word').count()
            assert page.get_by_role('button',name='Replay subtitle').is_disabled()
            page.evaluate("document.querySelector('#movie_player').classList.remove('ad-showing')")
            page.get_by_role('button',name='Mine World').wait_for()
            # A user CC change must not be re-enabled by retries or SPA navigation.
            page.get_by_role('button',name='CC',exact=True).click()
            assert page.evaluate('ccClicks')==2 and not native.is_visible()
            page.evaluate("history.pushState({},'', '/watch?v=fixture2');document.dispatchEvent(new Event('yt-navigate-finish'))")
            page.wait_for_function("document.querySelector('.sm-line').textContent==='Waiting for YouTube captions.'")
            # Late old-video caption data must not be accepted.
            page.evaluate("fetch('/api/timedtext?v=fixture1&lang=en&fmt=json3')")
            page.wait_for_timeout(600)
            assert not page.locator('.sm-word').count()
            assert page.evaluate('ccClicks')==2
            # A fresh watch page with no CC control stops retrying after its deadline.
            page.goto('https://www.youtube.com/watch?v=fixture3')
            page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
            page.wait_for_function("document.querySelector('.sm-native-caption input')?.checked")
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('No captions loaded')",timeout=12000)
            page.evaluate("addCC()")
            page.wait_for_timeout(600)
            assert page.evaluate('ccClicks')==0
            assert not errors,errors
            print('PASS actual extension: late CC, timed split, held caption, exact word/phrase envelope, Space, reverse seek, paused ad, SPA and old-track invalidation, manual CC off, persistent native caption setting and cross-tab synchronization')
        finally:context.close()
