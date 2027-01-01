"""Offline regression: real Chromium with the unpacked Disney+ content scripts.

Build with node chrome-mining/build.js, then run python chrome-mining/test/disney-stream.py.
Uses a silent synthetic video, fixture-only intercepted requests and a mock native
worker. Never connects to Disney+, accesses the user's account or captures media.
"""
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
from fixture_settings import open_settings

root = Path(__file__).resolve().parents[2]
origin = "https://www.disneyplus.com"
watch = origin + "/es-419/play/fixture-episode"
fixture = """<!doctype html><meta charset=utf-8>
<style>
  body { margin: 0; background: #121212; color: white; }
  disney-web-player { display: block; position: relative; }
  video { width: 640px; height: 360px; }
  #stale { display: none; }
  timed-text-override-region { display: block; position: absolute; top: 400px; left: 80px; width: 550px; }
  ad-badge-overlay { display: block; }
</style>
<disney-web-player id="old-player" style="display:none"><video id="stale" class="hive-video" muted src="/fixture.mp4"></video><timed-text-override-region>Alter Titel.</timed-text-override-region></disney-web-player>
<disney-web-player id="player">
  <video class="hive-video" id="film" muted src="/fixture.mp4"></video>
</disney-web-player>
<!-- The native caption renderer is a sibling, not inside the player's video branch. -->
<timed-text-override-region id="native"><div class="hive-subtitle-renderer-wrapper">Das ist mein Haus.</div></timed-text-override-region>
<ad-badge-overlay id="badge"></ad-badge-overlay>
<script>
  const v = document.querySelector('#film');
  const nativePlay = HTMLMediaElement.prototype.play;
  const nativePause = HTMLMediaElement.prototype.pause;
  window.calls=[]; window.rawCalls=[]; window.oldCalls=[];
  document.querySelector("#old-player").mediaPlayer={pause(){oldCalls.push("pause")},play(){oldCalls.push("play")}};
  for(const name of ['play','pause']) {
    const orig=HTMLMediaElement.prototype[name];
    v[name]=function(){ rawCalls.push(name); return orig.call(this); };
  }
  const p=document.querySelector('#player');
  p.mediaPlayer={
    timeline:{ info:{ playheadPositionMs:303000, programDurationMs:9000000 } },
    play(){ calls.push(['play']); return nativePlay.call(v); },
    pause(){ calls.push(['pause']); return nativePause.call(v); },
    seek(ms){ calls.push(['seek',ms]); throw Error('Replay must not seek using the raw media clock'); }
  };
  const badgeRoot=document.querySelector('#badge').attachShadow({mode:'open'});
  window.setAd=on=>{
    badgeRoot.replaceChildren();
    if(on){ const el=document.createElement('span'); el.textContent='Ad'; el.style='display:block;width:60px;height:20px'; badgeRoot.append(el); }
  };
  window.setCaption=text=>document.querySelector('.hive-subtitle-renderer-wrapper').textContent=text;
</script>
"""

with tempfile.TemporaryDirectory(prefix="subtitle-mine-disney-") as tmp:
    base = Path(tmp)
    ext = base / "extension"
    shutil.copytree(root / "build" / "chrome-mining", ext)
    (ext / "background.js").write_text("""
    globalThis.received=[];
    chrome.runtime.onMessage.addListener((message,sender,reply)=>{
      received.push({message,url:sender.url}); reply({status:'ok'});
    });
    """, encoding="utf-8")
    video = base / "fixture.mp4"
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                    "color=c=0x203433:s=320x180:r=10", "-t", "24", "-c:v", "libx264",
                    "-pix_fmt", "yuv420p", str(video)], check=True)
    data = video.read_bytes()
    with sync_playwright() as pw:
        context = pw.chromium.launch_persistent_context(
            str(base / "profile"), channel="chromium", headless=True,
            args=["--disable-extensions-except=" + str(ext), "--load-extension=" + str(ext)],
            viewport={"width": 1000, "height": 768})
        try:
            page = context.pages[0]
            worker = (context.service_workers[0] if context.service_workers else
                      context.wait_for_event("serviceworker", timeout=15000))
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            def route(r):
                url = r.request.url
                if url == watch or url.startswith(origin + "/es-419/play/"):
                    if r.request.resource_type == "document":
                        r.fulfill(status=200, content_type="text/html", body=fixture)
                    else:
                        r.fulfill(status=404, body="")
                elif url.split("?")[0] == origin + "/fixture.mp4":
                    rng = r.request.headers.get("range", "")
                    if rng.startswith("bytes="):
                        a, b = rng[6:].split("-")
                        a = int(a or 0)
                        b = min(int(b or len(data)-1), len(data)-1)
                        r.fulfill(status=206, content_type="video/mp4", headers={
                            "Accept-Ranges": "bytes", "Content-Range": f"bytes {a}-{b}/{len(data)}"},
                            body=data[a:b+1])
                    else:
                        r.fulfill(status=200, content_type="video/mp4",
                                  headers={"Accept-Ranges":"bytes"}, body=data)
                else:
                    r.fulfill(status=404, body="")
            context.route("**/*", route)
            page.goto(watch)
            page.wait_for_function("document.querySelector('#film').readyState>=2", timeout=15000)
            page.wait_for_selector("#subtitle-mine-bar");open_settings(page)
            line = page.locator(".sm-line")
            page.wait_for_function("document.querySelector('.sm-line').textContent==='Das ist mein Haus.'")
            assert "Live caption fragment" in page.locator(".sm-title").inner_text()
            page.wait_for_function("document.querySelector('#stale').readyState>=2")
            assert page.evaluate("document.querySelector('#player').classList.contains('sm-caption-player')")
            assert all(page.get_by_role("button", name=name).is_disabled() for name in
                       ("Previous subtitle", "Replay subtitle", "Next subtitle"))
            # A shortcut cannot bypass an intentionally disabled native seek
            # (the media element clock is not the movie clock on Disney+).
            page.locator('#subtitle-mine-bar').focus()
            page.keyboard.press('Control+Space')
            assert page.evaluate("window.calls")==[] and page.evaluate("window.rawCalls")==[]
            # The native renderer still exists and updates while visual suppression
            # is applied. The preference must never toggle actual player captions.
            native = page.locator("#native")
            pref = page.get_by_role("checkbox", name="Show native captions")
            page.wait_for_function("getComputedStyle(document.querySelector('#native')).opacity==='0'")
            assert not pref.is_checked()
            pref.check()
            page.wait_for_function("getComputedStyle(document.querySelector('#native')).opacity==='1'")
            assert native.inner_text() == line.inner_text()
            assert not page.evaluate("window.calls")
            # Real trusted pointer and keyboard events must pass exact source and
            # address, without selecting the empty stale video or calling raw controls.
            page.get_by_role("button", name="Mine Haus", exact=True).click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate("received.at(-1).message") == {
                "watchUrl": watch,
                "payload":{"type":"mine","sentence":"Das ist mein Haus.","expression":"Haus","start":13,"end":17}}
            assert all(row == ["pause"] for row in page.evaluate("window.calls"))
            assert page.evaluate("window.calls.length")>=1
            assert page.evaluate("window.rawCalls") == [] and page.evaluate("window.oldCalls") == []
            assert page.evaluate("document.querySelector('#film').paused")
            page.keyboard.press("Space")
            page.wait_for_function("!document.querySelector('#film').paused")
            page.keyboard.press("Space")
            page.wait_for_function("document.querySelector('#film').paused")
            assert page.evaluate("window.calls.slice(-2)") == [["play"],["pause"]]
            assert page.evaluate("window.rawCalls") == [] and page.evaluate("window.oldCalls") == []
            # A caption update outside the player branch must be observed even
            # while video is paused, not require a timeupdate tick.
            page.evaluate("setCaption('Ein anderer Satz.')")
            page.wait_for_function("document.querySelector('.sm-line').textContent==='Ein anderer Satz.'")
            # A renderer's textNode.data and visibility change while paused
            # must be observed without relying on child-list updates.
            page.evaluate("document.querySelector('.hive-subtitle-renderer-wrapper').firstChild.data='Neuer Text.'")
            page.wait_for_function("document.querySelector('.sm-line').textContent==='Neuer Text.'")
            page.evaluate("document.querySelector('#native').style.visibility='hidden'")
            page.wait_for_function("document.querySelector('.sm-line').getAttribute('aria-label')==='Previous clickable subtitle'")
            page.evaluate("document.querySelector('#native').style.visibility=''")
            page.wait_for_function("document.querySelector('.sm-line').getAttribute('aria-label')==='Clickable subtitle'")
            # Native caption preference off suppresses only display, not extraction.
            pref.uncheck()
            page.wait_for_function("getComputedStyle(document.querySelector('#native')).opacity==='0'")
            page.evaluate("setCaption('Jetzt geht es weiter.')")
            page.wait_for_function("document.querySelector('.sm-line').textContent==='Jetzt geht es weiter.'")
            # The transcript offers observed history only; never seek Disney's
            # mismatched programme clock. Mining the prior caption pauses the selected player.
            page.get_by_role('button',name='Toggle transcript',exact=True).click()
            sidebar=page.locator('#subtitle-mine-transcript')
            sidebar.wait_for()
            assert 'Observed captions only' in sidebar.inner_text()
            assert sidebar.locator('.sm-tr-row').count()>=3
            assert sidebar.locator('.sm-tr-time:not([disabled])').count()==0
            sidebar.get_by_role('button',name='Mine Haus from transcript',exact=True).click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate('received.at(-1).message.payload.expression')=='Haus'
            assert page.evaluate('window.rawCalls')==[] and page.evaluate('window.oldCalls')==[]
            # An ad flag lives inside the badge's shadow root; no DOM mutation of
            # the main player. Old selection and keyboard routing must be cleared.
            n = worker.evaluate("received.length")
            k = page.evaluate("window.calls.length")
            page.evaluate("setAd(true)")
            page.wait_for_function("document.querySelector('.sm-line').textContent==='Captions resume after the ad.'")
            assert page.locator(".sm-word").count() == 0
            sidebar.wait_for(state='hidden')
            assert sidebar.locator('.sm-tr-row').count()==0
            assert page.get_by_role("button", name="Replay subtitle").is_disabled()
            page.wait_for_function("getComputedStyle(document.querySelector('#native')).opacity==='1'")
            page.keyboard.press("Space")
            assert page.evaluate("window.calls.length") == k
            assert worker.evaluate("received.length") == n
            # Ad ends but its old caption text may still be mounted.
            page.evaluate("setAd(false)")
            page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Enable captions')")
            assert page.locator(".sm-word").count() == 0
            assert worker.evaluate("received.length") == n
            page.evaluate("setCaption('Wieder da.')")
            page.wait_for_function("document.querySelector('.sm-line').textContent==='Wieder da.'")
            sidebar.wait_for();assert sidebar.locator('.sm-tr-row').count()==1
            sidebar.get_by_role('button',name='Close transcript').click()
            # Change to the browse route with the player and stale native caption
            # still attached, then open a fresh episode in the same document.
            page.evaluate("history.pushState({},'', '/es-419/browse/entity-old');document.body.append(document.createElement('aside'))")
            page.wait_for_function("document.querySelector('#subtitle-mine-bar').hidden")
            assert page.locator(".sm-word").count() == 0
            assert not page.locator("html").evaluate("(el)=>el.classList.contains('subtitle-mine-active')")
            page.evaluate("history.pushState({},'', '/en-gb/video/fixture-other');document.querySelector('#film').src='/fixture.mp4?episode=other';setCaption('Eine neue Folge.')")
            page.wait_for_function("!document.querySelector('#subtitle-mine-bar').hidden && document.querySelector('.sm-line').textContent==='Eine neue Folge.'")
            page.get_by_role("button", name="Mine Folge", exact=True).click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate("received.at(-1).message") == {
                "watchUrl": origin+"/en-gb/video/fixture-other",
                "payload":{"type":"mine","sentence":"Eine neue Folge.","expression":"Folge","start":10,"end":15}}
            # Another episode can replace only the URL before the caption DOM.
            # Never remine the old visible fragment under the new episode.
            page.evaluate("history.pushState({},'', '/en-gb/video/fixture-stale')")
            page.wait_for_function("document.querySelector('.sm-line').textContent.includes('new video')")
            assert page.locator(".sm-word").count() == 0
            page.evaluate("document.querySelector('#film').src='/fixture.mp4?episode=stale';setCaption('Die nächste Folge.')")
            page.wait_for_function("document.querySelector('.sm-line').textContent==='Die nächste Folge.'")
            page.get_by_role("button", name="Mine nächste",exact=True).click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate("received.at(-1).message") == {
                "watchUrl": origin+"/en-gb/video/fixture-stale",
                "payload":{"type":"mine","sentence":"Die nächste Folge.","expression":"nächste","start":4,"end":11}}
            # Timed Disney TextTrack (not DOM-only fragments): native control,
            # no raw seek and a delayed pause acknowledgement.
            page.evaluate("""()=>{const v=document.querySelector('#film');const t=v.addTextTrack('subtitles','German','de');t.mode='showing';
              t.addCue(new VTTCue(.5,1.5,'Wir lernen'));t.addCue(new VTTCue(1.5,2.5,'Deutsch.'));
              document.querySelector('#player').mediaPlayer.pause=()=>{calls.push(['pause']);setTimeout(()=>HTMLMediaElement.prototype.pause.call(v),60)};
              v.currentTime=.9;}""")
            page.wait_for_function("document.querySelector('.sm-line').textContent==='Wir lernen'")
            page.get_by_role('combobox',name='Listening mode').press('End')
            page.wait_for_function("document.activeElement.id==='subtitle-mine-bar'")
            start=page.evaluate('calls.length')
            page.keyboard.press('Space')
            page.wait_for_function("document.querySelector('#film').paused&&document.querySelector('.sm-listening-state').textContent.startsWith('Paused after sentence')")
            assert 2.5<=page.evaluate("document.querySelector('#film').currentTime")<2.9
            assert page.locator('.sm-line').inner_text()=='Deutsch.'
            assert page.evaluate('calls.slice('+str(start)+')')==[['play'],['pause']]
            assert page.evaluate('rawCalls')==[] and page.evaluate('oldCalls')==[]
            assert not errors, errors
            print("PASS unpacked Chromium Disney+: localized watch route, stale blank video, live fragment, exact native handoff, MAIN player controls, replay disabled, optional CC, paused rendered updates, shadow-root ad and SPA navigation")
        finally:
            context.close()
