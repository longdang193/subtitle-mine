"""Mode-dependent button/shortcut replay using real Chromium and mocked native YouTube controls."""
import json,shutil,subprocess,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
url='https://www.youtube.com/watch?v=replayfixture'
html="""<!doctype html><meta charset=utf-8><style>body{background:#121212;color:white}video{width:600px;height:340px}#below{width:900px;max-width:100%}input,textarea{display:block}</style>
<div id=movie_player><video muted src='/fixture.mp4'></video><button class=ytp-subtitles-button aria-pressed=true>CC</button></div><div id=below></div>
<input id=editor><textarea id=area></textarea><div id=editable contenteditable=true>Editable</div>
<script>
const p=document.querySelector('#movie_player'),v=p.querySelector('video');
window.actions=[];window.nativeKeys=[];window.editorKeys=[];window.delaySeek=0;window.ignoreSeek=false;
p.seekTo=(seconds,exact)=>{actions.push(['seek',seconds,exact]);if(ignoreSeek)return;if(delaySeek)setTimeout(()=>{v.currentTime=seconds},delaySeek);else v.currentTime=seconds};
p.playVideo=()=>{actions.push(['play']);return v.play()};
p.pauseVideo=()=>{actions.push(['pause']);v.pause()};
function nativeSpace(e){
  if(e.code!=='Space'||e.defaultPrevented)return;
  if(e.target.closest?.('input,textarea,[contenteditable=true]')){
    editorKeys.push([e.type,e.target.id,e.ctrlKey]);return;
  }
  nativeKeys.push([e.type,e.ctrlKey]);if(v.paused)v.play().catch(()=>{});else v.pause();
}
window.addEventListener('keydown',nativeSpace,true);window.addEventListener('keyup',nativeSpace,true);
</script>"""
# Exact source cut inside the first raw caption starts the long sentence at .8,
# not the raw cue's .3 start. It continues across five chunks.
body={'events':[
    {'tStartMs':300,'dDurationMs':1050,'segs':[{'utf8':'Earlier.'},{'utf8':' Ich sehe','tOffsetMs':500}]},
    {'tStartMs':1350,'dDurationMs':550,'segs':[{'utf8':'in vielen Situationen'}]},
    {'tStartMs':1900,'dDurationMs':550,'segs':[{'utf8':'mit vielen Menschen'}]},
    {'tStartMs':2450,'dDurationMs':550,'segs':[{'utf8':'einen grossen Unterschied'}]},
    {'tStartMs':3000,'dDurationMs':550,'segs':[{'utf8':'und lerne dabei.'}]},
    {'tStartMs':4200,'dDurationMs':600,'segs':[{'utf8':'Weiter.'}]}
]}
last=['mit vielen Menschen','einen grossen Unterschied','und lerne dabei.']
with tempfile.TemporaryDirectory(prefix='sm-replay-mode-') as tmp:
    base=Path(tmp);ext=base/'extension';shutil.copytree(ROOT/'build'/'chrome-mining',ext)
    (ext/'background.js').write_text("chrome.runtime.onMessage.addListener((m,s,reply)=>reply({status:'ok'}))",encoding='utf-8')
    media=base/'fixture.mp4'
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=0x203433:s=320x180:r=30','-t','10','-c:v','libx264','-pix_fmt','yuv420p',str(media)],check=True)
    data=media.read_bytes()
    with sync_playwright() as pw:
        ctx=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,
            args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)],viewport={'width':1100,'height':1000})
        try:
            page=ctx.pages[0];errors=[]
            page.on('pageerror',lambda e: errors.append(str(e)))
            worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker',timeout=15000)
            worker.evaluate("chrome.storage.local.set({subtitleMineListening:'sentence'})")
            def route(r):
                u=r.request.url
                if '/watch?' in u:r.fulfill(status=200,content_type='text/html',body=html)
                elif '/fixture.mp4' in u:
                    rng=r.request.headers.get('range','')
                    if rng.startswith('bytes='):
                        a,b=rng[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1)
                        r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
                    else:r.fulfill(status=200,content_type='video/mp4',headers={'Accept-Ranges':'bytes'},body=data)
                elif '/api/timedtext?' in u:r.fulfill(status=200,content_type='application/json',body=json.dumps(body))
                else:r.fulfill(status=404,body='')
            ctx.route('**/*',route);page.goto(url)
            page.wait_for_selector('#subtitle-mine-bar')
            page.evaluate("fetch('/api/timedtext?v=replayfixture&lang=de&fmt=json3')")
            page.wait_for_function("v.readyState>=3&&document.querySelector('.sm-line').textContent.includes('Captions ready')")
            replay=page.get_by_role('button',name='Replay subtitle',exact=True)
            assert replay.get_attribute('aria-keyshortcuts')=='Control+Space'
            assert 'Ctrl+Space' in replay.get_attribute('title')
            assert 'Ctrl+Space' in page.locator('.sm-foot').inner_text()
            def seeks():return page.evaluate("actions.filter(a=>a[0]==='seek')")
            def clear():page.evaluate("actions.length=0;nativeKeys.length=0")
            def seek(t):
                page.evaluate("t=>{v.pause();v.currentTime=t}",t)
                page.wait_for_function("t=>!v.seeking&&Math.abs(v.currentTime-t)<.04&&v.readyState>=3",arg=t)
            def mode(name):
                worker.evaluate("m=>chrome.storage.local.set({subtitleMineListening:m})",name)
                page.wait_for_function("m=>document.querySelector('[aria-label=\"Listening mode\"]').value===m",arg=name)
            def playing_chunk(text):
                page.wait_for_function("t=>!v.paused&&!v.seeking&&document.querySelector('.sm-line').textContent===t",arg=text,timeout=5000)
            def held(at,text):
                page.wait_for_function("t=>v.paused&&document.querySelector('.sm-listening-state').textContent.startsWith('Paused after')&&document.querySelector('.sm-line').textContent===t",arg=text,timeout=7000)
                tm=page.evaluate("v.currentTime")
                assert at<=tm<at+.35,(at,tm)
            def sentence_end():
                held(3.55,last[-1])
                assert page.locator('.sm-sentence-line,.sm-line').all_text_contents()==last
            seek(.45);page.evaluate("v.play()");held(.8,'Earlier.')
            page.locator('#subtitle-mine-bar').focus();page.keyboard.press('Space');sentence_end()
            # Button must replay the earlier precise sentence boundary despite
            # the visible three-chunk cap and a clock already in the gap.
            clear();replay.click()
            assert seeks()==[['seek',.8,True]],seeks()
            playing_chunk('Ich sehe');sentence_end()
            # Global shortcut, including held Ctrl and Space; releasing Ctrl
            # before Space and key repeats cannot toggle the player.
            clear();page.evaluate("document.activeElement.blur()")
            page.keyboard.down('Control');page.keyboard.down('Space');page.keyboard.down('Space')
            page.keyboard.up('Control');page.keyboard.down('Space');page.keyboard.up('Space')
            assert seeks()==[['seek',.8,True]],seeks()
            assert page.evaluate('nativeKeys')==[]
            playing_chunk('Ich sehe');sentence_end()
            # Distinct rapid shortcut gestures while an asynchronous native
            # seek has not moved the clock must not skip to a later sentence.
            clear();page.evaluate("delaySeek=350")
            page.keyboard.press('Control+Space');page.keyboard.press('Control+Space')
            assert page.evaluate('v.paused'), 'native seek has not landed; following sentence must not play yet'
            assert seeks()==[['seek',.8,True]],seeks()
            playing_chunk('Ich sehe');sentence_end()
            assert page.evaluate('nativeKeys')==[]
            page.evaluate("delaySeek=0")
            # Deliberate user seek into a gap (no held boundary) still replays
            # the preceding displayed sentence, not the next one.
            seek(3.9);clear();page.keyboard.press('Control+Space')
            assert seeks()==[['seek',.8,True]],seeks()
            playing_chunk('Ich sehe');sentence_end()
            # While a replay is held regular Space advances, never seeks.
            clear();page.keyboard.press('Space');held(4.8,'Weiter.')
            assert seeks()==[] and page.evaluate('nativeKeys')==[]
            # Both non-sentence modes target current/held chunk, not sentence.
            mode('off');seek(2.7);clear();page.keyboard.press('Control+Space')
            assert seeks()==[['seek',2.45,True]],seeks()
            playing_chunk('einen grossen Unterschied');page.evaluate("v.pause()")
            seek(3.9);clear();replay.click()
            assert seeks()==[['seek',3,True]],seeks()
            playing_chunk('und lerne dabei.');page.evaluate("v.pause()")
            mode('chunk');seek(3.2);page.evaluate("v.play()");held(3.55,'und lerne dabei.')
            clear();page.keyboard.press('Control+Space');assert seeks()==[['seek',3,True]],seeks()
            held(3.55,'und lerne dabei.')
            clear();replay.click();assert seeks()==[['seek',3,True]],seeks()
            held(3.55,'und lerne dabei.')
            # Native API may accept but fail to move the clock. The bounded
            # acknowledgment must expire, stay silent and allow a fresh replay.
            mode('sentence');seek(.45);page.evaluate("v.play()");held(.8,'Earlier.')
            clear();page.evaluate("ignoreSeek=true")
            page.keyboard.press('Control+Space')
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Replay did not reach')",timeout=3000)
            assert page.evaluate('v.paused') and seeks()==[['seek',.3,True]]
            assert page.locator('.sm-line').inner_text()=='Earlier.', 'failed seek must keep the original held sentence at a contiguous boundary'
            page.evaluate("ignoreSeek=false");clear()
            page.keyboard.press('Control+Space');playing_chunk('Earlier.');held(.8,'Earlier.')
            assert seeks()==[['seek',.3,True]]
            # Text controls must receive both events; no accidental replay.
            clear();page.evaluate("editorKeys.length=0")
            for selector in ('#editor','#area','#editable'):
                page.locator(selector).focus();page.keyboard.press('Control+Space')
            assert seeks()==[] and page.evaluate('v.paused')
            assert page.evaluate('editorKeys')==[[kind,name,True] for name in ('editor','area','editable') for kind in ('keydown','keyup')],page.evaluate('editorKeys')
            assert page.evaluate('nativeKeys')==[]
            assert not errors,errors
            print('PASS replay button and Ctrl+Space: exact full sentence boundary, bounded held window, gap, native seek delay/coalescing, press/hold/release, chunk/off, editable isolation and normal Space')
        finally:ctx.close()
