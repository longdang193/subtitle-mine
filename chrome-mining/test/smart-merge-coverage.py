"""Offline real Chromium: explicit review windows on a long synthetic track."""
import json,shutil,subprocess,tempfile,sys
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright
from fixture_settings import open_settings
root=Path(__file__).resolve().parents[2]
html='''<!doctype html><meta charset=utf-8><style>body{background:#121212;color:white}video{width:600px;height:340px}#below{width:900px;max-width:100%}</style>
<div id=player><div id=movie_player><video muted src='/fixture.mp4'></video><button class=ytp-subtitles-button aria-pressed=true>CC</button></div></div><div id=below></div><script>
const p=document.querySelector('#movie_player'),v=p.querySelector('video');window.revision='A';
p.getAudioTrack=()=>({id:'de.1',languageCode:'de'});
p.getPlayerResponse=()=>{const id=new URL(location.href).searchParams.get('v');return {videoDetails:{videoId:id,title:'Fictional long track'},captions:{playerCaptionsTracklistRenderer:{captionTracks:[
{vssId:'.de',languageCode:'de',name:{simpleText:'German (Germany)'},baseUrl:location.origin+'/api/timedtext?v='+id+'&lang=de&fmt=json3&revision='+window.revision}]}}}};
p.seekTo=(seconds,exact)=>{v.currentTime=seconds};p.playVideo=()=>v.play();p.pauseVideo=()=>v.pause();</script>'''
rows=[(i*2000 if i else 500,1500 if i else 1000,'Mein Lieblingsmesser.' if i==630 else f'Fictional cue {i}.') for i in range(1206)]
track={'events':[{'tStartMs':s,'dDurationMs':d,'segs':[{'utf8':t}]} for s,d,t in rows]}
with tempfile.TemporaryDirectory(prefix='sm-coverage-') as tmp:
    base=Path(tmp);ext=base/'extension';shutil.copytree(root/'build'/'chrome-mining',ext)
    bg=ext/'background.js';actual=bg.read_text(encoding='utf-8-sig').replace('chrome.runtime.sendNativeMessage','fixtureNative').replace('chrome.runtime.onMessage.addListener((message,sender,reply)=>{','chrome.runtime.onMessage.addListener((message,sender,reply)=>{if(message.payload?.type===\"smart_merge_cache_get\")cacheReads.push(message.payload.key);')
    stub='''globalThis.nativeCalls=[];globalThis.cacheReads=[];globalThis.proposalId=-1;globalThis.fingerprint='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';globalThis.failAt=0;globalThis.contextFailure='';globalThis.holdAt=0;globalThis.resolveHeld=null;
    function fixtureNative(name,payload){if(payload.type==='smart_merge_context')return Promise.resolve(contextFailure?{status:contextFailure}:{status:'ok',fingerprint});if(payload.type==='smart_merge'){const f=fingerprint,fail=failAt===nativeCalls.length+1;nativeCalls.push({ids:payload.items.map(i=>i.id),fail});const answer=fail?{status:'provider_error'}:{status:'ok',fingerprint:f,items:payload.items.map(i=>i.id===proposalId?{id:i.id,decision:'corrected',text:i.primary.replace('Lieblingsmesser','Lieblingsmessar')}:{id:i.id,decision:'primary',text:i.primary})};if(holdAt===nativeCalls.length)return new Promise(resolve=>{resolveHeld=()=>resolve(answer)});return Promise.resolve(answer)}return Promise.resolve({status:'ok'})}
    '''
    bg.write_text(stub+actual,encoding='utf-8');media=base/'fixture.mp4'
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=0x203433:s=64x64:r=1','-t','2420','-c:v','libx264','-preset','ultrafast','-g','1','-pix_fmt','yuv420p',str(media)],check=True);data=media.read_bytes()
    with sync_playwright() as pw:
      ctx=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)],viewport={'width':1280,'height':900})
      try:
        page=ctx.pages[0];errors=[];page.on('pageerror',lambda e: errors.append(str(e)));worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker',timeout=15000)
        changed_source=set()
        def route(r):
          u=r.request.url
          if '/watch?' in u:r.fulfill(status=200,content_type='text/html',body=html)
          elif '/fixture.mp4' in u:
            rng=r.request.headers.get('range','')
            if rng.startswith('bytes='):
              a,b=rng[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1);r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
            else:r.fulfill(status=200,content_type='video/mp4',headers={'Accept-Ranges':'bytes'},body=data)
          elif '/api/timedtext?' in u:
            params=parse_qs(urlsplit(u).query);v=params.get('v',[''])[0];body=track
            if v in changed_source and 'unadvertised' not in params:
              body=json.loads(json.dumps(track));body['events'][100]['segs'][0]['utf8']='Changed source bytes.'
            r.fulfill(status=200,content_type='application/json',body=json.dumps(body))
          else:r.fulfill(status=404,body='')
        ctx.route('**/*',route)
        mode=page.get_by_role('combobox',name='CC mode');line=page.locator('.sm-line');status=page.locator('.sm-merge-note').first;coverage=page.locator('.sm-merge-coverage');more=page.get_by_role('button',name='Review more (AI)',exact=True)
        def seek(t):
          page.evaluate('t=>{const v=document.querySelector("video");v.pause();v.currentTime=t}',t);page.wait_for_function('t=>{const v=document.querySelector("video");return !v.seeking&&Math.abs(v.currentTime-t)<.1}',arg=t)
        def count():return worker.evaluate('nativeCalls.length')
        def calls():return worker.evaluate('nativeCalls')
        download=page.get_by_role('button',name='Download SRT',exact=True)
        downloaded=[];page.on('download',lambda event:downloaded.append(event.suggested_filename))
        def check_download(partial,edit=None):
          assert download.is_visible();before=count();read_before=worker.evaluate('cacheReads.length');previous=status.inner_text()
          # Synthetic site clicks cannot trigger local downloads.
          events=len(downloaded);download.evaluate('e=>e.click()');page.wait_for_timeout(100);assert len(downloaded)==events
          with page.expect_download() as info:download.click()
          file=info.value;assert file.suggested_filename.endswith('smart-merge'+('-partial-review' if partial else '')+'.srt')
          body=file.path().read_bytes().decode('utf-8');blocks=body.strip().split('\r\n\r\n');assert len(blocks)==len(rows)
          def stamp(ms):return f'{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02},{ms%1000:03}'
          for i,(start,duration,text) in enumerate(rows):
            expected=edit if edit is not None and i==630 else text
            assert blocks[i]==f'{i+1}\r\n{stamp(start)} --> {stamp(start+duration)}\r\n{expected}',(i,blocks[i])
          assert count()==before and worker.evaluate('cacheReads.length')==read_before and status.inner_text()==previous
          return body
        def active():page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Smart Merge active')",timeout=60000)
        def start(video='coverage1',expect_failure=False):
          page.goto('https://www.youtube.com/watch?v='+video);page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
          page.evaluate("extra=>fetch('/api/timedtext?v='+new URL(location.href).searchParams.get('v')+'&lang=de&fmt=json3&revision=A'+extra)",'&unadvertised=1' if video=='coverageRetrySource' else '');page.wait_for_function("document.querySelector('video').readyState>=3")
          print('Fixture ready:',page.locator('.sm-line').inner_text(),flush=True)
          seek(1260.4);page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Mein Lieblingsmesser')")
          mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Choose two tracks')")
          page.get_by_role('combobox',name='Supporting track').press('End')
          if expect_failure:wait_error('provider_error')
          else:active()
        change=page.get_by_role('button',name='Change',exact=True);status_row=page.locator('.sm-merge-status');hide=page.get_by_role('button',name='Hide status',exact=True)
        def collapsed():return status_row.evaluate("e=>e.classList.contains('sm-merge-quiet')&&e.getBoundingClientRect().height<=1")
        def assert_compact_success():
          assert collapsed() and change.is_visible() and change.get_attribute('aria-expanded')=='false' and not hide.is_visible()
          assert change.evaluate("e=>!!e.closest('.sm-footer-actions')")
          assert status.evaluate("e=>e.getAttribute('role')==='status'&&!e.closest('[hidden]')") # live announcement stays accessible
          before=count();change.press('Enter');assert not collapsed() and change.get_attribute('aria-expanded')=='true';assert status_row.evaluate('e=>e.getBoundingClientRect().height>1')
          assert page.get_by_role('combobox',name='Primary track').is_visible();change.press('Enter');assert collapsed() and change.get_attribute('aria-expanded')=='false';assert count()==before
        retry=page.get_by_role('button',name='Retry',exact=True)
        def wait_error(code):
          page.wait_for_function("code=>document.querySelector('.sm-merge-note').textContent.includes(code)",arg=code,timeout=30000);assert not hide.is_visible()
        def set_value(name,value):worker.evaluate("([key,value])=>{globalThis[key]=value}",[name,value])
        def failed_continuation(video):
          before=count();start(video);assert count()==before+64 and more.is_visible()
          set_value('failAt',before+66);more.click();wait_error('AI review: provider_error');assert count()==before+66
          set_value('failAt',0);return before+66
        def stale_retry(expected):
          retry.click()
          page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('stale_progress')||document.querySelector('.sm-merge-note').textContent.includes('Smart Merge active')",timeout=60000)
          print('Stale retry additional mock requests:',count()-expected,flush=True)
          assert count()==expected, f'Stale retry silently bought {count()-expected} batches'
          assert mode.input_value()=='original' and status.is_visible() and not retry.is_visible()
        def open_context():
          if not page.locator('.sm-merge-context').is_visible():page.get_by_role('button',name='Change',exact=True).click()
          if not page.locator('.sm-merge-context').evaluate('e=>e.open'):page.locator('.sm-merge-context summary').click()
        def clear_cache():
          open_context();page.get_by_role('button',name='Clear cached smart subtitles').click();page.wait_for_function("document.querySelector('.sm-merge-cache-note').textContent.includes('cleared')")
        def stale_retry_regressions():
          accepted=failed_continuation('coverageRetryStale');set_value('fingerprint','b'*32)
          # A trusted edit whose normalized context is identical is not a new paid review.
          open_context();title=page.get_by_role('textbox',name='Video title');title.fill('Fictional long track   ');title.press('Tab');page.wait_for_timeout(350);assert count()==accepted and retry.is_visible()
          stale_retry(accepted)
          # A real fresh activation is the only way to authorize paying again.
          mode.press('End');active();assert count()==accepted+64
          accepted=failed_continuation('coverageRetryClear');clear_cache();stale_retry(accepted)
          accepted=failed_continuation('coverageRetrySource');changed_source.add('coverageRetrySource');stale_retry(accepted)
          accepted=failed_continuation('coverageRetryRevision');page.evaluate("window.revision='B'")
          if retry.is_visible():retry.click()
          page.wait_for_function("document.querySelector('[aria-label=\"CC mode\"]').value==='original'",timeout=15000);assert count()==accepted
          # Even a preflight failure before the first continuation request must
          # preserve the already-accepted earlier window's resume identity.
          before=count();start('coverageRetryPreflight');assert count()==before+64
          set_value('contextFailure','not_running');more.click();wait_error('not_running');assert count()==before+64
          set_value('contextFailure','');set_value('fingerprint','c'*32);stale_retry(before+64)
          # Initial-window work has the same no-repeat guarantee once a batch was accepted.
          before=count();set_value('failAt',before+2);start('coverageRetryInitial',expect_failure=True);assert count()==before+2
          set_value('failAt',0);set_value('fingerprint','d'*32);stale_retry(before+2)
          before=count();set_value('failAt',before+2);start('coverageRetryInitialClear',expect_failure=True);assert count()==before+2
          set_value('failAt',0);clear_cache();stale_retry(before+2)
          # No accepted decision yet: explicit ordinary Retry may start clean.
          before=count();set_value('failAt',before+1);start('coverageRetryNoneAccepted',expect_failure=True);assert count()==before+1
          set_value('failAt',0);clear_cache();retry.click();active();assert count()==before+65
          # A result arriving after a user clears a continuing window cannot
          # be installed or trigger another paid request.
          before=count();start('coverageRetryLateClear');assert count()==before+64
          set_value('holdAt',before+65);more.click();wait_error('AI-assisted merge');assert not collapsed();
          for _ in range(60):
            if count()==before+65:break
            page.wait_for_timeout(30)
          else:raise AssertionError('No held continuation batch')
          clear_cache();worker.evaluate('resolveHeld()');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('stale_progress')",timeout=15000)
          assert mode.input_value()=='original' and count()==before+65 and not retry.is_visible()
          print('PASS stale Retry: receipt, no-op form, explicit fresh activation, clear, revision, preflight failure, initial accepted work, and late clear guards',flush=True)
        def competing_cache_regressions():
          before=count();first_read=worker.evaluate('cacheReads.length');set_value('proposalId',630);start('coverageCompetingCache');assert count()==before+64
          open_context();page.get_by_role('button',name='Compare current caption').click();page.get_by_role('textbox',name='Edit merged caption').fill('Manual choice retained in this tab.');page.get_by_role('button',name='Accept selected or edited').click()
          page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Manual choice retained')")
          check_download(True,'Manual choice retained in this tab.')
          key=worker.evaluate('cacheReads['+str(first_read)+']');set_value('proposalId',-1)
          result={'lang':'de','lowConfidence':False,'rows':[{'id':i,'start':s/1000,'end':(s+d)/1000,'text':t,'words':None,'review':None} for i,(s,d,t) in enumerate(rows)]}
          # Another tab writes a compatible complete result without this tab's
          # authoritative manual correction. An exact hit must not replace it.
          assert worker.evaluate("async ([key,result])=>{const current=await durableMerge.get(key,fingerprint,'de');return (await durableMerge.put(key,fingerprint,result,current.clearToken)).status}",[key,result])=='ok'
          open_context();title=page.get_by_role('textbox',name='Video title');title.fill('Fictional long track   ');title.press('Tab');page.wait_for_timeout(350);assert count()==before+64 and 'Manual choice retained' in line.inner_text()
          read_at=worker.evaluate('cacheReads.length');more.click();active();assert count()==before+128 and 'Manual choice retained' in line.inner_text() and more.is_visible()
          assert worker.evaluate('cacheReads.slice('+str(read_at)+')')==[key] # exact token lookup only
          more.click();active();assert count()==before+151 and 'Manual choice retained' in line.inner_text()
          page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('saved locally')")
          assert worker.evaluate("async key=>{const q=await durableMerge.get(key,fingerprint,'de');return q.entry.result.rows.find(r=>r.id===630).text}",key)=='Manual choice retained in this tab.'
          # Simulate the clear receipt arriving before chrome.storage.onChanged.
          before=count();start('coverageClearReceiptRace');assert count()==before+64
          worker.evaluate("globalThis.originalCacheGet=durableMerge.get;durableMerge.get=(...args)=>originalCacheGet(...args).then(r=>({...r,clearToken:'different-clear-token'}))")
          more.click();page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('stale_progress')",timeout=15000)
          assert mode.input_value()=='original' and count()==before+64;worker.evaluate('durableMerge.get=originalCacheGet')
          print('PASS competing complete cache and no-op edit preserve manual partial choice; clear receipt race cancels without spending',flush=True)
        if '--stale-retry-only' in sys.argv:
          stale_retry_regressions();competing_cache_regressions();assert not errors,errors;raise SystemExit(0)
        if '--cache-race-only' in sys.argv:
          competing_cache_regressions();assert not errors,errors;raise SystemExit(0)
        start();assert count()==64 and 630 in calls()[0]['ids'];assert len({i for c in calls() for i in c['ids']})==512
        settings_toggle=page.get_by_role('button',name='Settings',exact=True)
        settings_toggle.click();assert settings_toggle.get_attribute('aria-expanded')=='false' and not mode.is_visible() and change.is_visible() and download.is_visible()
        partial_srt=check_download(True)
        assert '512/1206 eligible cues' in status.inner_text() and 'cap reached' in status.inner_text() and 'suggestions only' in status.inner_text();assert '1/1' in coverage.inner_text();assert more.is_visible() and not collapsed() and change.is_visible() and not hide.is_visible()
        if '--compact-status-only' in sys.argv:page.locator('#subtitle-mine-bar').screenshot(path=str(root/'build'/'smart-merge-partial-status.png'))
        assert worker.evaluate("chrome.storage.local.get('subtitleMineSmartMergeCacheV1').then(x=>x.subtitleMineSmartMergeCacheV1?.entries.length??0)")==0
        seek(20.3);page.wait_for_function("document.querySelector('.sm-merge-coverage').textContent.includes('0/1')");assert count()==64
        page.set_viewport_size({'width':390,'height':844});assert page.locator('#subtitle-mine-bar').evaluate('e=>e.scrollWidth<=e.clientWidth+1');page.set_viewport_size({'width':1280,'height':900})
        worker.evaluate('failAt=66');more.click();page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('AI review: provider_error')",timeout=30000);assert count()==66 and 10 in calls()[64]['ids'] and not collapsed() and retry.is_visible() and not download.is_visible()
        worker.evaluate('failAt=0');page.get_by_role('button',name='Retry',exact=True).click();active();assert count()==130 and more.is_visible()
        more.click();active();assert count()==152 and '1206/1206 eligible cues' in status.inner_text();assert not more.is_visible();assert_compact_success()
        ok=[i for c in calls() if not c['fail'] for i in c['ids']];assert len(ok)==1206 and len(set(ok))==1206
        page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('saved locally')")
        complete_srt=check_download(False);assert complete_srt==partial_srt
        open_settings(page)
        mode.press('Home');assert not change.is_visible() and not status_row.is_visible() and not download.is_visible();mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Cached Smart Merge reused')");assert count()==152;assert_compact_success();assert check_download(False)==complete_srt
        settings_toggle.click();assert not mode.is_visible() and change.is_visible() and download.is_visible() and collapsed()
        assert check_download(False)==complete_srt;assert_compact_success()
        if '--compact-status-only' in sys.argv:page.locator('#subtitle-mine-bar').screenshot(path=str(root/'build'/'smart-merge-compact-success.png'))
        page.set_viewport_size({'width':390,'height':844});assert page.locator('#subtitle-mine-bar').evaluate('e=>e.scrollWidth<=e.clientWidth+1');assert collapsed()
        if '--compact-status-only' in sys.argv:
          page.locator('#subtitle-mine-bar').screenshot(path=str(root/'build'/'smart-merge-compact-success-mobile.png'));assert not errors,errors;print('PASS focused compact success and partial status, keyboard details, responsive layout, visible errors, no additional review requests');raise SystemExit(0)
        page.set_viewport_size({'width':1280,'height':900})
        # A partial plan is not persisted, and an explicit clear invalidates in-tab continuation without further sends.
        start('coverage2');assert count()==216 and more.is_visible()
        page.get_by_role('button',name='Change',exact=True).click();page.locator('.sm-merge-context summary').click();page.get_by_role('button',name='Clear cached smart subtitles').click();page.wait_for_function("document.querySelector('.sm-merge-cache-note').textContent.includes('cleared')")
        assert not more.is_visible() and 'progress cannot be resumed' in status.inner_text();seek(20.3);page.wait_for_timeout(200);assert count()==216
        # Exact binding change under the same catalog key must never acquire a different paid run via continuation.
        start('coverage3');assert count()==280 and more.is_visible();page.evaluate("window.revision='B'")
        if more.is_visible():more.click()
        page.wait_for_function("document.querySelector('[aria-label=\"CC mode\"]').value==='original'||document.querySelector('.sm-merge-note').textContent.includes('stale_progress')",timeout=15000)
        assert count()==280 and not download.is_visible() and not errors,errors
        stale_retry_regressions();competing_cache_regressions();assert not errors,errors
        print('PASS Chromium: current-position first, bounded coverage/Retry, compact active and cached success, visible Change/details, responsive layout, visible partial/progress/errors, full persistent cache, SRT downloads with exact cues (partial, completed, cached and manually edited), clear and revision guards.')
      finally:ctx.close()
