"""Real unpacked Chromium regression using synthetic, silent Tagesschau players.

Run node chrome-mining/build.js, then python chrome-mining/test/tagesschau-stream.py.
All requests are intercepted; no real media, profile, native helper or provider.
"""
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
from fixture_settings import open_settings

root = Path(__file__).resolve().parents[2]
origin = 'https://www.tagesschau.de'
def metadata(number):
    return {'mc': {'subtitles': [{'kind': 'normal', 'languageCode': 'de',
            'sources': [{'kind': 'ebutt', 'url': f'{origin}/video/untertitel-{number}.xml'}]}]}}
def ttml(first, second):
    return '<tt:tt xmlns:tt="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:timeBase="media"><tt:body><tt:div>' + (
        f'<tt:p begin="00:00:01.000" end="00:00:03.000"><tt:span>{first}</tt:span></tt:p>'
        f'<tt:p begin="00:00:03.000" end="00:00:05.000"><tt:span>{second}</tt:span></tt:p>'
        '<tt:p begin="00:00:07.000" end="00:00:09.000">Weiter geht es.</tt:p>'
        '<tt:p begin="00:00:10.000" end="00:00:14.000">Erste Stimme.</tt:p>'
        '<tt:p begin="00:00:11.000" end="00:00:13.000">Zweite Stimme.</tt:p>'
    ) + '</tt:div></tt:body></tt:tt>'
def player(identifier, number):
    return (
        f"<div id='{identifier}' data-v-type='MediaPlayer' data-v='{json.dumps(metadata(number))}'>"
        "<div class='ardplayer'><video muted preload='auto' src='/fixture.mp4'></video>"
        '<div class="ardplayer-untertitel">Native caption fixture</div></div></div>'
    )
html = (
    '<!doctype html><meta charset=utf-8><style>body{background:#121212;color:white}'
    "video{width:480px;height:180px}.ardplayer-untertitel{width:300px;height:30px}"
    '</style><main>'+player('first', 111)+player('second', 222)+'</main>'
)
bodies = {
    '111': ttml('Heute ist das', 'Wetter schön.'),
    '222': ttml('Wir lernen heute', 'neue Wörter.'),
    '333': ttml('Dieser Text ist', 'veraltet.'),
    '444': ttml('Dieser Text ist', 'aktuell.'),
    '555': ttml('Das dritte Video', 'ist neu.')
}
with tempfile.TemporaryDirectory(prefix='subtitle-tagesschau-') as tmp:
    base = Path(tmp)
    ext = base / 'extension'
    shutil.copytree(root / 'build' / 'chrome-mining', ext)
    (ext / 'background.js').write_text("""
    globalThis.received=[];
    chrome.runtime.onMessage.addListener((message,sender,reply)=>{
      received.push({message,url:sender.url});reply({status:'ok'});
    });
    """, encoding='utf-8')
    video = base / 'fixture.mp4'
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i',
        'color=c=0x203433:s=320x180:r=10','-t','24','-an','-c:v','libx264','-pix_fmt','yuv420p',str(video)],check=True)
    data = video.read_bytes()
    with sync_playwright() as pw:
        context = pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,args=[
            '--disable-extensions-except='+str(ext),'--load-extension='+str(ext)],viewport={'width':1000,'height':768})
        try:
            page = context.pages[0]
            worker = context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker',timeout=15000)
            errors=[];page.on('pageerror',lambda error: errors.append(str(error)))
            requests=[];slow=[]
            def route(r):
                url=r.request.url
                requests.append(url)
                if url==origin+'/multimedia':r.fulfill(status=200,content_type='text/html',body=html)
                elif url==origin+'/fixture.mp4':
                    rng=r.request.headers.get('range','')
                    if rng.startswith('bytes='):
                        a,b=rng[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1)
                        r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
                    else:r.fulfill(status=200,content_type='video/mp4',headers={'Accept-Ranges':'bytes'},body=data)
                elif '/video/untertitel-' in url:
                    number=url.split('untertitel-')[-1].split('.')[0]
                    if number=='333':slow.append(r)
                    else:r.fulfill(status=200,content_type='application/xml',body=bodies[number])
                else:r.abort()
            page.route('**/*',route)
            page.goto(origin+'/multimedia')
            page.wait_for_function("[...document.querySelectorAll('video')].every(v=>v.readyState>=2)")
            page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
            line=page.locator('.sm-line')

            def seek(identifier,t,expected):
                page.evaluate("([id,t])=>document.querySelector('#'+id+' video').currentTime=t",[identifier,t])
                page.wait_for_function("(x)=>document.querySelector('.sm-line').textContent===x",arg=expected,timeout=5000)
            seek('first',3.5,'Wetter schön.')
            assert page.evaluate("document.querySelector('#subtitle-mine-bar').previousElementSibling.id")=='first'
            assert len([u for u in requests if 'untertitel-222' in u])==0
            page.get_by_role('button',name='Mine Wetter',exact=True).click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate('received.at(-1).message')=={
                'watchUrl':origin+'/multimedia',
                'payload':{'type':'mine','sentence':'Heute ist das Wetter schön.','expression':'Wetter','start':14,'end':20}}
            page.keyboard.press('Space');page.wait_for_function("!document.querySelector('#first video').paused")
            page.keyboard.press('Space');page.wait_for_function("document.querySelector('#first video').paused")
            # Full timed track navigation still works.
            page.get_by_role('button',name='Next subtitle').click()
            page.wait_for_function("document.querySelector('.sm-line').textContent==='Weiter geht es.'")
            page.keyboard.press('Space');page.wait_for_function("document.querySelector('#first video').paused")
            # Both players now have positive time, but the latest player must
            # remain selected even after its video is paused during mining.
            page.evaluate("()=>{const v=document.querySelector('#second video');v.currentTime=3.5;return v.play()}")
            page.wait_for_function("document.querySelector('.sm-line').textContent==='neue Wörter.'",timeout=5000)
            assert page.evaluate("document.querySelector('#subtitle-mine-bar').previousElementSibling.id")=='second'
            assert page.locator('#first .ardplayer-untertitel').evaluate("e=>getComputedStyle(e).opacity")== '1'
            assert page.locator('#second .ardplayer-untertitel').evaluate("e=>getComputedStyle(e).opacity")== '0'
            setting=page.get_by_role('checkbox',name='Show native captions')
            setting.check()
            page.wait_for_function("getComputedStyle(document.querySelector('#second .ardplayer-untertitel')).opacity==='1'")
            assert line.inner_text()=='neue Wörter.'
            setting.uncheck()
            page.wait_for_function("getComputedStyle(document.querySelector('#second .ardplayer-untertitel')).opacity==='0'")
            page.get_by_role('button',name='Mine Wörter',exact=True).click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')",timeout=2500)
            assert page.evaluate("document.querySelector('#second video').paused")
            assert worker.evaluate('received.at(-1).message.payload')=={
                'type':'mine','sentence':'Wir lernen heute neue Wörter.','expression':'Wörter','start':22,'end':28}
            assert page.evaluate("document.querySelector('#subtitle-mine-bar').previousElementSibling.id")=='second'

            # Metadata changes on the same player: the slow old request must
            # never overwrite the new source, and stale words are cleared.
            page.evaluate("data=>{document.querySelector('#second .ardplayer-untertitel').textContent='';document.querySelector('#second').setAttribute('data-v',JSON.stringify(data))}",metadata(333))
            page.wait_for_function("!document.querySelector('.sm-word')",timeout=5000)
            page.wait_for_timeout(100)
            assert slow,requests
            page.evaluate("data=>document.querySelector('#second').setAttribute('data-v',JSON.stringify(data))",metadata(444))
            seek('second',3.5,'aktuell.')
            try:slow[0].fulfill(status=200,content_type='application/xml',body=bodies['333'])
            except Exception:pass # AbortController may have already cancelled it.
            page.wait_for_timeout(100)
            assert line.inner_text()=='aktuell.'

            # Replace the selected video/player and change route in one document.
            page.evaluate("html=>{document.querySelector('main').innerHTML=html;history.pushState({},'','/multimedia/video')}",player('third',555))
            page.wait_for_function("document.querySelector('#third video').readyState>=2")
            seek('third',3.5,'ist neu.')
            assert page.evaluate("document.querySelector('#subtitle-mine-bar').previousElementSibling.id")=='third'
            page.get_by_role('button',name='Mine neu',exact=True).click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate('received.at(-1).message')=={
                'watchUrl':origin+'/multimedia/video',
                'payload':{'type':'mine','sentence':'Das dritte Video ist neu.','expression':'neu','start':21,'end':24}}
            seek('third',11.5,'Erste Stimme. Zweite Stimme.')
            seek('third',13.5,'Erste Stimme.')
            # The sidebar represents both overlapping subtitle voices and uses
            # the selected third player, not the previously detached article player.
            page.get_by_role('button',name='Toggle transcript',exact=True).click()
            sidebar=page.locator('#subtitle-mine-transcript');sidebar.wait_for()
            assert sidebar.evaluate("e=>e.previousElementSibling.id")=='subtitle-mine-bar'
            search=sidebar.get_by_role('searchbox',name='Search transcript');search.fill('Zweite Stimme')
            assert sidebar.locator('.sm-tr-row').count()>=1
            sidebar.get_by_role('button',name='Mine Zweite from transcript',exact=True).first.click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate('received.at(-1).message.payload.expression')=='Zweite'
            assert worker.evaluate('received.at(-1).message.watchUrl')==origin+'/multimedia/video'
            sidebar.get_by_role('button',name='Close transcript').click()
            # TTML uses the shared timed pause plan. Chunk mode waits until
            # both simultaneous speakers finish instead of stopping at 13s.
            listen=page.get_by_role('combobox',name='Listening mode')
            listen.press('End')
            page.wait_for_function("document.activeElement.id==='subtitle-mine-bar'")
            seek('third',2,'Das dritte Video')
            page.keyboard.press('Space')
            page.wait_for_function("document.querySelector('#third video').paused&&document.querySelector('.sm-listening-state').textContent.startsWith('Paused after sentence')")
            assert 5<=page.evaluate("document.querySelector('#third video').currentTime")<5.35
            assert line.inner_text()=='ist neu.'
            page.keyboard.press('Control+Space')
            page.wait_for_function("!document.querySelector('#third video').paused&&!document.querySelector('#third video').seeking&&document.querySelector('.sm-line').textContent==='Das dritte Video'")
            page.wait_for_function("document.querySelector('#third video').paused&&document.querySelector('.sm-listening-state').textContent.startsWith('Paused after sentence')")
            assert 5<=page.evaluate("document.querySelector('#third video').currentTime")<5.35
            listen.press('Home');listen.press('ArrowDown')
            page.wait_for_function("document.activeElement.id==='subtitle-mine-bar'")
            seek('third',10.7,'Erste Stimme.')
            page.keyboard.press('Space')
            page.wait_for_function("document.querySelector('#third video').paused&&document.querySelector('.sm-listening-state').textContent.startsWith('Paused after chunk')")
            assert 14<=page.evaluate("document.querySelector('#third video').currentTime")<14.35
            assert line.inner_text()=='Erste Stimme.'
            assert not errors,errors
            print('PASS Tagesschau: exact TTML handoff, two-player selection and pause/resume, timed navigation, scoped native preference, source race and player replacement')
        finally:context.close()
