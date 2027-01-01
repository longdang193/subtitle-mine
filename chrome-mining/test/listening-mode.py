"""Real unpacked Chromium playback clocks; no real website or provider traffic."""
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
from fixture_settings import open_settings

root=Path(__file__).resolve().parents[2]
youtube="""<!doctype html><meta charset=utf-8><style>body{background:#121212;color:white}video{width:600px;height:340px}#below{width:700px;max-width:100%}</style>
<div id=player><div id=movie_player><video muted src='/fixture.mp4'></video><button class=ytp-subtitles-button aria-pressed=true>CC</button></div></div><div id=below></div>"""
netflix="""<!doctype html><meta charset=utf-8><style>body{margin:0;background:#111;color:white}.watch-video{position:relative;width:100vw;height:100vh}video{width:100%;height:100%}.player-timedtext{position:absolute;bottom:15%;width:100%;text-align:center}</style>
<div class=watch-video><video muted src='/fixture.mp4'></video><div class=player-timedtext></div></div>"""
body={'events':[
    {'tStartMs':500,'dDurationMs':1000,'segs':[{'utf8':'Wir lernen'}]},
    {'tStartMs':1500,'dDurationMs':2500,'segs':[{'utf8':'Deutsch.','tOffsetMs':0},{'utf8':' Noch einmal.','tOffsetMs':1000}]},
    {'tStartMs':4000,'dDurationMs':1500,'segs':[{'utf8':'Das ist gut.'}]},
    {'tStartMs':6500,'dDurationMs':1000,'segs':[{'utf8':'Unfinished'}]},
    {'tStartMs':10100,'dDurationMs':500,'segs':[{'utf8':'Hallo.'}]},
    {'tStartMs':10600,'dDurationMs':1400,'segs':[{'utf8':'Guten Morgen.'}]},
    {'tStartMs':12000,'dDurationMs':1000,'segs':[{'utf8':'Bis bald.'}]}]}
ordinal_chunks=['Am','19.','Januar kommt er zur\u00fcck.','Wir sprechen z.','B.','\u00fcber Autos.']
ordinal_body={'events':[{'tStartMs':1000+2000*i,'dDurationMs':1500,'segs':[{'utf8':text}]} for i,text in enumerate(ordinal_chunks)]}
with tempfile.TemporaryDirectory(prefix='sm-listening-') as tmp:
    base=Path(tmp);ext=base/'extension';shutil.copytree(root/'build'/'chrome-mining',ext)
    (ext/'background.js').write_text("""globalThis.received=[];chrome.runtime.onMessage.addListener((message,sender,reply)=>{received.push(message);reply({status:'ok'})});""",encoding='utf-8')
    video=base/'fixture.mp4'
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=0x203433:s=320x180:r=30','-t','24','-c:v','libx264','-pix_fmt','yuv420p',str(video)],check=True)
    data=video.read_bytes()
    with sync_playwright() as pw:
        ctx=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)],viewport={'width':1000,'height':768})
        try:
            page=ctx.pages[0];errors=[];page.on('pageerror',lambda e: errors.append(str(e)))
            worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker',timeout=15000)
            def route(r):
                url=r.request.url
                if '/watch?' in url:r.fulfill(status=200,content_type='text/html',body=youtube)
                elif 'netflix.com/watch/' in url:r.fulfill(status=200,content_type='text/html',body=netflix)
                elif '/fixture.mp4' in url:
                    rng=r.request.headers.get('range','')
                    if rng.startswith('bytes='):
                        a,b=rng[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1)
                        r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
                    else:r.fulfill(status=200,content_type='video/mp4',headers={'Accept-Ranges':'bytes'},body=data)
                elif '/api/timedtext?' in url:r.fulfill(status=200,content_type='application/json',body=json.dumps(ordinal_body if "v=ordinalfixture" in url else body))
                else:r.fulfill(status=404,body='')
            ctx.route('**/*',route)
            page.goto('https://www.youtube.com/watch?v=listening1')
            page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
            page.evaluate("fetch('/api/timedtext?v=listening1&lang=de&fmt=json3')")
            page.wait_for_function("document.querySelector('video').readyState>=3")
            page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')")
            mode=page.get_by_role('combobox',name='Listening mode')
            note=page.locator('.sm-listening-state');line=page.locator('.sm-line')
            assert mode.input_value()=='off'
            def seek(t):
                page.evaluate("t=>{const v=document.querySelector('video');v.pause();v.currentTime=t}",t)
                page.wait_for_function("t=>{const v=document.querySelector('video');return !v.seeking&&Math.abs(v.currentTime-t)<.04&&v.readyState>=3}",arg=t)
            def play():
                page.evaluate("document.querySelector('video').play()")
                page.wait_for_function("!document.querySelector('video').paused")
            def until(t):
                page.wait_for_function("t=>document.querySelector('video').currentTime>=t",arg=t,timeout=5000)
            def paused_at(t,text):
                page.wait_for_function("document.querySelector('video').paused&&document.querySelector('.sm-listening-state').textContent.startsWith('Paused after')",timeout=5000)
                actual=page.evaluate("document.querySelector('video').currentTime")
                assert t<=actual<t+.35,(t,actual)
                assert line.inner_text()==text,(text,line.inner_text(),actual)
                assert page.locator('html').evaluate("el=>el.classList.contains('subtitle-mine-active')")
                return actual-t
            seek(.9);play();until(1.7)
            assert not page.evaluate("document.querySelector('video').paused") and note.inner_text()==''
            seek(1.05);mode.press('ArrowDown')
            page.wait_for_function("document.activeElement.id==='subtitle-mine-bar'")
            play();errors_at=[paused_at(1.5,'Wir lernen')]
            # Even at an adjacent cue boundary, mine the just-heard source.
            page.get_by_role('button',name='Mine lernen',exact=True).click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate('received.at(-1).payload')=={'type':'mine','sentence':'Wir lernen Deutsch.','expression':'lernen','start':4,'end':10}
            page.keyboard.press('Space');errors_at.append(paused_at(4,'Noch einmal.'))
            # Native replay button still follows the held cue, not the next one.
            page.get_by_role('button',name='Replay subtitle').click()
            page.wait_for_function("!document.querySelector('video').paused")
            errors_at.append(paused_at(4,'Noch einmal.'))
            seek(.9);mode.press('End');play()
            # Must continue across raw chunk at 1.5 and pause at the timed sentence cut 2.5.
            errors_at.append(paused_at(2.5,'Deutsch.'))
            # Reported trap: click a transcript timestamp, then leave keyboard
            # focus on that same row as Listening pauses. Space must resume,
            # not activate the timestamp and rewind the same sentence.
            page.get_by_role('button',name='Toggle transcript').click()
            sidebar=page.locator('#subtitle-mine-transcript')
            timestamp=sidebar.locator('.sm-tr-row').filter(has_text='Noch einmal.').locator('.sm-tr-time')
            timestamp.click()
            assert page.evaluate("document.activeElement.id==='subtitle-mine-bar'")
            page.wait_for_function("!document.querySelector('video').paused&&!document.querySelector('video').seeking")
            paused_at(4,'Noch einmal.')
            timestamp.focus()
            assert page.evaluate("document.activeElement.classList.contains('sm-tr-time')")
            page.keyboard.press('Space')
            paused_at(5.5,'Das ist gut.')
            sidebar.get_by_role('button',name='Close transcript').click()
            # Re-enter the standard sequence for remaining regression checks.
            seek(1.8);play();paused_at(2.5,'Deutsch.')
            # Space also works when focus is on body rather than the mining panel.
            page.evaluate("document.activeElement.blur()")
            page.keyboard.press('Space');errors_at.append(paused_at(4,'Noch einmal.'))
            page.keyboard.press('Space');errors_at.append(paused_at(5.5,'Das ist gut.'))
            page.keyboard.press('Space');until(7.7)
            assert not page.evaluate("document.querySelector('video').paused")
            # Two distinct cue starts share the displayed whole-second label,
            # just like the reported 4:39 rows. Verify both are reachable.
            seek(10.2);play();paused_at(10.6,'Hallo.')
            page.get_by_role('button',name='Toggle transcript').click()
            sidebar=page.locator('#subtitle-mine-transcript')
            first=sidebar.locator('.sm-tr-row').filter(has_text='Hallo.').locator('.sm-tr-time')
            second=sidebar.locator('.sm-tr-row').filter(has_text='Guten Morgen.').locator('.sm-tr-time')
            assert first.inner_text()==second.inner_text()=='0:10'
            second.click();paused_at(12,'Guten Morgen.')
            second.focus();page.keyboard.press('Space');paused_at(13,'Bis bald.')
            # Enter on a timestamp retains its deliberate seek semantics.
            first.focus();page.keyboard.press('Enter');paused_at(10.6,'Hallo.')
            # A focused replay control also must not trap Space after auto-pause.
            page.get_by_role('button',name='Replay subtitle').focus()
            page.keyboard.press('Space');paused_at(12,'Guten Morgen.')
            # Actual YouTube exposes a controller with its own seek/play/pause
            # state. Exercise it as well as the earlier plain-video fallback.
            # When the media element is manipulated behind its back, emulate
            # a controller restoring a stale seek position after pause.
            page.evaluate("""() => {
              const p=document.querySelector('#movie_player'),v=p.querySelector('video');
              const calls=window.nativePlaybackCalls=[];
              let controllerSeek=10.1, nativePause=false;
              p.seekTo=(seconds,allowSeekAhead)=>{calls.push(['seek',seconds,allowSeekAhead]);controllerSeek=seconds;v.currentTime=seconds};
              p.playVideo=()=>{calls.push(['play']);return v.play()};
              p.pauseVideo=()=>{calls.push(['pause']);nativePause=true;v.pause()};
              v.addEventListener('pause',window.fixtureNativePause=()=>{
                if(nativePause){nativePause=false;return}
                if(v.currentTime>controllerSeek+.1&&v.currentTime<13)
                  setTimeout(()=>{v.currentTime=controllerSeek},40)
              });
            }""")
            first.click();paused_at(10.6,'Hallo.')
            page.keyboard.press('Space');paused_at(12,'Guten Morgen.')
            page.wait_for_timeout(150)
            assert page.evaluate("document.querySelector('video').currentTime")>=12
            assert page.evaluate("nativePlaybackCalls")==[['seek',10.1,True],['play'],['pause'],['play'],['pause']]
            # Remove fixture API to retain coverage of fallback and other sites.
            page.evaluate("""()=>{const p=document.querySelector('#movie_player');
              p.querySelector('video').removeEventListener('pause',window.fixtureNativePause);
              delete p.seekTo;delete p.playVideo;delete p.pauseVideo;}""")
            sidebar.get_by_role('button',name='Close transcript').click()
            # Seek across a boundary while playing: don't pause at the skipped cue.
            seek(1);play();page.evaluate("document.querySelector('video').currentTime=4.5")
            errors_at.append(paused_at(5.5,'Das ist gut.'))
            # Rate changes keep the timer tied to the actual media clock.
            seek(1.0);play();page.evaluate("document.querySelector('video').playbackRate=1.5")
            errors_at.append(paused_at(2.5,'Deutsch.'))
            page.evaluate("document.querySelector('video').playbackRate=1")
            # Disabling the preference cancels a currently armed deadline.
            seek(1.8);play();mode.press('Home');until(2.8)
            assert not page.evaluate("document.querySelector('video').paused")
            mode.press('End')
            # Ads must not auto-pause even when their clock crosses old cue times.
            seek(1);page.evaluate("document.querySelector('#movie_player').classList.add('ad-showing')");play();until(3)
            assert not page.evaluate("document.querySelector('video').paused") and not note.inner_text()
            page.evaluate("document.querySelector('#movie_player').classList.remove('ad-showing')")
            errors_at.append(paused_at(4,'Noch einmal.'))
            # New SPA route invalidates held row/deadline; preference remains.
            page.evaluate("history.pushState({},'', '/watch?v=listening2');document.dispatchEvent(new Event('yt-navigate-finish'))")
            page.wait_for_function("document.querySelector('.sm-line').textContent==='Waiting for YouTube captions.'")
            assert mode.input_value()=='sentence' and not note.inner_text().startswith('Paused after')
            seek(.9);play();until(3)
            assert not page.evaluate("document.querySelector('video').paused")
            # Exact Android #22 six timed cues on the Chrome entry point.
            page.goto('https://www.youtube.com/watch?v=ordinalfixture')
            page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
            page.evaluate("fetch('/api/timedtext?v=ordinalfixture&lang=de&fmt=json3')")
            page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')")
            assert mode.input_value()=='sentence'
            page.evaluate("document.querySelector('video').playbackRate=2")
            panel=page.locator('.sm-sentence-line,.sm-line')
            seek(1.05);play();paused_at(6.5,ordinal_chunks[2])
            assert panel.all_text_contents()==ordinal_chunks[:3]
            page.keyboard.press('Control+Space');page.wait_for_function("!document.querySelector('video').paused&&document.querySelector('video').currentTime<2")
            paused_at(6.5,ordinal_chunks[2])
            assert panel.all_text_contents()==ordinal_chunks[:3]
            page.keyboard.press('Space');paused_at(12.5,ordinal_chunks[-1])
            assert panel.all_text_contents()==ordinal_chunks[3:]
            page.get_by_role('button',name='Replay subtitle').click();page.wait_for_function("!document.querySelector('video').paused&&document.querySelector('video').currentTime<8")
            paused_at(12.5,ordinal_chunks[-1])
            assert panel.all_text_contents()==ordinal_chunks[3:]
            # Pause after chunk must retain all six raw boundaries; changing mode
            # must remove accumulated history and replay only one held cue.
            mode.press('ArrowUp');seek(1.05);play();paused_at(2.5,ordinal_chunks[0])
            for i,text in enumerate(ordinal_chunks[1:],1):
                page.keyboard.press('Space');paused_at(2.5+2*i,text)
                assert panel.all_text_contents()==[text]
            mode.press('End')
            # Native TextTrack path through the same shared control.
            page.goto('https://www.netflix.com/watch/1234567')
            page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
            page.wait_for_function("document.querySelector('video').readyState>=3")
            assert mode.input_value()=='sentence'
            page.evaluate("""()=>{const v=document.querySelector('video');const track=v.addTextTrack('subtitles','German','de');track.mode='showing';
              track.addCue(new VTTCue(.5,1.5,'Wir lernen'));track.addCue(new VTTCue(1.5,3,'Deutsch.'));track.addCue(new VTTCue(3,4,'Weiter.'));window.fixtureTrack=track;}""")
            seek(.9);page.wait_for_function("document.querySelector('.sm-line').textContent==='Wir lernen'")
            play();errors_at.append(paused_at(3,'Deutsch.'))
            page.keyboard.press('Space');errors_at.append(paused_at(4,'Weiter.'))
            # DOM-only captions must not use synthetic 0-1 time ranges.
            page.evaluate("fixtureTrack.mode='disabled';document.querySelector('.player-timedtext').textContent='Live fragment.'")
            page.wait_for_function("document.querySelector('.sm-listening-state').textContent.includes('live fragments')")
            seek(.5);play();until(2)
            assert not page.evaluate("document.querySelector('video').paused")
            mode.press('Home');page.wait_for_function("document.querySelector('.sm-listening-state').textContent==='' ")
            assert worker.evaluate("chrome.storage.local.get('subtitleMineListening').then(x=>x.subtitleMineListening)")=='off'
            assert not errors,errors
            print(f'Listening playback: {len(errors_at)} automatic pauses; max overshoot {max(errors_at)*1000:.1f} ms; exact held mining, replay, seek, ads, route, native and fragment fallback passed')
        finally:ctx.close()
