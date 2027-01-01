"""Real Chromium regression: native player and extension must not toggle the same Space twice."""
import json,shutil,subprocess,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
from fixture_settings import open_settings
root=Path(__file__).resolve().parents[2]
html="""<!doctype html><meta charset=utf-8><style>video{width:600px;height:340px}#below{width:700px}</style>
<div id=movie_player><video muted src='/fixture.mp4'></video><button class=ytp-subtitles-button aria-pressed=true>CC</button></div><div id=below></div>
<script>
window.nativeCalls=[];
function nativeToggle(e){
  if(e.code!=='Space'||e.defaultPrevented||e.target.closest?.('input,textarea,select,button,[contenteditable=true]'))return;
  nativeCalls.push(e.type);
  const v=document.querySelector('video');
  if(v.paused)v.play().catch(()=>{});else v.pause();
}
window.addEventListener('keydown',nativeToggle,true);
</script>"""
url='https://www.youtube.com/watch?v=spacefixture'
track={'events':[{'tStartMs':500,'dDurationMs':1000,'segs':[{'utf8':'Hallo.'}]},
                 {'tStartMs':1500,'dDurationMs':1500,'segs':[{'utf8':'Guten Morgen.'}]},
                 {'tStartMs':3000,'dDurationMs':1500,'segs':[{'utf8':'Bis bald.'}]}]}
with tempfile.TemporaryDirectory(prefix='sm-key-arbitration-') as tmp:
    base=Path(tmp); ext=base/'extension';shutil.copytree(root/'build/chrome-mining',ext)
    video=base/'fixture.mp4';subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=0x203433:s=320x180:r=30','-t','8','-c:v','libx264','-pix_fmt','yuv420p',str(video)],check=True)
    data=video.read_bytes()
    with sync_playwright() as pw:
        ctx=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)])
        try:
            page=ctx.pages[0]
            def route(r):
                u=r.request.url
                if '/watch?' in u:r.fulfill(status=200,content_type='text/html',body=html)
                elif '/fixture.mp4' in u:
                    rng=r.request.headers.get('range','')
                    if rng.startswith('bytes='):
                        a,b=rng[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1)
                        r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
                    else:r.fulfill(status=200,content_type='video/mp4',headers={'Accept-Ranges':'bytes'},body=data)
                elif '/api/timedtext?' in u:r.fulfill(status=200,content_type='application/json',body=json.dumps(track))
                else:r.fulfill(status=404,body='')
            ctx.route('**/*',route);page.goto(url)
            open_settings(page)
            mode=page.get_by_role('combobox',name='Listening mode')
            mode.wait_for()
            page.wait_for_function("document.querySelector('video').readyState>=3")
            page.evaluate("fetch('/api/timedtext?v=spacefixture&lang=de&fmt=json3')")
            page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')")
            mode.press('End')
            page.wait_for_function("document.querySelector('[aria-label=\"Listening mode\"]').value==='sentence'")
            page.evaluate("document.querySelector('video').play()")
            page.wait_for_function("document.querySelector('video').paused&&document.querySelector('.sm-listening-state').textContent.startsWith('Paused after')")
            assert page.locator('.sm-line').inner_text()=='Hallo.'
            # With window-level native keydown and document-level extension
            # keydown both active, the old extension toggles the player back.
            page.evaluate("document.activeElement.blur()")
            page.keyboard.press('Space')
            page.wait_for_timeout(200)
            result=page.evaluate("()=>({paused:document.querySelector('video').paused,time:document.querySelector('video').currentTime,calls:nativeCalls})")
            print('Resume:',result)
            assert not result['paused'],result
            page.wait_for_function("document.querySelector('video').paused&&document.querySelector('video').currentTime>=3")
            assert page.locator('.sm-line').inner_text()=='Guten Morgen.'
            print('PASS one Space resumes to next sentence')
            assert result['calls']==[], result
            # A native release handler must not undo the consumed keydown.
            # Repeated keydown events during the same physical press must
            # also not toggle playback a second time.
            page.evaluate("window.addEventListener('keyup',nativeToggle,true)")
            page.keyboard.down('Space')
            page.keyboard.down('Space')
            page.keyboard.up('Space')
            page.wait_for_function("document.querySelector('video').paused&&document.querySelector('video').currentTime>=4.5")
            assert page.locator('.sm-line').inner_text()=='Bis bald.'
            assert page.evaluate('nativeCalls')==[]
            print('PASS keyup and repeated keydown cannot undo resume')
            # Normal editable fields still receive their own Space gesture.
            page.get_by_role('button',name='Toggle transcript').click()
            search=page.get_by_role('searchbox',name='Search transcript')
            search.fill('a');search.press('End');search.press('Space')
            assert search.input_value()=='a '
            assert page.evaluate("document.querySelector('video').paused")
            print('PASS editable Space remains intact')
        finally:ctx.close()

