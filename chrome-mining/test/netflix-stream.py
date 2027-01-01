"""Offline regression against the built, unpacked Chrome extension on a fake Netflix watch page.
Run node chrome-mining/build.js, then python chrome-mining/test/netflix-stream.py.
Uses a silent generated video, a mock Netflix player and a mock native handoff only.
"""
import shutil
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
from fixture_settings import open_settings

root = Path(__file__).resolve().parents[2]

HTML = """<!doctype html><meta charset=utf-8>
<style>
html,body{margin:0;height:100%;background:#000;color:white}
.watch-video{position:relative;width:100vw;height:100vh}
video{width:100%;height:100%;object-fit:contain}
.player-timedtext{position:absolute;bottom:20%;width:100%;text-align:center;font-size:26px;pointer-events:none}
#native-control{position:absolute;bottom:0;left:0}
</style>
<div class="watch-video">
  <video muted playsinline src="/fixture.mp4"></video>
  <div class="player-timedtext"></div>
  <button id="native-control">Native control</button>
</div>
<script>
  window.__seeks = []; window.__directSeeks = []; window.__nativeKeys = [];
  const setter = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'currentTime');
  window.v = document.querySelector('video');
  function instrument(v) {
    Object.defineProperty(v,'currentTime',{
      configurable:true, get(){return setter.get.call(this)},
      set(t){__directSeeks.push(t);setter.set.call(this,t)}
    });
  }
  instrument(v);
  window.netflix = {appContext:{state:{playerApp:{getAPI:()=>({videoPlayer:{
    getAllPlayerSessionIds:()=>['previous','current'],
    getVideoPlayerBySessionId:id=>({seek:ms=>{if(id!=='current')throw Error('wrong session');__seeks.push(ms);setter.set.call(v,ms/1000)}})
  }})}}}};
  window.fixtureSeek=t=>setter.set.call(v,t);
  window.replaceVideo=()=>{
    const replacement=Object.assign(document.createElement('video'),{muted:true,playsInline:true,src:'/fixture.mp4'});
    instrument(replacement);v.replaceWith(replacement);v=replacement;
  };
  window.caption=html=>document.querySelector('.player-timedtext').innerHTML=html;
  window.track=()=>{
    const t=v.addTextTrack('subtitles','Deutsch','de');t.mode='showing';
    t.addCue(new VTTCue(1,3,'Wir lernen'));
    t.addCue(new VTTCue(3,6,'heute Deutsch.'));
    t.addCue(new VTTCue(7,9,'Noch ein Satz.'));
    return t;
  };
  document.addEventListener('keydown',e=>__nativeKeys.push(e.code));
</script>
"""

with tempfile.TemporaryDirectory(prefix="subtitle-netflix-") as tmp:
    base = Path(tmp)
    ext = base / "extension"
    shutil.copytree(root / "build" / "chrome-mining", ext)
    (ext / "background.js").write_text("""
    globalThis.received=[];
    chrome.runtime.onMessage.addListener((message,sender,reply)=>{
      received.push({message,url:sender.url});reply({status:'ok'});
    });
    """, encoding="utf-8")
    video = base / "fixture.mp4"
    subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-y","-f","lavfi","-i",
                    "color=c=0x203433:s=320x180:r=10","-t","24","-c:v","libx264",
                    "-pix_fmt","yuv420p",str(video)], check=True)
    data = video.read_bytes()
    with sync_playwright() as pw:
        context = pw.chromium.launch_persistent_context(
            str(base / "profile"), channel="chromium", headless=True,
            args=["--disable-extensions-except="+str(ext),"--load-extension="+str(ext)],
            viewport={"width":1000,"height":700})
        try:
            page = context.pages[0]
            worker = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker", timeout=15000)
            errors=[]; page.on("pageerror",lambda e: errors.append(str(e)))
            def route(r):
                url = r.request.url
                if "/watch/" in url:
                    r.fulfill(status=200,content_type="text/html",body=HTML)
                elif "/fixture.mp4" in url:
                    rng=r.request.headers.get("range","")
                    if rng.startswith("bytes="):
                        a,b=rng[6:].split("-");a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1)
                        r.fulfill(status=206,content_type="video/mp4",headers={"Accept-Ranges":"bytes","Content-Range":f"bytes {a}-{b}/{len(data)}"},body=data[a:b+1])
                    else:
                        r.fulfill(status=200,content_type="video/mp4",headers={"Accept-Ranges":"bytes"},body=data)
                else:
                    r.fulfill(status=404,body="")
            context.route("https://www.netflix.com/**",route)
            page.goto("https://www.netflix.com/watch/81234567")
            page.wait_for_selector("#subtitle-mine-bar");open_settings(page)
            page.wait_for_function("v.readyState>=2")
            panel=page.locator("#subtitle-mine-bar")
            line=page.locator(".sm-line")
            native=page.locator(".player-timedtext")
            setting=page.get_by_role("checkbox",name="Show native captions")
            page.wait_for_function("!document.querySelector('.sm-native-caption input').disabled")
            assert "Enable captions" in line.inner_text()
            assert panel.bounding_box()["y"]+panel.bounding_box()["height"]<700
            page.evaluate("caption('Heute lernen wir<br>ein wenig Deutsch.')")
            page.get_by_role("button",name="Mine Deutsch",exact=True).wait_for()
            assert line.inner_text()=="Heute lernen wir ein wenig Deutsch."
            assert "Live caption fragment" in page.locator(".sm-title").inner_text()
            assert page.get_by_role("button",name="Replay subtitle").is_disabled()
            page.wait_for_function("getComputedStyle(document.querySelector('.player-timedtext')).opacity==='0'")
            assert native.inner_text()=="Heute lernen wir\nein wenig Deutsch."
            setting.check()
            page.wait_for_function("getComputedStyle(document.querySelector('.player-timedtext')).opacity==='1'")
            assert line.inner_text()=="Heute lernen wir ein wenig Deutsch."
            setting.uncheck()
            page.wait_for_function("getComputedStyle(document.querySelector('.player-timedtext')).opacity==='0'")
            page.evaluate("v.play()")
            page.get_by_role("button",name="Mine Deutsch",exact=True).click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate("received.at(-1).message")=={
                "watchUrl":"https://www.netflix.com/watch/81234567",
                "payload":{"type":"mine","sentence":"Heute lernen wir ein wenig Deutsch.","expression":"Deutsch","start":27,"end":34}}
            assert page.evaluate("v.paused")
            page.keyboard.press("Space")
            page.wait_for_function("!v.paused")
            assert "Space" not in page.evaluate("__nativeKeys")
            page.keyboard.press("Space")
            page.wait_for_function("v.paused")
            assert "Space" not in page.evaluate("__nativeKeys")
            page.locator("#native-control").focus()
            page.keyboard.press("Space")
            assert "Space" in page.evaluate("__nativeKeys")
            page.evaluate("caption('')")
            page.wait_for_function("document.querySelector('.sm-title').textContent.includes('Previous live caption fragment')")
            assert native.evaluate("(el)=>getComputedStyle(el).opacity")=="1"
            # Native seek while paused can precede the subtitle renderer update.
            # Do not accept the previous text at the new playback time.
            page.evaluate("caption('Alter Satz.')")
            page.get_by_role("button",name="Mine Alter",exact=True).wait_for()
            page.evaluate("fixtureSeek(12)")
            page.wait_for_function("!v.seeking")
            page.wait_for_function("document.querySelectorAll('.sm-word').length===0")
            page.wait_for_timeout(300)
            assert not page.locator(".sm-word").count()
            page.evaluate("caption('Anderer Satz.')")
            page.get_by_role("button",name="Mine Anderer",exact=True).wait_for()
            # New URL may arrive before Netflix removes or replaces its old video
            # and caption renderer. Retained old source may never be mined at the new URL.
            page.evaluate("history.pushState({},'', '/watch/81234568');document.body.appendChild(document.createElement('span'))")
            page.wait_for_function("document.querySelectorAll('.sm-word').length===0")
            page.wait_for_timeout(300)
            assert not page.locator(".sm-word").count()
            page.evaluate("caption('');v.remove()")
            panel.wait_for(state="hidden")
            assert not page.locator(".sm-word").count()
            page.evaluate("document.querySelector('.watch-video').prepend(v)")
            page.evaluate("replaceVideo()")
            page.wait_for_function("v.readyState>=2")
            panel.wait_for(state="visible")
            assert "Enable captions" in line.inner_text()
            page.evaluate("caption('Ein neuer Satz.')")
            page.get_by_role("button",name="Mine neuer",exact=True).wait_for()
            page.get_by_role("button",name="Mine neuer",exact=True).click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate("received.at(-1).message")=={
                "watchUrl":"https://www.netflix.com/watch/81234568",
                "payload":{"type":"mine","sentence":"Ein neuer Satz.","expression":"neuer","start":4,"end":9}}
            # Timed caption track can support exact sentence context and Netflix seek API.
            page.evaluate("caption('');track();fixtureSeek(3.2)")
            page.get_by_role("button",name="Mine Deutsch",exact=True).wait_for()
            assert "Live caption fragment" not in page.locator(".sm-title").inner_text()
            page.get_by_role("button",name="Mine Deutsch",exact=True).click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate("received.at(-1).message.payload")=={
                "type":"mine","sentence":"Wir lernen heute Deutsch.","expression":"Deutsch","start":17,"end":24}
            replay=page.get_by_role("button",name="Replay subtitle")
            assert replay.is_enabled()
            replay.click()
            page.wait_for_function("__seeks.length===1")
            assert page.evaluate("__seeks")==[3000]
            assert page.evaluate("__directSeeks")==[], "extension must never directly set Netflix currentTime"
            page.wait_for_function("!v.paused")
            # Transcript timestamps use the exact same site-specific seek API.
            page.evaluate("v.pause()")
            page.get_by_role("button",name="Toggle transcript",exact=True).click()
            sidebar=page.locator("#subtitle-mine-transcript");sidebar.wait_for()
            sidebar.get_by_role("button",name="Seek to 0:07",exact=True).click()
            page.wait_for_function("__seeks.length===2")
            assert page.evaluate("__seeks")==[3000,7000]
            assert page.evaluate("__directSeeks")==[]
            sidebar.get_by_role("button",name="Close transcript").click()
            # Sentence-mode Ctrl+Space uses the native session seek at the
            # first chunk even when the displayed chunk is the final one.
            page.evaluate("v.pause();fixtureSeek(3.2)")
            page.wait_for_function("!v.seeking&&document.querySelector('.sm-line').textContent==='heute Deutsch.'")
            worker.evaluate("chrome.storage.local.set({subtitleMineListening:'sentence'})")
            page.wait_for_function("document.querySelector('[aria-label=\"Listening mode\"]').value==='sentence'")
            page.keyboard.press("Control+Space")
            page.wait_for_function("__seeks.length===3")
            assert page.evaluate("__seeks")==[3000,7000,1000]
            assert page.evaluate("__directSeeks")==[]
            page.wait_for_function("!v.paused&&!v.seeking&&document.querySelector('.sm-line').textContent==='Wir lernen'")
            worker.evaluate("chrome.storage.local.set({subtitleMineListening:'off'})")
            page.wait_for_function("document.querySelector('[aria-label=\"Listening mode\"]').value==='off'")
            # Exact same-start native overlapping cues form one visible interval.
            # Replay must target that interval, not a stale individual speaker.
            page.evaluate("()=>{v.pause();const t=v.textTracks[0];t.addCue(new VTTCue(10,11,'Same start.'));t.addCue(new VTTCue(10,12,'Other voice.'));fixtureSeek(10.3)}")
            page.wait_for_function("!v.seeking&&document.querySelector('.sm-line').textContent.includes('Same start.')&&document.querySelector('.sm-line').textContent.includes('Other voice.')")
            page.keyboard.press("Control+Space")
            page.wait_for_function("__seeks.length===4")
            assert page.evaluate("__seeks")==[3000,7000,1000,10000] and page.evaluate("__directSeeks")==[]
            page.wait_for_function("!v.paused&&!v.seeking")
            # If Netflix changes the player API, fail closed rather than fall
            # back to direct HTMLMediaElement.currentTime (which can hang it).
            page.evaluate("v.pause();window.netflix=null")
            replay.click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Seek using')")
            assert page.evaluate("__seeks")==[3000,7000,1000,10000] and page.evaluate("__directSeeks")==[]
            page.get_by_role("button",name="Toggle transcript",exact=True).click()
            sidebar.wait_for()
            assert "Wir lernen" in sidebar.inner_text()
            # The complete native TextTrack is just as stale as a rendered
            # caption if the watch route changes before the player is replaced.
            page.evaluate("history.pushState({},'', '/watch/81234569');document.body.appendChild(document.createElement('span'))")
            page.wait_for_function("document.querySelectorAll('.sm-word').length===0")
            page.wait_for_timeout(300)
            assert not page.locator(".sm-word").count()
            sidebar.wait_for(state='hidden')
            assert sidebar.locator('.sm-tr-row').count()==0
            # Reuse the same video element and its old native TextTrack after
            # loadedmetadata. No old track can be mined under the new URL.
            page.evaluate("v.src='/fixture.mp4?reload=1';v.load()")
            page.wait_for_function("v.readyState>=2")
            page.evaluate("fixtureSeek(3.2)")
            page.wait_for_timeout(300)
            assert not page.locator(".sm-word").count()
            assert sidebar.locator('.sm-tr-row').count()==0
            page.evaluate("v.textTracks[0].mode='disabled';window.fresh=v.addTextTrack('subtitles','Deutsch','de');fresh.mode='showing';fresh.addCue(new VTTCue(1,8,'Neuer Titel.'));fresh.addCue(new VTTCue(3,5,'Zweite Stimme.'))")
            page.get_by_role("button",name="Mine Stimme",exact=True).wait_for()
            sidebar.wait_for()
            assert 'Neuer Titel.' in sidebar.inner_text() and 'Wir lernen' not in sidebar.inner_text()
            assert "Neuer Titel." in line.inner_text() and "Zweite Stimme." in line.inner_text()
            page.evaluate("fixtureSeek(6)")
            page.get_by_role("button",name="Mine Titel",exact=True).wait_for()
            assert "Zweite Stimme" not in line.inner_text()
            assert not errors,errors
            print("PASS Netflix Chromium: DOM fragment, exact capture, native preference, Space, stale seek and route/video reset, complete TextTrack sentence, safe session seek and unavailable API fallback")
        finally:
            context.close()
