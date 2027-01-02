"""Offline actual unpacked extension translation fixture (no provider or real media)."""
import json,shutil,subprocess,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
from fixture_settings import open_settings
ROOT=Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory(prefix='sm-translation-') as tmp:
    base=Path(tmp);ext=base/'extension'
    shutil.copytree(ROOT/'build'/'chrome-mining',ext)
    # Isolated fixture only: capture native envelope without launching user AHK.
    (ext/'background.js').write_text("""
    globalThis.received=[];
    globalThis.onlineFail="";
    chrome.runtime.onMessage.addListener((message,sender,reply)=>{
      received.push(message);
      if(message.payload.type==='translate'){
        const fail=onlineFail;
        setTimeout(()=>reply(fail?{status:fail}:{status:'ok',texts:message.payload.texts.map(t=>'Online '+message.payload.target+': '+t)}),350);
        return true;
      }
      reply(message.payload.type==='translation_capabilities'?{status:'ok',translationProtocol:2,maxTexts:32}:{status:'ok'})
    });
    """,encoding='utf-8')
    # The stub is installed in the isolated content world, not the page world.
    # It models explicit user setup, caching and asynchronous translation.
    (ext/'fixture-ai.js').write_text("""
    let prepared=false;
    const counters={create:0,translate:0,destroy:0};
    globalThis.Translator={
      availability: async ()=>prepared?'available':'downloadable',
      create: async options=>{
        prepared=true;counters.create++;
        document.documentElement.dataset.aiCreate=counters.create;
        return {translate:async text=>{
          counters.translate++;document.documentElement.dataset.aiCalls=counters.translate;
          await new Promise(r=>setTimeout(r,120));
          return 'AI '+options.targetLanguage+': '+text;
        },destroy:()=>{counters.destroy++;document.documentElement.dataset.aiDestroy=counters.destroy}};
      }
    };
    """,encoding='utf-8')
    manifest=json.loads((ext/'manifest.json').read_text(encoding='utf-8'))
    manifest['content_scripts'][-1]['js'].insert(0,'fixture-ai.js')
    (ext/'manifest.json').write_text(json.dumps(manifest),encoding='utf-8')
    video=base/'fixture.mp4'
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=0x203433:s=320x180:r=10','-t','24','-c:v','libx264','-pix_fmt','yuv420p',str(video)],check=True)
    data=video.read_bytes()
    original={'events':[{'tStartMs':1000,'dDurationMs':2000,'segs':[{'utf8':'Eine gute Frage.'}]},{'tStartMs':4000,'dDurationMs':2000,'segs':[{'utf8':'Eine neue Antwort.'}]}]}
    english={'events':[{'tStartMs':1000,'dDurationMs':2000,'segs':[{'utf8':'A good question.'}]},{'tStartMs':4000,'dDurationMs':2000,'segs':[{'utf8':'A new answer.'}]}]}
    french={'events':[{'tStartMs':1000,'dDurationMs':2000,'segs':[{'utf8':'Une bonne question.'}]},{'tStartMs':4000,'dDurationMs':2000,'segs':[{'utf8':'Une nouvelle réponse.'}]}]}
    italian={'events':[{'tStartMs':1000,'dDurationMs':2000,'segs':[{'utf8':'Una buona domanda.'}]},{'tStartMs':4000,'dDurationMs':2000,'segs':[{'utf8':'Una nuova risposta.'}]}]}
    html="""<!doctype html><meta charset=utf-8><style>body{background:#121212;color:white}video{width:600px;height:340px}#below{width:700px}</style>
    <div id=player><div id=movie_player><video muted src='/fixture.mp4'></video><button class=ytp-subtitles-button aria-pressed=true>CC</button></div></div><div id=below></div>"""
    counts={'site':0};site_targets=[]
    with sync_playwright() as pw:
        context=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)],viewport={'width':1000,'height':768})
        try:
            page=context.pages[0];errors=[]
            page.on('pageerror',lambda e: errors.append(str(e)))
            worker=context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker',timeout=15000)
            def route(r):
                url=r.request.url
                if '/watch?' in url:r.fulfill(status=200,content_type='text/html',body=html)
                elif '/fixture.mp4' in url:
                    rng=r.request.headers.get('range','')
                    if rng.startswith('bytes='):
                        a,b=rng[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1)
                        r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
                    else:r.fulfill(status=200,content_type='video/mp4',headers={'Accept-Ranges':'bytes'},body=data)
                elif '/api/timedtext?' in url:
                    if 'tlang=' in url:
                        counts['site']+=1
                        from urllib.parse import parse_qs,urlsplit
                        lang=parse_qs(urlsplit(url).query)['tlang'][0]
                        site_targets.append(lang)
                        found={'en':english,'fr':french,'it':italian}.get(lang)
                        if found:r.fulfill(status=200,content_type='application/json',body=json.dumps(found))
                        else:r.fulfill(status=404,body='')
                    elif 'lang=en' in url:r.fulfill(status=503,body='')
                    else:r.fulfill(status=200,content_type='application/json',body=json.dumps(original))
                elif '/watch/' in url:
                    r.fulfill(status=200,content_type='text/html',body=html.replace('id=movie_player','class=watch-video').replace("<button class=ytp-subtitles-button aria-pressed=true>CC</button>","<div class=player-timedtext style='width:400px'>Eine fremde Sprache.</div>"))
                else:r.fulfill(status=404,body='')
            page.route('**/*',route)
            page.goto('https://www.youtube.com/watch?v=fixture1')
            page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
            # A later original request fails while the earlier usable German
            # track is pending. With translation Off it must still be displayed.
            page.evaluate("Promise.all([fetch('/api/timedtext?v=fixture1&lang=de&fmt=json3'),fetch('/api/timedtext?v=fixture1&lang=en&fmt=json3')]).then(rs=>rs.map(r=>r.status))")
            page.wait_for_function("document.querySelector('video').readyState>=2")
            def seek(t):page.evaluate("(t)=>document.querySelector('video').currentTime=t",t)
            seek(1.5)
            page.get_by_role('button',name='Mine gute',exact=True).wait_for()
            row=page.locator('.sm-translation-line')
            badge=row.locator('.sm-translation-origin')
            mode=page.get_by_role('combobox',name='Translation',exact=True)
            assert not row.is_visible() and counts['site']==0
            def choose(box,value):
                index=box.locator('option').evaluate_all("(options,value)=>options.findIndex(o=>o.value===value)",value)
                assert index>=0
                box.click()
                page.keyboard.press('Home')
                for _ in range(index):page.keyboard.press('ArrowDown')
                page.keyboard.press('Enter')
                assert box.input_value()==value
            choose(mode,'auto')
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='A good question.'")
            assert counts['site']==1
            assert badge.inner_text()=='Site captions' and badge.is_visible()
            assert page.locator('.sm-line').inner_text()=='Eine gute Frage.'
            page.get_by_role('button',name='Mine gute',exact=True).click()
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
            assert worker.evaluate('received.at(-1).payload')=={'type':'mine','sentence':'Eine gute Frage.','expression':'gute','start':5,'end':9}
            seek(3.5)
            page.wait_for_function("document.querySelector('.sm-title').textContent.includes('Previous subtitle')")
            assert page.locator('.sm-translation-text').inner_text()=='A good question.'
            seek(4.5)
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='A new answer.'")
            assert counts['site']==1
            # Unsupported native target falls back only to local AI, and
            # does not download the local model until an explicit click.
            choose(page.get_by_role('combobox',name='Translate to'),'vi')
            page.get_by_role('button',name='Prepare local AI',exact=True).wait_for()
            assert counts['site']==2 and page.evaluate("document.documentElement.dataset.aiCreate===undefined")
            page.get_by_role('button',name='Prepare local AI',exact=True).click()
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='AI vi: Eine neue Antwort.'")
            assert badge.inner_text()=='Local AI' and badge.is_visible()
            assert page.evaluate('document.documentElement.dataset.aiCreate')=='1'
            seek(1.5)
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='AI vi: Eine gute Frage.'")
            seek(4.5)
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='AI vi: Eine neue Antwort.'")
            assert page.evaluate('document.documentElement.dataset.aiCalls')=='2'
            destroyed=int(page.evaluate("document.documentElement.dataset.aiDestroy||'0'"))
            choose(mode,'site')
            page.wait_for_function("(n)=>Number(document.documentElement.dataset.aiDestroy)===n+1",arg=destroyed)
            choose(mode,'local')
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='AI vi: Eine neue Antwort.'")
            assert page.evaluate('document.documentElement.dataset.aiCalls')=='2'
            assert badge.text_content()=='Local AI' and not badge.is_visible()
            # A new language starts a local operation. Switch to an available
            # site track before the old AI result arrives; it must never win.
            choose(mode,'local')
            choose(page.get_by_role('combobox',name='Translate to'),'fr')
            page.wait_for_function("document.documentElement.dataset.aiCalls==='3'")
            choose(page.get_by_role('combobox',name='Translate to'),'en')
            choose(mode,'auto')
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='A new answer.'")
            page.wait_for_timeout(250)
            assert page.locator('.sm-translation-text').inner_text()=='A new answer.'
            # Online provider uses one batch, keeps original clickable, and
            # never replaces the current language with a late old result.
            seek(1.5)
            choose(mode,'online')
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='Online en: Eine gute Frage.'")
            assert badge.text_content()=='Online AI' and not badge.is_visible()
            assert worker.evaluate("received.filter(m=>m.payload.type==='translate').length")==1
            assert worker.evaluate("received.filter(m=>m.payload.type==='translation_capabilities').map(m=>m.payload)")==[{'type':'translation_capabilities'}]
            assert worker.evaluate("received.at(-1).payload.texts")==['Eine gute Frage.','Eine neue Antwort.']
            toggle=page.locator('#subtitle-mine-bar').get_by_role('button',name='Settings',exact=True)
            toggle.click();assert not mode.is_visible() and row.is_visible()
            panel=page.locator('#subtitle-mine-bar');assert panel.evaluate("p=>p.querySelector('.sm-translation-line').getBoundingClientRect().bottom<=p.querySelector('.sm-footer-actions').getBoundingClientRect().top+1")
            panel.screenshot(path=str(ROOT/'build'/'compact-translation-closed.png'))
            page.wait_for_timeout(200);assert worker.evaluate("received.filter(m=>m.payload.type==='translate').length")==1
            open_settings(page);assert mode.input_value()=='online';panel.screenshot(path=str(ROOT/'build'/'compact-translation-open.png'))
            seek(4.5)
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='Online en: Eine neue Antwort.'")
            assert badge.text_content()=='Online AI' and not badge.is_visible()
            assert worker.evaluate("received.filter(m=>m.payload.type==='translate').length")==1
            choose(page.get_by_role('combobox',name='Translate to'),'fr')
            choose(page.get_by_role('combobox',name='Translate to'),'vi')
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='Online vi: Eine neue Antwort.'")
            worker.evaluate("onlineFail='provider_error'")
            choose(page.get_by_role('combobox',name='Translate to'),'es')
            page.get_by_role('button',name='Retry online AI',exact=True).wait_for()
            assert page.locator('.sm-translation-text').inner_text()=='The AI provider returned an HTTP error. Check the provider connection.'
            assert not badge.is_visible() and row.is_visible()
            failed=worker.evaluate("received.filter(m=>m.payload.type==='translate').length")
            seek(1.5);page.wait_for_timeout(600)
            assert worker.evaluate("received.filter(m=>m.payload.type==='translate').length")==failed
            worker.evaluate("onlineFail=''")
            page.get_by_role('button',name='Retry online AI',exact=True).click()
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='Online es: Eine gute Frage.'")
            assert not badge.is_visible()
            # Wrong-count/JSON failures pause requests, give actionable status,
            # and the next explicit Retry asks only for the current cue.
            worker.evaluate("onlineFail='translation_count_mismatch'")
            choose(page.get_by_role('combobox',name='Translate to'),'it')
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent.includes('wrong number of translations')")
            assert worker.evaluate("received.at(-1).payload.texts")==['Eine gute Frage.','Eine neue Antwort.']
            failed=worker.evaluate("received.filter(m=>m.payload.type==='translate').length")
            page.wait_for_timeout(600)
            assert worker.evaluate("received.filter(m=>m.payload.type==='translate').length")==failed
            worker.evaluate("onlineFail=''")
            page.get_by_role('button',name='Retry online AI',exact=True).click()
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='Online it: Eine gute Frage.'")
            assert worker.evaluate("received.at(-1).payload.texts")==['Eine gute Frage.']
            assert worker.evaluate("received.filter(m=>m.payload.type==='translate').length")==failed+1
            seek(4.5)
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='Online it: Eine neue Antwort.'")

            choose(mode,'off')
            assert not row.is_visible()
            page.wait_for_function("document.querySelector('.sm-translation-line').hidden")
            page.reload()
            page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
            page.wait_for_function("document.querySelector('.sm-translation-controls select').value==='off'")
            assert not page.locator('.sm-translation-line').is_visible()
            # A two-track cache in both isolated and MAIN worlds must allow
            # re-fetching an evicted success; ordinary replay must not refetch.
            page.evaluate("Promise.all([new Promise(resolve=>{const xhr=new XMLHttpRequest();xhr.open('GET','/api/timedtext?v=fixture1&lang=de&fmt=json3');xhr.onload=()=>resolve(xhr.status);xhr.send()}),fetch('/api/timedtext?v=fixture1&lang=en&fmt=json3')])")
            page.wait_for_function("document.querySelector('video').readyState>=2")
            seek(1.5)
            page.get_by_role('button',name='Mine gute',exact=True).wait_for()
            target=page.get_by_role('combobox',name='Translate to')
            choose(page.get_by_role('combobox',name='Translation',exact=True),'site')
            # The stored target is Italian from the previous test. Wait for
            # this initial asynchronous request before counting cache evictions.
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='Una buona domanda.'")
            before=len(site_targets)
            for lang,text in [('en','A good question.'),('fr','Une bonne question.'),('it','Una buona domanda.'),('en','A good question.')]:
                choose(target,lang)
                page.wait_for_function("(text)=>document.querySelector('.sm-translation-text').textContent===text",arg=text)
            assert [lang for lang in site_targets[before:] if lang in ('en','fr','it')]==['en','fr','it','en'],site_targets[before:]
            seek(4.5)
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='A new answer.'")
            assert [lang for lang in site_targets[before:] if lang in ('en','fr','it')]==['en','fr','it','en'],site_targets[before:]
            # DOM-only streams have no reliable source metadata. Prompt for
            # an explicit fallback language rather than guessing from UI locale.
            page.goto('https://www.netflix.com/watch/123456')
            open_settings(page)
            page.get_by_role('button',name='Mine fremde',exact=True).wait_for()
            choose(page.get_by_role('combobox',name='Translation',exact=True),'local')
            choose(page.get_by_role('combobox',name='Translate to'),'vi')
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent.includes('Choose the source')")
            choose(page.get_by_role('combobox',name='Source fallback',exact=True),'de')
            page.get_by_role('button',name='Prepare local AI',exact=True).click()
            page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='AI vi: Eine fremde Sprache.'")
            assert not errors,errors
            print('PASS translation actual unpacked Chromium: default off, native site track, exact original payload, held gap, one request, opt-in local setup, cached replay, evicted target refetch, concurrent original fallback, persisted setting and DOM source fallback')
        finally:context.close()
