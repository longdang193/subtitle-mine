"""Instrument actual built Chromium extension with synthetic media and captions.
Usage: python chrome-mining/test/runtime-efficiency.py [--baseline PATH_TO_BUILT_EXTENSION]
Baseline mode reports existing counts without requiring optimized thresholds.
No external site traffic, native bridge, or AI provider.
"""
import argparse
import json
import statistics
import shutil
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[2]
parser=argparse.ArgumentParser()
parser.add_argument('--baseline',type=Path)
args=parser.parse_args()
source=args.baseline or root/'build'/'chrome-mining'
youtube="""<!doctype html><meta charset=utf-8><style>body{background:#121212;color:white}
video{width:600px;height:340px}#below{width:700px}</style>
<div id=player><div id=movie_player><video muted src='/fixture.mp4'></video>
<button class=ytp-subtitles-button aria-pressed=true>CC</button></div></div><div id=below></div>"""
netflix="""<!doctype html><meta charset=utf-8><style>body{margin:0;background:#111;color:white}
.watch-video{position:relative;width:100vw;height:100vh}video{width:100%;height:100%}
.player-timedtext{position:absolute;bottom:15%;width:100%;text-align:center}</style>
<div class=watch-video><video muted src='/fixture.mp4'></video><div class=player-timedtext></div></div>"""
original={'events':[{'tStartMs':1000,'dDurationMs':4000,'segs':[{'utf8':'Wir lernen heute Deutsch.'}]}]}
translated={'events':[{'tStartMs':1000,'dDurationMs':4000,'segs':[{'utf8':'We study German today.'}]}]}
long_text=['Ich sehe','mit vielen Leuten','in neuen Situationen','einen grossen Unterschied','und lerne dabei.']+[f'Deutscher Satz {i}.' for i in range(5,1802)]
long_trans=['I see','with many people','in new situations','a big difference','and learn from it.']+[f'English match {i}.' for i in range(5,1802)]
def long_track(texts):
    return {'events':[{'tStartMs':1000+i*500,'dDurationMs':500,'segs':[{'utf8':t}]} for i,t in enumerate(texts)]}

with tempfile.TemporaryDirectory(prefix='sm-runtime-') as tmp:
    base=Path(tmp);ext=base/'extension';shutil.copytree(source,ext)
    (ext/'background.js').write_text("""
    chrome.runtime.onMessage.addListener((message,sender,reply)=>reply({status:'ok'}));
    """,encoding='utf-8')
    (ext/'fixture-counters.js').write_text("""
    (() => {
      const fresh=()=>({video:0,ad:0,watchId:0,aligned:0,elements:0,timers:0,cleared:0,segmenters:0,normalizations:0});let counts=fresh();
      const replace=String.prototype.replace;String.prototype.replace=function(pattern,...args){if(pattern?.source===String.raw`\\s+`&&pattern.flags==='gu')counts.normalizations++;return replace.call(this,pattern,...args)};
      const timer=globalThis.setTimeout,clear=globalThis.clearTimeout,Segmenter=Intl.Segmenter;
      globalThis.setTimeout=(...args)=>{counts.timers++;return timer(...args)};
      globalThis.clearTimeout=(...args)=>{counts.cleared++;return clear(...args)};
      Intl.Segmenter=new Proxy(Segmenter,{construct(target,args){counts.segmenters++;return Reflect.construct(target,args)}});
      for(const [object,name] of [[SubtitleMineStreams,'video'],[SubtitleMineStreams,'ad'],[SubtitleMineSites,'watchId'],[SubtitleMineTranslation,'aligned']]){
        const original=object[name];object[name]=function(...args){counts[name]++;return original.apply(this,args)};
      }
      const create=document.createElement.bind(document);
      document.createElement=function(...args){counts.elements++;return create(...args)};
      document.addEventListener('sm-bench-reset',()=>{counts=fresh()});
      document.addEventListener('sm-bench-read',()=>{document.documentElement.dataset.bench=JSON.stringify(counts)});
    })();
    """,encoding='utf-8')
    manifest=json.loads((ext/'manifest.json').read_text(encoding='utf-8'))
    manifest['content_scripts'][-1]['js'].insert(-1,'fixture-counters.js')
    (ext/'manifest.json').write_text(json.dumps(manifest),encoding='utf-8')
    video=base/'fixture.mp4'
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=0x203433:s=320x180:r=10','-t','24','-c:v','libx264','-pix_fmt','yuv420p',str(video)],check=True)
    data=video.read_bytes()
    with sync_playwright() as pw:
        ctx=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)],viewport={'width':1280,'height':800})
        try:
            page=ctx.pages[0];errors=[]
            page.on('pageerror',lambda e: errors.append(str(e)))
            worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker',timeout=15000)
            worker.evaluate("chrome.storage.local.set({subtitleMineTranslation:{mode:'site',target:'en',source:''}})")
            def route(r):
                url=r.request.url
                if '/watch?' in url:r.fulfill(status=200,content_type='text/html',body=youtube)
                elif 'netflix.com/watch/' in url:r.fulfill(status=200,content_type='text/html',body=netflix)
                elif '/fixture.mp4' in url:
                    rng=r.request.headers.get('range','')
                    if rng.startswith('bytes='):
                        a,b=rng[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1)
                        r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
                    else:r.fulfill(status=200,content_type='video/mp4',body=data)
                elif '/api/timedtext?' in url:
                    body=long_track(long_trans if 'tlang=' in url else long_text) if 'v=benchlong' in url else translated if 'tlang=' in url else original
                    r.fulfill(status=200,content_type='application/json',body=json.dumps(body))
                else:r.fulfill(status=404,body='')
            ctx.route('**/*',route)
            page.goto('https://www.youtube.com/watch?v=fixture1')
            page.wait_for_selector('#subtitle-mine-bar')
            page.evaluate("fetch('/api/timedtext?v=fixture1&lang=de&fmt=json3')")
            page.wait_for_function("document.querySelector('video').readyState>=2")
            page.evaluate("document.querySelector('video').currentTime=1.5")
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='We study German today.'")
            page.wait_for_function("!document.querySelector('video').seeking")
            reset="document.dispatchEvent(new Event('sm-bench-reset'))"
            read="()=>{document.dispatchEvent(new Event('sm-bench-read'));return JSON.parse(document.documentElement.dataset.bench)}"
            page.evaluate(reset)
            page.evaluate("""async()=>{await new Promise(resolve=>{
              const listener=e=>{if(e.data==='sm-bench-end'){window.removeEventListener('message',listener);resolve()}};
              window.addEventListener('message',listener);
              for(let i=0;i<200;i++)window.postMessage({irrelevant:i},location.origin);
              window.postMessage('sm-bench-end',location.origin);
            })}""")
            unrelated=page.evaluate(read)
            page.evaluate(reset)
            page.evaluate("""()=>{window.mutations=0;const line=document.querySelector('.sm-translation-line');
              window.observer=new MutationObserver(records=>mutations+=records.length);
              observer.observe(line,{subtree:true,childList:true,attributes:true,characterData:true});
              const v=document.querySelector('video');for(let i=0;i<100;i++)v.dispatchEvent(new Event('timeupdate'));
            }""")
            refresh=page.evaluate(read);refresh['translationMutations']=page.evaluate("observer.disconnect();mutations")
            assert page.locator('.sm-translation-text').inner_text()=='We study German today.'
            timings=page.evaluate('''()=>{const v=document.querySelector('video'),samples=[];for(let n=0;n<7;n++){
                const start=performance.now();for(let i=0;i<100;i++)v.dispatchEvent(new Event('timeupdate'));samples.push(performance.now()-start)
              }return samples}''')
            refresh['median100RefreshMs']=round(statistics.median(timings),3)
            # Repeated player clock events near an identical boundary should
            # not allocate and cancel an identical timer each time.
            page.evaluate("document.querySelector('video').currentTime=4.4")
            page.wait_for_function("!document.querySelector('video').seeking")
            page.evaluate("document.querySelector('video').play()")
            page.evaluate(reset)
            page.evaluate("""()=>{const v=document.querySelector('video');for(let i=0;i<100;i++)v.dispatchEvent(new Event('timeupdate'));}""")
            boundary=page.evaluate(read)
            page.evaluate("document.querySelector('video').pause()")
            # A long sentence rolls through a three-row window; retained
            # words and earlier translation rows should remain the same nodes.
            worker.evaluate("chrome.storage.local.set({subtitleMineListening:'sentence'})")
            page.goto('https://www.youtube.com/watch?v=benchlong')
            page.wait_for_selector('#subtitle-mine-bar')
            page.evaluate("fetch('/api/timedtext?v=benchlong&lang=de&fmt=json3')")
            page.wait_for_function("document.querySelector('video').readyState>=3&&document.querySelector('.sm-line').textContent.includes('Captions ready')")
            page.evaluate("document.querySelector('video').currentTime=1.05")
            page.wait_for_function("!document.querySelector('video').seeking&&document.querySelector('.sm-translation-text').textContent==='I see'")
            page.evaluate("window.firstWord=document.querySelector('.sm-line .sm-word');document.querySelector('video').playbackRate=1")
            page.evaluate(reset)
            page.evaluate("document.querySelector('video').play()")
            page.wait_for_function("document.querySelector('.sm-line').textContent==='mit vielen Leuten'")
            carried=page.evaluate("firstWord===document.querySelector('.sm-sentence-line .sm-word')")
            page.wait_for_function("document.querySelector('video').paused&&document.querySelector('.sm-listening-state').textContent.startsWith('Paused after')")
            panel_counts=page.evaluate(read);panel_counts['firstWordCarried']=carried
            assert page.locator('.sm-sentence-line,.sm-line').all_text_contents()==long_text[2:5]
            assert page.locator('.sm-sentence-translation-text,.sm-translation-text').all_text_contents()==long_trans[2:5]
            # Search only cached site translations of a full 1802-row track.
            page.get_by_role('button',name='Toggle transcript',exact=True).click()
            query=page.get_by_role('searchbox',name='Search transcript')
            query.fill('English match')
            page.wait_for_function("document.querySelector('.sm-tr-paging').textContent.includes('/ 1797')")
            page.evaluate(reset)
            for i in range(1500,1505):
                query.fill(f'English match {i}.')
                assert page.locator('.sm-tr-translation').inner_text()==f'English match {i}.'
            search_counts=page.evaluate(read)
            worker.evaluate("chrome.storage.local.set({subtitleMineListening:'off'})")
            worker.evaluate("chrome.storage.local.set({subtitleMineTranslation:{mode:'off',target:'en',source:''}})")
            page.goto('https://www.netflix.com/watch/81234567')
            page.wait_for_selector('#subtitle-mine-bar')
            page.wait_for_function("document.querySelector('video').readyState>=2")
            def caption(text):
                page.evaluate("(text)=>document.querySelector('.player-timedtext').textContent=text",text)
                page.wait_for_function("(text)=>document.querySelector('.sm-line').textContent===text",arg=text)
            caption('Erster Satz.')
            page.get_by_role('button',name='Toggle transcript',exact=True).click()
            sidebar=page.locator('#subtitle-mine-transcript')
            sidebar.wait_for()
            page.evaluate("window.firstRow=document.querySelector('.sm-tr-row');window.firstWord=firstRow.querySelector('.sm-tr-word');firstWord.focus()")
            page.evaluate(reset)
            for i in range(1,46):caption(f'Neuer Satz Nummer {i}.')
            page.wait_for_function("document.querySelectorAll('.sm-tr-row').length===46")
            growing=page.evaluate(read)
            growing['firstRowRetained']=page.evaluate("firstRow===document.querySelector('.sm-tr-row')")
            growing['focusRetained']=page.evaluate('document.activeElement===firstWord')
            assert 'Neuer Satz Nummer 45.' in sidebar.inner_text()
            assert not errors,errors
            print(json.dumps({'unrelatedMessages':unrelated,'stableRefresh':refresh,'liveHistory':growing,'boundaryRefresh':boundary,'sentenceTransitions':panel_counts,'translationSearch':search_counts},indent=2))
            if not args.baseline:
                assert unrelated['video']==0 and unrelated['ad']==0 and unrelated['watchId']==0,unrelated
                assert refresh['video']<=105 and refresh['ad']<=105 and refresh['watchId']==0 and refresh['aligned']==0,refresh
                assert refresh['translationMutations']==0,refresh
                assert boundary['timers']<=5 and boundary['cleared']<=5,boundary
                assert growing['segmenters']<=3,growing
                assert panel_counts['firstWordCarried'] and panel_counts['elements']<50,panel_counts
                assert search_counts['normalizations']<50,search_counts
                assert growing['firstRowRetained'] and growing['focusRetained'] and growing['elements']<1000,growing
                # Exercise the bounded history past its limit: do not retain
                # or permit mining the original row after it ages out.
                for i in range(46,206):caption(f'Neuer Satz Nummer {i}.')
                page.wait_for_function("document.querySelector('.sm-tr-paging').textContent.includes('/ 200')")
                assert sidebar.locator('.sm-tr-row').count()<=60
                query=sidebar.get_by_role('searchbox',name='Search transcript')
                query.fill('Erster Satz')
                assert 'No matching subtitles.' in sidebar.inner_text()
                query.fill('Nummer 205')
                assert 'Nummer 205' in sidebar.inner_text()
                query.fill('')
                # A target TextTrack can disappear while no source cue is
                # active. Stale translations must disappear from the sidebar.
                page.evaluate('''()=>{const v=document.querySelector('video');
                  const de=v.addTextTrack('subtitles','German','de');de.mode='showing';de.addCue(new VTTCue(1,4,'Guten Morgen.'));
                  window.en=v.addTextTrack('subtitles','English','en');en.mode='hidden';en.addCue(new VTTCue(1,4,'Good morning.'));
                  v.currentTime=1.5;
                }''')
                worker.evaluate("chrome.storage.local.set({subtitleMineTranslation:{mode:'site',target:'en',source:''}})")
                page.wait_for_function("document.querySelector('.sm-tr-translation')?.textContent==='Good morning.'")
                page.evaluate("document.querySelector('video').currentTime=.1")
                page.wait_for_function("document.querySelector('.sm-translation-line').hidden")
                page.evaluate("en.removeCue(en.cues[0]);document.querySelector('video').dispatchEvent(new Event('timeupdate'))")
                page.wait_for_function("!document.querySelector('.sm-tr-translation')")
                assert not errors,errors
                print('PASS runtime budgets, stable focus, 200-fragment cap, source/translation invalidation and unchanged caption text')
        finally:ctx.close()
