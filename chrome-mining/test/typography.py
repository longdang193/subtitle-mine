"""Offline unpacked extension fixture: real Settings sliders and reload persistence."""
import json,shutil,subprocess,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
texts=['Passen wir aufeinander auf.','Achtet auf Anzeichen von Unterk\u00fchlung,','wie undeutliches Sprechen und irrationales Verhalten.']
translations=['Look out for each other.','Watch for signs of hypothermia,','like slurred speech and irrational behavior.']
def track(lines):return {'events':[{'tStartMs':500+i*700,'dDurationMs':700,'segs':[{'utf8':t}]} for i,t in enumerate(lines)]}
html="""<!doctype html><meta charset=utf-8><style>body{background:#121212;color:white}video{width:600px;max-width:100%;height:340px}#below{width:900px;max-width:100%}</style>
<div id=player><div id=movie_player><video muted src='/fixture.mp4'></video><button class=ytp-subtitles-button aria-pressed=true>CC</button></div></div><div id=below></div>"""
with tempfile.TemporaryDirectory(prefix='sm-typography-') as tmp:
    base=Path(tmp);ext=base/'extension';shutil.copytree(ROOT/'build'/'chrome-mining',ext)
    (ext/'background.js').write_text("chrome.runtime.onMessage.addListener((message,sender,reply)=>reply({status:'ok'}));",encoding='utf-8')
    video=base/'fixture.mp4';subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=0x203433:s=320x180:r=30','-t','5','-c:v','libx264','-pix_fmt','yuv420p',str(video)],check=True)
    data=video.read_bytes()
    with sync_playwright() as pw:
        ctx=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)],viewport={'width':1100,'height':1000})
        try:
            page=ctx.pages[0];errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
            worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker',timeout=15000)
            worker.evaluate("chrome.storage.local.set({subtitleMineTranslation:{mode:'site',target:'en',source:''}})")
            def route(r):
                url=r.request.url
                if '/watch?' in url:r.fulfill(status=200,content_type='text/html',body=html)
                elif '/fixture.mp4' in url:
                    rng=r.request.headers.get('range','')
                    if rng.startswith('bytes='):
                        a,b=rng[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1)
                        r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
                    else:r.fulfill(status=200,content_type='video/mp4',body=data)
                elif '/api/timedtext?' in url:r.fulfill(status=200,content_type='application/json',body=json.dumps(track(translations if 'tlang=en' in url else texts)))
                else:r.fulfill(status=404,body='')
            ctx.route('**/*',route)
            def load():
                page.goto('https://www.youtube.com/watch?v=fixture1');page.wait_for_selector('#subtitle-mine-bar')
                page.evaluate("fetch('/api/timedtext?v=fixture1&lang=de&fmt=json3')")
                page.wait_for_function("document.querySelector('video').readyState>=3")
                page.evaluate("const v=document.querySelector('video');v.pause();v.currentTime=.7")
                page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Passen wir')")
                page.wait_for_function("document.querySelector('.sm-translation-text')?.textContent.includes('Look out')")
            def values():
                return page.evaluate("""()=>{const a=getComputedStyle(document.querySelector('.sm-line')),b=getComputedStyle(document.querySelector('.sm-translation-line'));return [parseFloat(a.fontSize),parseFloat(b.fontSize),parseFloat(a.lineHeight),parseFloat(a.paddingTop),parseFloat(b.paddingBottom)]}""")
            def open_settings():
                page.locator('#subtitle-mine-bar').get_by_role('button',name='Settings',exact=True).click()
                page.locator('#subtitle-mine-settings').wait_for(state='visible')
            load();default=values();assert default==[22,16.5,34.1,9,9],default
            group=page.get_by_role('group',name='Subtitle appearance');assert not group.is_visible();open_settings()
            orig=group.get_by_role('slider',name='Original font size');trans=group.get_by_role('slider',name='Translation font size')
            spacing=group.get_by_role('slider',name='Line spacing');rows=group.get_by_role('slider',name='Subtitle spacing')
            for ctrl in [orig,trans,spacing,rows]:assert ctrl.is_enabled() and ctrl.input_value()=='1'
            before=page.evaluate("document.querySelector('video').currentTime")
            # Keep the mouse down while moving the slider: style changes before persistence.
            rect=orig.bounding_box();x=rect['x']+rect['width']*.75;y=rect['y']+rect['height']/2
            page.mouse.move(x,y);page.mouse.down();page.mouse.move(rect['x']+rect['width']*.9,y)
            assert values()[0]>default[0] and worker.evaluate("chrome.storage.local.get('subtitleMineOriginalScale')")=={}
            page.mouse.up()
            orig.press('End');trans.press('Home');spacing.press('End');rows.press('Home')
            page.wait_for_function("getComputedStyle(document.querySelector('.sm-line')).fontSize==='44px'")
            changed=values();assert changed[0]==44 and abs(changed[1]-12.375)<.01 and abs(changed[2]-102.3)<.03 and changed[3]==2.25 and changed[4]==2.25,changed
            assert abs(page.evaluate("document.querySelector('video').currentTime")-before)<.05
            page.wait_for_function("document.querySelector('[aria-label=\"Original font size\"]').getAttribute('aria-valuetext')==='200%'")
            keys=['subtitleMineOriginalScale','subtitleMineTranslationScale','subtitleMineLineSpacing','subtitleMineRowSpacing']
            for _ in range(50):
                saved=worker.evaluate('keys=>chrome.storage.local.get(keys)',keys)
                if saved==dict(zip(keys,[2,.75,1.5,.25])):break
                page.wait_for_timeout(50)
            assert saved==dict(zip(keys,[2,.75,1.5,.25])),saved
            load();assert values()==changed
            open_settings();assert float(group.get_by_role('slider',name='Translation font size').input_value())==.75
            page.set_viewport_size({'width':350,'height':600});page.wait_for_timeout(100)
            assert page.evaluate("""()=>{const p=document.querySelector('#subtitle-mine-bar'),s=document.querySelector('.sm-typography');return p.scrollWidth<=p.clientWidth+1&&s.scrollWidth<=s.clientWidth+1}""")
            group.get_by_role('button',name='Reset subtitle appearance').click()
            page.wait_for_function("document.querySelector('[aria-label=\"Original font size\"]').value==='1'")
            page.set_viewport_size({'width':1100,'height':1000});page.wait_for_timeout(100);assert values()==default,values()
            load();assert values()==default;assert not errors,errors
            print('PASS: real Chrome Settings, independent sizes and spacing, defaults, keyboard, local persistence, responsive layout, reset and reload.')
        finally:ctx.close()
