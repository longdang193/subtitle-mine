"""Offline real Chromium: dense bounded alignment must remain visibly incomplete."""
import json,shutil,subprocess,tempfile
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright
from fixture_settings import open_settings
root=Path(__file__).resolve().parents[2]
html='''<!doctype html><meta charset=utf-8><style>body{background:#121212;color:white}video{width:600px;height:340px}#below{width:900px;max-width:100%}</style>
<div id=player><div id=movie_player><video muted src='/fixture.mp4'></video><button class=ytp-subtitles-button aria-pressed=true>CC</button></div></div><div id=below></div><script>
const p=document.querySelector('#movie_player'),v=p.querySelector('video');p.getAudioTrack=()=>({id:'de.1',languageCode:'de'});
p.getPlayerResponse=()=>{const id=new URL(location.href).searchParams.get('v');return {videoDetails:{videoId:id,title:'Fictional dense sequence'},captions:{playerCaptionsTracklistRenderer:{captionTracks:[
{vssId:'.de',languageCode:'de',name:{simpleText:'German (Germany)'},baseUrl:location.origin+'/api/timedtext?v='+id+'&lang=de&fmt=json3'},
{vssId:'a.de',languageCode:'de',kind:'asr',name:{simpleText:'German (auto-generated)'},baseUrl:location.origin+'/api/timedtext?v='+id+'&lang=de&kind=asr&fmt=json3'}]}}}};
p.seekTo=(seconds,exact)=>{v.currentTime=seconds};p.playVideo=()=>v.play();p.pauseVideo=()=>v.pause();</script>'''
rows=[(1000,1000,'Wir sind schon zu Hause.'),(5000,1000,'Der Tisch ist gedeckt.'),*[(10000+i*1000,900,'Wir haben alles vorbereitet.') for i in range(6000)],(6013000,1000,'Das Essen schmeckt wunderbar.'),(6020000,1000,'Wir räumen den Tisch ab.')]
support=list(rows);support[3002]=(*support[3002][:2],'Wir haben alles bearbeitet.')
ambiguous_rows=[(1000,1000,'Wiederholen wir den Text.'),(3000,1000,'Die erste Zeile ist hier.'),(5000,1000,'Dieser Satz fehlt.'),(7000,1000,'Wir lesen die zweite Zeile.'),(9000,1000,'Wiederholen wir den Text.'),(11000,1000,'Ein Satz besteht'),(12000,1000,'aus mehreren Wörtern.'),(15000,1000,'Jetzt sind wir fertig.')]
ambiguous_support=[ambiguous_rows[0],ambiguous_rows[1],(5000,1000,'Unabhängige eingeblendete Bildbeschreibung.'),ambiguous_rows[3],ambiguous_rows[4],(11000,2000,'Ein Satz besteht aus mehreren Zeichen.'),ambiguous_rows[7]]
def track(cues):return {'events':[{'tStartMs':s,'dDurationMs':d,'segs':[{'utf8':t}]} for s,d,t in cues]}
with tempfile.TemporaryDirectory(prefix='sm-density-') as tmp:
    base=Path(tmp);ext=base/'extension';shutil.copytree(root/'build'/'chrome-mining',ext)
    bg=ext/'background.js';actual=bg.read_text(encoding='utf-8-sig').replace('chrome.runtime.sendNativeMessage','fixtureNative').replace('chrome.runtime.onMessage.addListener((message,sender,reply)=>{','chrome.runtime.onMessage.addListener((message,sender,reply)=>{if(message.payload?.type===\"smart_merge_cache_get\")cacheReads.push(message.payload.key);')
    stub='''globalThis.nativeCalls=[];globalThis.cacheReads=[];globalThis.fingerprint='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    function fixtureNative(name,payload){if(payload.type==='smart_merge_context')return Promise.resolve({status:'ok',fingerprint});if(payload.type==='smart_merge'){nativeCalls.push(payload);return Promise.resolve({status:'ok',fingerprint,items:payload.items.map(i=>({id:i.id,decision:'primary',text:i.primary}))})}return Promise.resolve({status:'ok'})}
    '''
    bg.write_text(stub+actual,encoding='utf-8');media=base/'fixture.mp4'
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=0x203433:s=64x64:r=1','-t','22','-c:v','libx264','-preset','ultrafast','-g','1','-pix_fmt','yuv420p',str(media)],check=True);data=media.read_bytes()
    with sync_playwright() as pw:
      ctx=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)],viewport={'width':1280,'height':900})
      try:
        page=ctx.pages[0];errors=[];page.on('pageerror',lambda e: errors.append(str(e)));worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker',timeout=15000)
        def route(r):
          u=r.request.url
          if '/watch?' in u:r.fulfill(status=200,content_type='text/html',body=html)
          elif '/fixture.mp4' in u:
            rng=r.request.headers.get('range','')
            if rng.startswith('bytes='):
              a,b=rng[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1);r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
            else:r.fulfill(status=200,content_type='video/mp4',headers={'Accept-Ranges':'bytes'},body=data)
          elif '/api/timedtext?' in u:
            params=parse_qs(urlsplit(u).query);asr=params.get('kind')==['asr'];cues=(ambiguous_support if asr else ambiguous_rows) if params.get('v')==['fixtureAmbiguousAlignment'] else (support if asr else rows);r.fulfill(status=200,content_type='application/json',body=json.dumps(track(cues)))
          else:r.fulfill(status=404,body='')
        ctx.route('**/*',route);url='https://www.youtube.com/watch?v=fixtureDenseAlignment'
        mode=page.get_by_role('combobox',name='CC mode');line=page.locator('.sm-line');status=page.locator('.sm-merge-note').first;status_row=page.locator('.sm-merge-status');more=page.get_by_role('button',name='Review more (AI)',exact=True)
        def seek(t):
          page.evaluate('t=>{const v=document.querySelector("video");v.pause();v.currentTime=t}',t);page.wait_for_function('t=>{const v=document.querySelector("video");return !v.seeking&&Math.abs(v.currentTime-t)<.1}',arg=t)
        def paid():return worker.evaluate('nativeCalls.length')
        def open_video():
          page.goto(url);page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixtureDenseAlignment&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&document.querySelector('video').readyState>=3");seek(12.4)
          page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Wir haben alles vorbereitet.')")
        def active(cached=False):page.wait_for_function("cached=>document.querySelector('.sm-merge-note').textContent.includes(cached?'Cached Smart Merge reused':'Smart Merge active')",arg=cached,timeout=60000)
        def warning_visible():return status_row.evaluate("e=>!e.classList.contains('sm-merge-quiet')&&e.getBoundingClientRect().height>1&&e.querySelector('.sm-merge-note').classList.contains('sm-warning')")
        open_video();mode.press('End');active();assert paid()==0 and warning_visible() and not more.is_visible()
        assert 'Alignment skipped 6000 primary cues in 1 block' in status.inner_text() and 'originals retained automatically' in status.inner_text() and 'No eligible cues queued for AI review' in status.inner_text();assert 'timing uncertain' not in status.inner_text()
        assert 'Wir haben alles vorbereitet.' in line.inner_text();page.locator('#subtitle-mine-bar').screenshot(path=str(root/'build'/'smart-merge-density-warning.png'))
        page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('saved locally')",timeout=15000)
        keys=worker.evaluate('cacheReads.slice()');assert len(keys)==5
        data_saved=worker.evaluate("async key=>{const q=await durableMerge.get(key,fingerprint,'de'),r=q.entry.result;return {coverage:r.alignmentCoverage,count:r.rows.length,text:r.rows.find(x=>x.id===3002).text,lowConfidence:r.lowConfidence}}",keys[0]);assert data_saved=={'coverage':{'primaryCues':6004,'skippedBlocks':1,'skippedPrimary':6000,'ambiguousPrimary':0},'count':6004,'text':'Wir haben alles vorbereitet.','lowConfidence':False}
        # Dismiss explicitly without changing playback, cache, or native review.
        hide=page.get_by_role('button',name='Hide status',exact=True);change=page.get_by_role('button',name='Change',exact=True)
        assert hide.is_visible();hide.press('Enter');assert not hide.is_visible() and change.evaluate('e=>document.activeElement===e');assert status_row.evaluate("e=>e.classList.contains('sm-merge-quiet')&&e.getBoundingClientRect().height<=1");assert paid()==0 and 'Wir haben alles vorbereitet.' in line.inner_text()
        change.press('Enter');assert warning_visible() and 'Alignment skipped 6000 primary cues' in status.inner_text() and not hide.is_visible();change.press('Enter');assert status_row.evaluate("e=>e.classList.contains('sm-merge-quiet')")
        assert paid()==0 and worker.evaluate("async key=>(await durableMerge.get(key,fingerprint,'de')).entry.result.alignmentCoverage.skippedPrimary",keys[0])==6000
        # Reopen the result from a fresh page to prove durable warning metadata,
        # not merely current-tab state. No additional AI or Review more needed.
        open_video();mode.press('End');active(True);assert paid()==0 and warning_visible() and not more.is_visible();assert 'Alignment skipped 6000 primary cues in 1 block' in status.inner_text() and hide.is_visible()
        page.set_viewport_size({'width':390,'height':844});assert page.locator('#subtitle-mine-bar').evaluate('e=>e.scrollWidth<=e.clientWidth+1');hide.click();assert status_row.evaluate("e=>e.classList.contains('sm-merge-quiet')") and paid()==0;page.set_viewport_size({'width':1280,'height':900})
        # A previous current-key result lacking diagnostic metadata is unknown,
        # not zero coverage: preserve a manual edit and show the warning.
        worker.evaluate("""async key=>{const k='subtitleMineSmartMergeCacheV1',bucket=(await chrome.storage.local.get(k))[k],e=bucket.entries.find(x=>x.key===key);delete e.result.alignmentCoverage;const q=e.result.rows.find(x=>x.id===4);q.review={primary:{text:q.text,words:q.words},support:'Earlier alternative.',proposal:'Earlier alternative.',reason:'Optional',resolved:true};q.text='Manually saved correction.';q.words=null;await chrome.storage.local.set({[k]:bucket})}""",keys[0])
        open_video();mode.press('End');active(True);assert paid()==0 and warning_visible();assert 'Alignment coverage not recorded' in status.inner_text() and 'Manually saved correction.' in line.inner_text()
        # Exact predecessor reuse stays compatible and compact; the unknown
        # historic coverage detail remains available without a forced rerun.
        worker.evaluate("""async keys=>{const k='subtitleMineSmartMergeCacheV1',bucket=(await chrome.storage.local.get(k))[k],e=bucket.entries.find(x=>x.key===keys[0]);e.key=keys[1];await chrome.storage.local.set({[k]:bucket})}""",keys)
        open_video();mode.press('End');active(True);assert paid()==0 and status_row.evaluate("e=>e.classList.contains('sm-merge-quiet')&&e.getBoundingClientRect().height<=1");assert 'Manually saved correction.' in line.inner_text()
        page.get_by_role('button',name='Change',exact=True).click();assert 'Alignment coverage not recorded' in status.inner_text() and status_row.evaluate('e=>e.getBoundingClientRect().height>1');assert not errors,errors
        # The user's reported warning is ambiguity, rather than a work limit.
        # A new video must reveal its own warning even after another is hidden.
        page.goto('https://www.youtube.com/watch?v=fixtureAmbiguousAlignment');page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixtureAmbiguousAlignment&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&document.querySelector('video').readyState>=3");seek(11.5);mode.press('End');active();assert paid()==0 and warning_visible() and '2 additional primary cues' in status.inner_text() and hide.is_visible();assert 'Ein Satz besteht' in line.inner_text();hide.click();assert status_row.evaluate("e=>e.classList.contains('sm-merge-quiet')") and paid()==0;change.click();assert warning_visible() and '2 additional primary cues' in status.inner_text();change.click();assert status_row.evaluate("e=>e.classList.contains('sm-merge-quiet')");assert not errors,errors
        print('PASS Chromium: skipped 6000 primary cues and ambiguous alternatives; 0 AI requests, visible/dismissible warnings, keyboard and mobile close, Change details, durable metadata, current unknown warning and legacy compact/manual reuse.')
      finally:ctx.close()
