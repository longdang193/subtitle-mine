"""Actual unpacked Chromium sentence-panel fixture, offline media and provider."""
import argparse,json,shutil,subprocess,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
parser=argparse.ArgumentParser()
parser.add_argument('--baseline',action='store_true')
parser.add_argument('--screenshot',type=Path)
args=parser.parse_args()
texts=[
    'Passen wir aufeinander auf.',
    'Achtet auf Anzeichen von Unterk\u00fchlung,',
    'wie undeutliches Sprechen und irrationales Verhalten.',
    'Ich sehe',
    'in vielen Situationen',
    'mit vielen Menschen',
    'einen gro\u00dfen Unterschied',
    'und lerne dabei.',
    'Weiter.'
]
translations=[
    "Let's look out for each other.",
    "Watch for signs of hypothermia,",
    "like slurred speech and irrational behavior.",
    "I see", "in many situations", "with many people", "a big difference", "and learn from it.", "Onward."
]
def track(texts):
    return {'events':[{'tStartMs':500+i*700,'dDurationMs':700,'segs':[{'utf8':t}]} for i,t in enumerate(texts)]}
html="""<!doctype html><meta charset=utf-8><style>body{background:#121212;color:white}video{width:600px;height:340px}#below{width:900px;max-width:100%}</style>
<div id=player><div id=movie_player><video muted src='/fixture.mp4'></video><button class=ytp-subtitles-button aria-pressed=true>CC</button></div></div><div id=below></div>"""
with tempfile.TemporaryDirectory(prefix='sm-sentence-panel-') as tmp:
    base=Path(tmp);ext=base/'extension';shutil.copytree(ROOT/'build'/'chrome-mining',ext)
    (ext/'background.js').write_text("""
    globalThis.received=[];globalThis.pending=0;globalThis.maxPending=0;
    chrome.runtime.onMessage.addListener((message,sender,reply)=>{
      received.push(message);
      if(message.payload.type==='translate'){
        pending++;maxPending=Math.max(maxPending,pending);
        setTimeout(()=>{pending--;reply({status:'ok',texts:message.payload.texts.map(t=>'Online '+message.payload.target+': '+t)})},180);
        return true;
      }
      reply({status:'ok'})
    });
    """,encoding='utf-8')
    (ext/'fixture-ai.js').write_text("""
    let running=0;globalThis.Translator={availability:async ()=>'available',
      create:async options=>({translate:async text=>{
        running++;document.documentElement.dataset.localPending=Math.max(running,+(document.documentElement.dataset.localPending||0));
        await new Promise(r=>setTimeout(r,140));running--;
        return 'Local '+options.targetLanguage+': '+text;
      },destroy(){}})};
    """,encoding='utf-8')
    manifest=json.loads((ext/'manifest.json').read_text(encoding='utf-8'))
    manifest['content_scripts'][-1]['js'].insert(0,'fixture-ai.js')
    (ext/'manifest.json').write_text(json.dumps(manifest),encoding='utf-8')
    video=base/'fixture.mp4'
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=0x203433:s=320x180:r=30','-t','10','-c:v','libx264','-pix_fmt','yuv420p',str(video)],check=True)
    data=video.read_bytes();site_calls=[]
    with sync_playwright() as pw:
        ctx=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)],viewport={'width':1100,'height':1000})
        try:
            page=ctx.pages[0];errors=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker',timeout=15000)
            worker.evaluate("chrome.storage.local.set({subtitleMineListening:'sentence',subtitleMineTranslation:{mode:'site',target:'en',source:''}})")
            def route(r):
                url=r.request.url
                if '/watch?' in url:r.fulfill(status=200,content_type='text/html',body=html)
                elif 'netflix.com/watch/' in url:
                    r.fulfill(status=200,content_type='text/html',body=html.replace('id=movie_player','class=watch-video').replace("<button class=ytp-subtitles-button aria-pressed=true>CC</button>","<div class=player-timedtext style='width:400px'></div>"))
                elif '/fixture.mp4' in url:
                    rng=r.request.headers.get('range','')
                    if rng.startswith('bytes='):
                        a,b=rng[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1)
                        r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
                    else:r.fulfill(status=200,content_type='video/mp4',headers={'Accept-Ranges':'bytes'},body=data)
                elif '/api/timedtext?' in url:
                    if 'tlang=' in url:site_calls.append(url)
                    if 'tlang=' in url and 'tlang=en' not in url:r.fulfill(status=404,body='');return
                    r.fulfill(status=200,content_type='application/json',body=json.dumps(track(translations if 'tlang=en' in url else texts)))
                else:r.fulfill(status=404,body='')
            ctx.route('**/*',route)
            page.goto('https://www.youtube.com/watch?v=fixture1')
            page.wait_for_selector('#subtitle-mine-bar')
            page.evaluate("fetch('/api/timedtext?v=fixture1&lang=de&fmt=json3')")
            page.wait_for_function("document.querySelector('video').readyState>=3")
            page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')")
            def seek(t):
                page.evaluate("t=>{const v=document.querySelector('video');v.pause();v.currentTime=t}",t)
                page.wait_for_function("t=>{const v=document.querySelector('video');return !v.seeking&&Math.abs(v.currentTime-t)<.04&&v.readyState>=3}",arg=t)
            def play():
                page.evaluate("document.querySelector('video').play()")
            def active(i):
                page.wait_for_function("t=>document.querySelector('.sm-line').textContent===t",arg=texts[i])
            def paused(i):
                page.wait_for_function("t=>document.querySelector('video').paused&&document.querySelector('.sm-listening-state').textContent.startsWith('Paused after')&&document.querySelector('.sm-line').textContent===t",arg=texts[i],timeout=8000)
            def lines():
                return page.locator('#subtitle-mine-bar .sm-sentence-line,#subtitle-mine-bar .sm-line').all_text_contents()
            def expected(indexes):
                assert lines()==[texts[i] for i in indexes],(lines(),indexes)
            def mode(name):
                worker.evaluate("v=>chrome.storage.local.set({subtitleMineListening:v})",name)
                page.wait_for_function("v=>document.querySelector('[aria-label=\"Listening mode\"]').value===v",arg=name)
            def translate(name,target='en'):
                worker.evaluate("v=>chrome.storage.local.set({subtitleMineTranslation:{mode:v[0],target:v[1],source:''}})",[name,target])
                page.wait_for_function("v=>document.querySelector('[aria-label=\"Translation\"]').value===v",arg=name)
            def translated(indexes,expected_texts):
                page.wait_for_function("""v=>Array.from(document.querySelectorAll('.sm-sentence-translation-text,.sm-translation-text'),x=>x.textContent).join('|')===v.join('|')""",arg=[expected_texts[i] for i in indexes])
            def source_badges(label,visible,count):
                badges=page.locator('#subtitle-mine-bar .sm-translation-origin');assert badges.count()==count
                assert badges.all_text_contents()==[label]*count
                assert page.locator('#subtitle-mine-bar .sm-translation-origin:visible').count()==(count if visible else 0)
            seek(.7);play();paused(0)
            expected([0])
            page.locator('#subtitle-mine-bar').focus();page.keyboard.press('Space');active(1);expected([1]);paused(2)
            if args.baseline:
                assert lines()==[texts[2]],lines()
                print('Baseline repro: held sentence displays final chunk only:',lines())
            else:
                expected([1,2]);translated([1,2],translations);source_badges('Site captions',False,2)
                if args.screenshot:page.locator('#subtitle-mine-bar').screenshot(path=str(args.screenshot))
                assert len(site_calls)==1,site_calls
                # Steady held playback must not reconstruct rows or request
                # translations on repeated refresh events.
                page.evaluate("""()=>{
                  window.panelMutations=0;
                  window.panelObserver=new MutationObserver(records=>panelMutations+=records.length);
                  const bars=document.querySelectorAll('.sm-sentence-history,.sm-line,.sm-translation-line');
                  bars.forEach(el=>panelObserver.observe(el,{subtree:true,childList:true,attributes:true,characterData:true}));
                  const v=document.querySelector('video');for(let i=0;i<100;i++)v.dispatchEvent(new Event('timeupdate'));
                }""")
                assert page.evaluate("panelObserver.disconnect();panelMutations")==0
                assert len(site_calls)==1,site_calls
                # Click a prior chunk while held. Exact expression source and offset.
                page.get_by_role('button',name='Mine Anzeichen',exact=True).click()
                page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
                payload=worker.evaluate('received.at(-1).payload')
                sentence=texts[1]+' '+texts[2]
                assert payload=={'type':'mine','sentence':sentence,'expression':'Anzeichen','start':11,'end':20},payload
                # Drag across chunk boundary, preserving the original sentence.
                a=page.get_by_role('button',name='Mine Unterk\u00fchlung',exact=True).bounding_box()
                b=page.get_by_role('button',name='Mine undeutliches',exact=True).bounding_box()
                page.mouse.move(a['x']+a['width']/2,a['y']+a['height']/2);page.mouse.down()
                page.mouse.move(b['x']+b['width']/2,b['y']+b['height']/2,steps=6);page.mouse.up()
                page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
                payload=worker.evaluate('received.at(-1).payload')
                assert payload['sentence']==sentence and payload['expression']=='Unterk\u00fchlung, wie undeutliches',payload
                page.keyboard.press('Space');active(3);expected([3]);active(4);expected([3,4]);active(5);expected([3,4,5]);active(6);expected([4,5,6]);paused(7);expected([5,6,7])
                translated([5,6,7],translations)
                # Switch translation after the sentence completed; every visible chunk gets the new target.
                translate('online','fr');translated([5,6,7],['Online fr: '+t for t in texts]);source_badges('Online AI',False,3)
                assert worker.evaluate('maxPending')==1
                translate('local','en');translated([5,6,7],['Local en: '+t for t in texts]);source_badges('Local AI',False,3)
                assert page.evaluate('document.documentElement.dataset.localPending')=='1'
                # Auto uses native translations when present, then the same serial
                # local engine for all selected rows if the site has no target track.
                translate('auto','vi');translated([5,6,7],['Local vi: '+t for t in texts]);source_badges('Local AI',True,3)
                translate('auto','en');translated([5,6,7],translations);source_badges('Site captions',True,3)
                # Disable while an uncached online batch is in flight: no late content.
                translate('online','es')
                page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='Translating with online AI.'")
                translate('off')
                page.wait_for_timeout(300)
                assert page.locator('.sm-sentence-translation:visible,.sm-translation-line:visible').count()==0
                expected([5,6,7])
                # Explicit seek into the middle never reveals skipped chunks.
                seek(3.6);active(4);expected([4]);play();paused(7);expected([5,6,7])
                mode('chunk');expected([8] if lines()==[texts[8]] else [7])
                mode('off');assert len(lines())==1
                mode('sentence');assert len(lines())==1
                seek(.7);play();paused(0);page.locator('#subtitle-mine-bar').focus();page.keyboard.press('Space');paused(2);expected([1,2])
                # Sentence replay starts the full sentence and rebuilds the history.
                page.get_by_role('button',name='Replay subtitle').click();active(1);expected([1]);paused(2);expected([1,2])
                page.evaluate("history.pushState({},'', '/watch?v=fixture2');document.dispatchEvent(new Event('yt-navigate-finish'))")
                page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Waiting for YouTube captions')")
                assert page.locator('.sm-sentence-line').count()==0
                # Native timed tracks and overlapping speakers retain one source
                # occurrence per active interval; live fragments never accumulate.
                page.goto('https://www.netflix.com/watch/1234567')
                page.wait_for_selector('#subtitle-mine-bar')
                page.wait_for_function("document.querySelector('video').readyState>=3")
                page.evaluate("""()=>{
                  const v=document.querySelector('video');
                  const track=v.addTextTrack('subtitles','German','de');track.mode='showing';
                  track.addCue(new VTTCue(.5,1.5,'One part'));
                  track.addCue(new VTTCue(1,2.5,'Other words.'));
                  track.addCue(new VTTCue(2.5,3.5,'Next.'));
                  window.nativeTrack=track;
                }""")
                seek(1.2)
                page.wait_for_function("document.querySelector('.sm-line').textContent==='One part Other words.'")
                assert lines()==['One part Other words.']
                seek(1.9)
                page.wait_for_function("document.querySelector('.sm-line').textContent==='Other words.'")
                assert lines()==['Other words.']
                page.evaluate("nativeTrack.mode='disabled';document.querySelector('.player-timedtext').textContent='First live.'")
                page.wait_for_function("document.querySelector('.sm-line').textContent==='First live.'")
                page.evaluate("document.querySelector('.player-timedtext').textContent='Second live.'")
                page.wait_for_function("document.querySelector('.sm-line').textContent==='Second live.'")
                assert lines()==['Second live.']
                assert not errors,errors
                print('PASS sentence accumulation, bounded window, hold/Space, cross-chunk mining, translations, seek/mode/route reset')
        finally:ctx.close()
