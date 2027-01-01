"""Offline real unpacked Chromium; actual production content/background logic with mocked native host only."""
import json,shutil,subprocess,tempfile,os,sys
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright
from fixture_settings import open_settings
root=Path(__file__).resolve().parents[2]
review_only='--review-only' in sys.argv
native_only='--native-only' in sys.argv
review_load_only='--review-load-only' in sys.argv
source_priority_only='--source-priority-only' in sys.argv
catalog_only='--catalog-only' in sys.argv
evidence_only='--evidence-only' in sys.argv
v4_only='--v4-only' in sys.argv
sequence_only='--sequence-only' in sys.argv
review_case=os.environ.get('SM_REVIEW_CASE','both')
build_dir=Path(os.environ.get('SM_TEST_BUILD',str(root/'build'/'chrome-mining')))
html='''<!doctype html><meta charset=utf-8><style>body{background:#121212;color:white}video{width:600px;height:340px}#below{width:900px;max-width:100%}</style>
<div id=player><div id=movie_player><video muted src='/fixture.mp4'></video><button class=ytp-subtitles-button aria-pressed=true>CC</button></div></div><div id=below></div>
<script>
window.audio='de';window.fixtureCacheKeys=null;window.addEventListener('message',e=>{if(e.source===window&&e.data?.fixtureCacheKeys)window.fixtureCacheKeys=e.data.fixtureCacheKeys});const p=document.querySelector('#movie_player'),v=p.querySelector('video');window.actions=[];
p.getAudioTrack=()=>({id:window.audio+'.1',languageCode:window.audio});
p.getPlayerResponse=()=>{const id=new URL(location.href).searchParams.get('v');return {videoDetails:{videoId:id,title:'Fictional Eibenwald'},captions:{playerCaptionsTracklistRenderer:{captionTracks:[
{vssId:'.de',languageCode:'de',name:{simpleText:'German (Germany)'},baseUrl:location.origin+'/api/timedtext?v='+id+'&lang=de&fmt=json3'},
{vssId:'a.de',languageCode:'de',kind:'asr',name:{simpleText:'German (auto-generated)'},baseUrl:location.origin+'/api/timedtext?v='+id+'&lang=de&kind=asr&fmt=json3'},
{vssId:'.en',languageCode:'en',name:{simpleText:'English'},baseUrl:location.origin+'/api/timedtext?v='+id+'&lang=en&fmt=json3'},
{vssId:'evil',languageCode:'de',name:{simpleText:'Invalid origin'},baseUrl:'https://example.com/api/timedtext?v='+id+'&lang=de'},
{vssId:'translated',languageCode:'de',name:{simpleText:'Translated caption'},baseUrl:location.origin+'/api/timedtext?v='+id+'&lang=de&tlang=de'}]}}}};
p.seekTo=(seconds,exact)=>{actions.push(['seek',seconds,exact]);v.currentTime=seconds};p.playVideo=()=>{actions.push(['play']);return v.play()};p.pauseVideo=()=>{actions.push(['pause']);v.pause()};
</script>'''
base_rows=[(1000,2000,'Wir lernen heute.'),(5000,6000,'Ein zweiter Satz.'),(10000,11000,'Ein dritter Satz.'),(12000,13500,'Wir haben viel gelerent.'),(14000,15500,'Wir kommen am Nordtor.'),(16000,17500,'Frau Winterfeld ist hier.')]
alt_rows=[(1150,2150,'Wir lernen heute.'),(5150,6150,'Ein zweiter Satz.'),(7150,8150,'Bring die Karte mit.'),(10150,11150,'Ein dritter Satz.'),(12150,13650,'Wir haben viel gelernt.'),(14150,15650,'Wir kommen am Osttor.'),(16150,17650,'Frau Winterfels ist hier.')]
def lifecycle_fixture(asr):
    # Twenty-four distinct spoken lines, each with a small disagreement.
    # Repeating the same utterance in a dense window is intentionally
    # ambiguous under sequence ownership; this fixture tests cancellation,
    # not ambiguous alignment, so the review plan must contain three batches.
    phrases=['Der alte Bahnhof wartet','Morgen beginnt das Theater','Unter der Treppe liegt der Schlüssel','Regen bedeckt die Wiesen','Eine Katze beobachtet die Enten','Hinterm Garten wächst eine Birke','Die Kinder packen ihre Bücher','Im Laden klingelt die Kasse','Heute erzählt Oma eine Geschichte','Der Koch schneidet frisches Gemüse','Die Nachbarin pflanzt gelbe Blumen','Das blaue Auto parkt am Fluss','Eine Gruppe wandert durch den Wald','Die Lehrerin erklärt neue Wörter','Am Freitag startet das Konzert','Der Schnee schmilzt auf den Dächern','Der Bäcker verkauft frisches Brot','Auf dem Balkon sitzt ein Vogel','Der Arzt untersucht den Patienten','Das Fenster steht weit offen','Der Kellner bringt die Speisekarte','Im Sommer fahren wir ans Meer','Der Musiker stimmt seine Gitarre','Der Hund bellt vor der Haustür']
    return [(1000+i*500,1450+i*500,text+' '+('draußen.' if asr else 'drinnen.')) for i,text in enumerate(phrases)]
def long_review_fixture(asr):
    a,b=[],[];t=1000
    for i in range(629):
      a.extend([(t,t+1000,f'A fictional line {i}.'),(t+1000,t+2000,'Continue now.')]);b.append((t,t+2000,'Different unaligned text with more words.'));t+=4000
    for i in range(450):
      a.append((t,t+2000,'We stay here today.'));b.extend([(t,t+1000,'We stay'),(t+1000,t+2000,'here today.')]);t+=4000
    for i in range(94):
      a.append((t,t+1000,'Wir sehen uns am Nordtor.'));b.append((t,t+1000,'Wir sehen uns am Osttor.'));t+=4000
    return b if asr else a
def source_priority_fixture(asr):
    # User-supplied two conflicting captions only; all surrounding timing and
    # dialogue are invented. The shorter manual-labeled source has 688 cues;
    # currently displayed auto-generated reference has 1206.
    a=[(1000,2000,'A fictional anchor.'),(5000,6000,'Another fictional anchor.'),(10000,11000,'A third fictional anchor.'),(12000,13500,'Ah, Nudeln, mein Lieblingsessen.'),(16000,17000,'A fourth fictional anchor.'),(20000,21000,'A fifth fictional anchor.')]
    a.extend((25000+i*2000,26000+i*2000,f'Fictional continuation {i}.') for i in range(1200))
    if asr:return a
    b=a[:688];b[3]=(13600,14500,'Mein Lieblingsmesser.');return b
def evidence_fixture(asr,negative=False):
    p=[(1000,2000,'Er wartet hier.'),(5000,6000,'Ich glaube, wir treffen Herrn Rob Hall am Seil.'),(8000,9000,'Wir treffen Herrn Rob Hol am Seil.'),(11000,12000,'Wie gesagt, wir treffen Herrn Rob Hall am Seil.'),(15000,16000,'Wir bleiben dort.')]
    if negative:
      p[1]=(5000,6000,'Ich glaube, wir wollen kleben.');p[2]=(8000,9000,'Wir wollen leben.');p[3]=(11000,12000,'Wie gesagt, wir wollen kleben.')
    if asr:p[2]=(8000,9000,'Wir wollen kleben.' if negative else 'Wir treffen Herrn Rob Hall am Seil.')
    return p
def sequence_fixture(asr):
    # Only the two reported conflicting phrases are shared; timing and the
    # surrounding dialogue are fictional. Support is split with local drift.
    a=[(1000,2000,'Wir sind schon zu Hause.'),(5000,6000,'Das Abendessen ist fertig.'),(8000,9200,'Mein Lieblingsmesser.'),(11000,12000,'Das sieht sehr lecker aus.'),(15000,16000,'Wir räumen den Tisch ab.'),(18000,19000,'Wir haben fünf Teller.')]
    if not asr:return a
    return [(1250,2240,a[0][2]),(4680,5780,a[1][2]),(7280,7930,'Ah, Nudeln,'),(7980,8990,'mein Lieblingsessen.'),(11360,12120,a[3][2]),(14900,16180,a[4][2]),(17810,18990,'Wir haben sechs Teller.')]
def trailing_duplicate_fixture(asr):
    p=[(1000,2000,'Das ist der Anfang.'),(5000,6000,'Das Wetter ist schön.'),(8000,9200,'Wir gehen heute Abend gemeinsam'),(11000,11500,'weiter'),(12000,12900,'spazieren.'),(15000,16000,'Das ist das Ende.')]
    if asr:p[2]=(8000,9200,'Wir gehen heute Abend gemeinsam weiter spazieren.')
    return p
def track(rows):return {'events':[{'tStartMs':s,'dDurationMs':e-s,'segs':[{'utf8':t}]} for s,e,t in rows]}
with tempfile.TemporaryDirectory(prefix='sm-smart-merge-') as tmp:
    base=Path(tmp);ext=base/'extension';shutil.copytree(build_dir,ext)
    bg=ext/'background.js';actual=bg.read_text(encoding='utf-8-sig').replace('chrome.runtime.sendNativeMessage','fixtureNative').replace('chrome.runtime.onMessage.addListener((message,sender,reply)=>{','chrome.runtime.onMessage.addListener((message,sender,reply)=>{if(message.payload?.type===\"smart_merge_cache_get\")cacheReads.push(message.payload.key);if(message.payload?.type===\"smart_merge_cache_get\"&&message.payload.key===fixtureHoldCacheKey){const originalReply=reply;reply=value=>{fixtureHeldCacheReply=()=>originalReply(value)}}')
    stub='''globalThis.nativeCalls=[];globalThis.cacheReads=[];globalThis.fingerprint='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';globalThis.nativeDelay=350;globalThis.nativeFailure='';globalThis.nativeFailureAt=0;globalThis.singleCorrection=false;globalThis.nativePending=0;globalThis.maxNativePending=0;globalThis.fixtureHoldCacheKey='';globalThis.fixtureHeldCacheReply=null;
    function fixtureNative(name,payload){nativeCalls.push(payload);if(payload.type==='smart_merge_context')return Promise.resolve({status:'ok',fingerprint});if(payload.type==='smart_merge'){const f=fingerprint,fail=nativeFailureAt&&nativeCalls.filter(x=>x.type==='smart_merge').length!==nativeFailureAt?'':nativeFailure;nativePending++;maxNativePending=Math.max(maxNativePending,nativePending);return new Promise(resolve=>setTimeout(()=>{nativePending--;resolve(fail?{status:fail}:{status:'ok',fingerprint:f,items:payload.items.map(i=>singleCorrection&&!i.support&&i.primary.includes('gelerent')?{id:i.id,decision:'corrected',text:i.primary.replace('gelerent','gelernt')}:({id:i.id,decision:i.support?'support':'primary',text:i.support||i.primary}))})},nativeDelay))}return Promise.resolve({status:'ok'})}
    '''
    bg.write_text(stub+actual,encoding='utf-8');media=base/'fixture.mp4'
    # Independent old-policy key fixture, derived from the exact inputs used by
    # the live content script. Only test-local hashes reach the fake page.
    # This is deliberately separate from production legacy-lookup logic so the
    # regression fails if a new policy skips genuine preceding receipts.
    ui=ext/'data'/'smart-merge-ui.js';ui_text=ui.read_text(encoding='utf-8-sig')
    stamp='key=await M.digest(JSON.stringify([M.version,...sourceFields,context,reviewEverything,verifiedPair,fingerprint]));'
    assert ui_text.count(stamp)==1
    ui.write_text(ui_text.replace(stamp,stamp+"""if(consent.id.startsWith('fixtureV4')){const fixtureParts=['smart-merge-v4-evidence',...sourceFields,context,reviewEverything,verifiedPair,fingerprint],fixtureMismatches=await Promise.all(fixtureParts.slice(1).map(async(value,index)=>{const copy=[...fixtureParts];copy[index+1]=typeof value==='boolean'?!value:String(value)+'-fixture-other';return M.digest(JSON.stringify(copy))}));window.postMessage({fixtureCacheKeys:{current:key,pair:verifiedPair,v6:await M.digest(JSON.stringify(['smart-merge-v6-sequence',...sourceFields,context,reviewEverything,verifiedPair,fingerprint])),v5:await M.digest(JSON.stringify(['smart-merge-v5-adjacent',...sourceFields,context,reviewEverything,verifiedPair,fingerprint])),v4:await M.digest(JSON.stringify(fixtureParts)),otherPair:await M.digest(JSON.stringify(['smart-merge-v4-evidence',...sourceFields,context,reviewEverything,!verifiedPair,fingerprint])),v2:await M.digest(JSON.stringify(['smart-merge-v2',...sourceFields,legacyContext,reviewEverything,fingerprint])),mismatches:fixtureMismatches}},location.origin); }"""),encoding='utf-8')
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=0x203433:s=320x180:r=30','-t','22','-c:v','libx264','-pix_fmt','yuv420p',str(media)],check=True);data=media.read_bytes();requests=[];held_routes=[];held_merge=[];held_native=[];held_catalog=[];hold_catalog=False;version=0;track_failure='';hold_merge=False;native_hold=False;native_fail=False
    with sync_playwright() as pw:
      ctx=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,args=['--disable-extensions-except='+str(ext),'--load-extension='+str(ext)],viewport={'width':1280,'height':900})
      try:
        page=ctx.pages[0];errors=[];page.on('pageerror',lambda e: errors.append(str(e)));worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker',timeout=15000)
        def route(r):
          u=r.request.url;requests.append(u)
          if '/watch?' in u:r.fulfill(status=200,content_type='text/html',body=html)
          elif '/fixture.mp4' in u:
            rng=r.request.headers.get('range','')
            if rng.startswith('bytes='):
              a,b=rng[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1);r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
            else:r.fulfill(status=200,content_type='video/mp4',headers={'Accept-Ranges':'bytes'},body=data)
          elif '/api/timedtext?' in u:
            params=parse_qs(urlsplit(u).query)
            if params.get('tlang')==['en']:
              held_routes.append(r);return
            rows=list(alt_rows if params.get('kind')==['asr'] else base_rows)
            if version and params.get('kind')==['asr']:rows[-1]=(16150,17650,'Frau Winterfels steht hier.')
            if params.get('v') in (['fixture2'],['fixture5'],['fixture6'],['fixture8']):rows=lifecycle_fixture(params.get('kind')==['asr'])
            # Exact live failure shape: advertised URL + fmt is HTTP 200
            # empty; player itself adds native context and yields real JSON3.
            if params.get('v') in (['fixture9'],['fixture10'],['fixture11'],['fixture12'],['fixture13'],['fixture14']):
              asr=params.get('kind')==['asr'];rows=[(1000,2000,'Wir bleiben '+('am' if asr else 'im')+' Tal.')]
              if 'pot' not in params:
                if params.get('v')==['fixture14'] and asr and native_hold:held_native.append((r,[]));return
                r.fulfill(status=200,content_type='application/json',body='');return
              if asr and native_fail:r.fulfill(status=200,content_type='application/json',body='');return
              if asr and native_hold:held_native.append((r,rows));return
              r.fulfill(status=200,content_type='application/json',body=json.dumps(track(rows)));return
            if params.get('v')==['fixture15']:rows=long_review_fixture(params.get('kind')==['asr'])
            if params.get('v')==['fixture16']:rows=source_priority_fixture(params.get('kind')==['asr'])
            if params.get('v')==['fixtureSequence']:rows=sequence_fixture(params.get('kind')==['asr'])
            if params.get('v')==['fixtureTrailingDuplicate']:rows=trailing_duplicate_fixture(params.get('kind')==['asr'])
            if params.get('v') in (['fixtureEvidence'],['fixtureEvidenceNegative'],['fixtureEvidenceProof'],['fixtureEvidenceRevision'],['fixtureEvidenceToken'],['fixtureEvidenceDense']):
              rows=evidence_fixture(params.get('kind')==['asr'],params.get('v')==['fixtureEvidenceNegative'])
              if params.get('v')==['fixtureEvidenceRevision'] and params.get('revision')==['B'] and params.get('kind')==['asr']:rows[2]=(8000,9000,'Wir treffen Herrn Rob Hol am Seil.')
              if params.get('v')==['fixtureEvidenceDense']:
                rows+= [(11600,11700,'Ein anderer Hinweis.'),(12000,12100,'Ein weiterer Hinweis.'),(12400,12500,'Herr hol ist auch dabei.')]
                rows.sort()
            if params.get('v')==['fixtureAuditRevision'] and params.get('revision')==['B']:
              rows[-1]=(16000,17500,'New current original caption.')
            if params.get('v')==['fixtureAuditDelayed'] and params.get('kind')==['asr'] and hold_catalog:
              held_catalog.append((r,rows));return
            if params.get('v')==['fixture7']:
              stream=params.get('stream',['A'])[0];rows=[(1000,2000,'Original '+stream+' caption.' if params.get('kind')!=['asr'] else 'Supporting '+stream+' caption.')]
              if params.get('hold')==['1']:held_merge.append((r,rows));return
            if params.get('v')==['fixture8'] and params.get('kind')==['asr'] and hold_merge:
              held_merge.append((r,rows));return
            if params.get('v')==['fixture4']:
              rows=[(1000,2000,'A matching sentence.'),(5000,6000,'Another matching sentence.'),(10000,11000,'Final matching sentence.'),(13000,14000,'Fourth matching sentence.'),(16000,17000,'Wir wollen '+('kleben.' if params.get('kind')==['asr'] else 'leben.')),(18000,19000,'Temperatur '+('5 degrees.' if params.get('kind')==['asr'] else '\u22125 degrees.')),(20000,21000,'Wir lernen heute'+('.' if params.get('kind')==['asr'] else '')),(32000 if params.get('kind')==['asr'] else 30000,33000 if params.get('kind')==['asr'] else 31000,'Repeat this phrase.')]
            if params.get('v')==['fixture5'] and params.get('kind')==['asr'] and track_failure:
              if track_failure=='empty':r.fulfill(status=200,content_type='application/json',body='')
              elif track_failure=='html':r.fulfill(status=200,content_type='text/html',body='<html>unavailable</html>')
              else:r.fulfill(status=403,body='')
              return
            r.fulfill(status=200,content_type='application/json',body=json.dumps(track(rows)))
          else:r.fulfill(status=404,body='')
        ctx.route('**/*',route);page.goto('https://www.youtube.com/watch?v=fixture1');page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
        page.evaluate("fetch('/api/timedtext?v=fixture1&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&document.querySelector('video').readyState>=3")
        mode=page.get_by_role('combobox',name='CC mode');line=page.locator('.sm-line');status=page.locator('.sm-merge-note').first
        def seek(t):
          page.evaluate('t=>{const v=document.querySelector("video");v.pause();v.currentTime=t}',t);page.wait_for_function('t=>{const v=document.querySelector("video");return !v.seeking&&Math.abs(v.currentTime-t)<.04}',arg=t)
        def paid():return worker.evaluate("nativeCalls.filter(x=>x.type==='smart_merge').length")
        def active(cached=False):page.wait_for_function("cached=>document.querySelector('.sm-merge-note').textContent.includes(cached?'Cached Smart Merge reused':'Smart Merge active')",arg=cached,timeout=15000)
        def sequence_regressions():
          page.goto('https://www.youtube.com/watch?v=fixtureSequence');page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixtureSequence&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");seek(8.5);assert 'Mein Lieblingsmesser.' in line.inner_text();count=paid();mode.press('End');active();assert paid()>count
          requests_made=worker.evaluate("nativeCalls.filter(x=>x.type==='smart_merge').flatMap(x=>x.items)")
          assert any(x['primary']=='Mein Lieblingsmesser.' and x['support']=='Ah, Nudeln, mein Lieblingsessen.' for x in requests_made),requests_made
          request=worker.evaluate("count=>nativeCalls.filter(x=>x.type==='smart_merge').slice(count).find(x=>x.items.some(i=>i.primary==='Mein Lieblingsmesser.'))",count);assert 'Agreed nearby item 2' in request['context'] and 'Nearby source item 2' in request['context'] and 'Das sieht sehr lecker aus.' in request['context'];assert len(request['context'])<=1000 and sum(len(i['primary'])+len(i['support']) for i in request['items'])+len(request['context'])<=6000
          assert 'Ah, Nudeln, mein Lieblingsessen.' in line.inner_text(),line.inner_text();seek(18.5);assert 'fünf Teller' in line.inner_text() and 'sechs Teller' not in line.inner_text(),line.inner_text()
          count=paid();mode.press('Home');seek(8.5);assert 'Mein Lieblingsmesser.' in line.inner_text();mode.press('End');active(True);assert paid()==count and 'Ah, Nudeln, mein Lieblingsessen.' in line.inner_text()
          print('PASS staggered sequence split, exact AI support shown at original position, protected numbers retained, exact cache reuse without provider call',flush=True)
          # A fragmented ending already exists in later primary cues. Even a
          # mock AI support choice must not introduce a second copy of it.
          page.goto('https://www.youtube.com/watch?v=fixtureTrailingDuplicate');page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixtureTrailingDuplicate&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");seek(8.5);assert 'Wir gehen heute Abend gemeinsam' in line.inner_text();count=paid();mode.press('End');active();assert paid()>=count
          assert 'Wir gehen heute Abend gemeinsam' in line.inner_text() and 'weiter spazieren' not in line.inner_text(),line.inner_text();seek(11.25);assert 'weiter' in line.inner_text(),line.inner_text();seek(12.3);assert 'spazieren.' in line.inner_text(),line.inner_text()
          count=paid();mode.press('Home');seek(8.5);mode.press('End');active(True);assert paid()==count and 'weiter spazieren' not in line.inner_text();print('PASS multi-cue trailing duplicate veto through Chromium and durable cache',flush=True)

        if sequence_only:
          sequence_regressions();assert not errors,errors;raise SystemExit(0)
        def legacy_v4_regressions():
          for verified in (True,False):
            vid='fixtureV4Verified' if verified else 'fixtureV4Unverified'
            url='https://www.youtube.com/watch?v='+vid
            def load():
              page.goto(url);page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
              if not verified:page.evaluate("p.getAudioTrack=()=>({languageCode:'de'})")
              page.evaluate("vid=>fetch('/api/timedtext?v='+vid+'&lang=de&fmt=json3')",vid)
              page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");seek(1.4)
            def choose():
              mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Smart Merge active')||document.querySelector('.sm-merge-note').textContent.includes('Cached Smart Merge reused')",timeout=15000)
            load();before=paid();choose();assert paid()==before+1
            page.wait_for_function('window.fixtureCacheKeys!==null');keys=page.evaluate('window.fixtureCacheKeys');assert keys['pair'] is verified
            for _ in range(60):
              saved=worker.evaluate("chrome.storage.local.get('subtitleMineSmartMergeCacheV1').then(x=>x.subtitleMineSmartMergeCacheV1)")
              if saved and any(e['key']==keys['current'] for e in saved['entries']):break
              page.wait_for_timeout(100)
            else:raise AssertionError('Fresh result not cached')
            entry=next(e for e in saved['entries'] if e['key']==keys['current'])
            def seed(entries):
              worker.evaluate("""async entries=>{const k='subtitleMineSmartMergeCacheV1',bucket=(await chrome.storage.local.get(k))[k];bucket.entries=entries;await chrome.storage.local.set({[k]:bucket})}""",entries)
            def edited(key,text):
              e=json.loads(json.dumps(entry));e['key']=key;q=e['result']['rows'][0];q['review']={'primary':{'text':q['text'],'words':q['words']},'support':'','proposal':'','reason':'Previous deliberate comparison','resolved':True};q['text']=text;q['words']=None;return e
            v4=edited(keys['v4'],'Mein gespeicherter Satz.');v2=edited(keys['v2'],'Ein alter Vergleich.');v5=edited(keys['v5'],'Mein neuer Vergleich.');v6=edited(keys['v6'],'Meine gespeicherte Folge.');v7=edited(keys['current'],'Mein aktueller Vergleich.')
            # This exact v4 entry is the user's reported upgrade regression:
            # matching receipt, source order/hash, context and verified flag,
            # with a deliberate locally saved correction. No v2/v5 fallback.
            seed([v4]);load();before=paid();readAt=worker.evaluate('cacheReads.length');choose();assert paid()==before and 'Mein gespeicherter Satz.' in line.inner_text(),f'v4 cache ignored: paid {before}->{paid()}, text {line.inner_text()}, verified={verified}'
            assert 'earlier conservative result' in status.inner_text();assert worker.evaluate('cacheReads.slice('+str(readAt)+')')==[keys['current'],keys['v6'],keys['v5'],keys['v4']]
            # Preserve the old key and exact edited cue/word anchors; no rewrite
            # under v5 or provider request, including Original -> Merge again.
            reread=worker.evaluate("chrome.storage.local.get('subtitleMineSmartMergeCacheV1').then(x=>x.subtitleMineSmartMergeCacheV1.entries)")
            assert len(reread)==1 and reread[0]['key']==keys['v4'] and reread[0]['result']==v4['result']
            mode.press('Home');assert 'Mein gespeicherter Satz.' not in line.inner_text();choose();assert paid()==before and 'Mein gespeicherter Satz.' in line.inner_text()
            # Exact current, v6, v5, v4, then v2 in descending policy order.
            for entries,text,legacy,lookups in [([v4,v2,v5,v6,v7],'Mein aktueller Vergleich.',False,[keys['current']]),([v4,v2,v5,v6],'Meine gespeicherte Folge.',True,[keys['current'],keys['v6']]),([v6],'Meine gespeicherte Folge.',True,[keys['current'],keys['v6']]),([v4,v2,v5],'Mein neuer Vergleich.',True,[keys['current'],keys['v6'],keys['v5']]),([v5],'Mein neuer Vergleich.',True,[keys['current'],keys['v6'],keys['v5']]),([v2,v4],'Mein gespeicherter Satz.',True,[keys['current'],keys['v6'],keys['v5'],keys['v4']])]:
              seed(entries);load();readAt=worker.evaluate('cacheReads.length');choose();assert paid()==before and text in line.inner_text();assert ('earlier conservative result' in status.inner_text()) is legacy;assert worker.evaluate('cacheReads.slice('+str(readAt)+')')==lookups
            # Invalid v4 cannot hide a valid v2. Storage sanitizes bad rows and
            # age; the receipt must match independently of the exact key.
            invalid=json.loads(json.dumps(v4));invalid['fingerprint']='f'*32
            malformed=json.loads(json.dumps(v4));malformed['result']['rows'][0]['end']=-1
            expired=json.loads(json.dumps(v4));expired['created']=expired['used']=1
            for bad in (invalid,malformed,expired):
              seed([bad,v2]);load();readAt=worker.evaluate('cacheReads.length');choose();assert paid()==before and 'Ein alter Vergleich.' in line.inner_text();assert 'earlier conservative result' in status.inner_text();assert worker.evaluate('cacheReads.slice('+str(readAt)+')')==[keys['current'],keys['v6'],keys['v5'],keys['v4'],keys['v2']]
            # The opposite verifiedPair bit has identical remaining key fields
            # but is not the same receipt. Never scan for a nearby old entry.
            seed([edited(keys['otherPair'],'Falscher Beleg.')]);load();readAt=worker.evaluate('cacheReads.length');choose();assert paid()==before+1 and 'Falscher Beleg.' not in line.inner_text();assert worker.evaluate('cacheReads.slice('+str(readAt)+')')==[keys['current'],keys['v6'],keys['v5'],keys['v4'],keys['v2']]
            # Every field (video/audio/language, exact track keys and content
            # hashes, context, review flag, proof and model) is isolated. Seed
            # only nonmatching entries, within the six-entry storage cap.
            if verified:
              for i in range(0,len(keys['mismatches']),5):
                seed([edited(key,'Falscher Beleg.') for key in keys['mismatches'][i:i+5]])
                load();before=paid();readAt=worker.evaluate('cacheReads.length');choose();assert paid()==before+1 and 'Falscher Beleg.' not in line.inner_text();assert worker.evaluate('cacheReads.slice('+str(readAt)+')')==[keys['current'],keys['v6'],keys['v5'],keys['v4'],keys['v2']]
              # Hold a real service-worker cache hit, then clear in this tab
              # before delivering the old receipt. Never display/repersist it.
              seed([v4]);load();before=paid();worker.evaluate('key=>{fixtureHoldCacheKey=key;fixtureHeldCacheReply=null}',keys['v4']);mode.press('End')
              for _ in range(100):
                if worker.evaluate('!!fixtureHeldCacheReply'):break
                page.wait_for_timeout(30)
              else:raise AssertionError('Expected held old v4 cache hit')
              page.get_by_role('button',name='Change',exact=True).click();page.locator('.sm-merge-context summary').click();page.get_by_role('button',name='Clear cached smart subtitles').click();page.wait_for_function("document.querySelector('.sm-merge-cache-note').textContent.includes('cleared')")
              worker.evaluate('fixtureHoldCacheKey="";fixtureHeldCacheReply();fixtureHeldCacheReply=null')
              page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Smart Merge active')||document.querySelector('.sm-merge-note').classList.contains('sm-error')||document.querySelector('[aria-label=\"CC mode\"]').value==='original'",timeout=15000)
              assert 'Mein gespeicherter Satz.' not in line.inner_text();assert paid()<=before+1
              cleared=worker.evaluate("chrome.storage.local.get('subtitleMineSmartMergeCacheV1').then(x=>x.subtitleMineSmartMergeCacheV1.entries)");assert not cleared
          print('PASS exact v6, v5, v4 and v2 cache precedence, verified true/false, manually saved corrections and source timings retained, invalid old entries fall through, every mismatched receipt rejected and delayed cache clear does not revive old edits',flush=True)
        if v4_only:
          legacy_v4_regressions();assert not errors,errors;raise SystemExit(0)
        def evidence_regressions():
          page.goto('https://www.youtube.com/watch?v=fixtureEvidence');page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixtureEvidence&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");seek(8.4);assert 'Rob Hol ' in line.inner_text();before=paid();readAt=worker.evaluate('cacheReads.length');mode.press('End');active();assert paid()==before+1 and 'Rob Hall ' in line.inner_text();assert not page.get_by_role('button',name='Compare current caption').is_visible();payload=worker.evaluate("nativeCalls.filter(x=>x.type==='smart_merge').at(-1)");assert 'Agreed nearby item' in payload['context'] and 'Rob Hall' in payload['context'] and len(payload['context'])<=1000;assert sum(len(i['primary'])+len(i['support']) for i in payload['items'])+len(payload['context'])<=6000
          keys=worker.evaluate('cacheReads.slice('+str(readAt)+')');assert len(keys)==5 and len(set(keys))==5
          for _ in range(60):
            cached=worker.evaluate("chrome.storage.local.get('subtitleMineSmartMergeCacheV1').then(x=>x.subtitleMineSmartMergeCacheV1)")
            if cached and any(e['key']==keys[0] for e in cached['entries']):break
            page.wait_for_timeout(100)
          else:raise AssertionError('Contextual result was not cached')
          # Simulate previous policy cache, including explicit manual edit. A
          # new prompt version must never silently reinterpret or rerun it.
          worker.evaluate("""async keys=>{const k='subtitleMineSmartMergeCacheV1',bucket=(await chrome.storage.local.get(k))[k],e=bucket.entries.find(x=>x.key===keys[0]);e.key=keys.at(-1);const r=e.result.rows.find(x=>x.id===2);r.text='Wir treffen Herrn Rob Hol am Seil.';r.words=null;r.review={primary:{text:r.text,words:null},support:'Wir treffen Herrn Rob Hall am Seil.',proposal:'Wir treffen Herrn Rob Hall am Seil.',reason:'Earlier conservative result',resolved:false};const q=e.result.rows.find(x=>x.id===0);q.review={primary:{text:q.text,words:q.words},support:'',proposal:'',reason:'Previous explicit review',resolved:true};q.text='Wir warten gemeinsam.';q.words=null;await chrome.storage.local.set({[k]:bucket})}""",keys)
          page.reload();page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixtureEvidence&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");seek(8.4);mode.press('End');active(True);assert paid()==before+1 and 'Rob Hol ' in line.inner_text() and 'earlier conservative result' in status.inner_text();seek(1.4);assert 'Wir warten gemeinsam.' in line.inner_text();mode.press('Home');assert 'Er wartet hier.' in line.inner_text();mode.press('End');active(True);assert paid()==before+1 and 'Wir warten gemeinsam.' in line.inner_text()
          # Explicit local cache clear permits fresh policy application; no
          # automatic spend just because the implementation was upgraded.
          page.get_by_role('button',name='Change',exact=True).click();page.locator('.sm-merge-context summary').click();page.get_by_role('button',name='Clear cached smart subtitles').click();page.wait_for_function("document.querySelector('.sm-merge-cache-note').textContent.includes('cleared')");mode.press('Home');seek(8.4);mode.press('End');active();assert paid()==before+2 and 'Rob Hall ' in line.inner_text()
          page.goto('https://www.youtube.com/watch?v=fixtureEvidenceNegative');page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixtureEvidenceNegative&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");seek(8.4);assert 'leben.' in line.inner_text();mode.press('End');active();assert paid()==before+3 and 'leben.' in line.inner_text() and 'kleben' not in line.inner_text();assert 'Agreed nearby item' not in worker.evaluate("nativeCalls.filter(x=>x.type==='smart_merge').at(-1).context");print('PASS contextual exact support renders corroborated fictional name, rejects ordinary false repeat, bounded neighbor context, prior conservative cache/manual edit retained without request; explicit clear enables new policy',flush=True)
          # Verified single-audio proof may be lost without changing the coarse
          # audio key (anonymous sole group becomes explicit, spoken language
          # still unknown). Pending lexical decisions must not install then.
          page.goto('https://www.youtube.com/watch?v=fixtureEvidenceProof');page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("""()=>{window.proofLost=false;const original=p.getPlayerResponse;p.getAudioTrack=()=>({id:'opaque-audio-id'});p.getAvailableAudioTracks=()=>[];p.getPlayerResponse=()=>{const r=original(),list=r.captions.playerCaptionsTracklistRenderer;list.audioTracks=[proofLost?{audioTrackId:'opaque-audio-id',captionTrackIndices:[0,1]}:{captionTrackIndices:[0,1]}];return r};fetch('/api/timedtext?v=fixtureEvidenceProof&lang=de&fmt=json3')}""");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");seek(8.4);assert 'Rob Hol ' in line.inner_text();count=paid();worker.evaluate('nativeDelay=900');mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('AI-assisted merge')")
          for _ in range(50):
            if paid()==count+1:break
            page.wait_for_timeout(40)
          else:raise AssertionError('Expected one in-flight fixture call')
          page.evaluate('proofLost=true');page.wait_for_function("document.querySelector('[aria-label=\"CC mode\"]').value==='original'",timeout=5000);assert paid()==count+1 and 'Rob Hol ' in line.inner_text();worker.evaluate('nativeDelay=350');print('PASS verified-audio receipt loss with stable coarse audio identity rejects pending lexical result',flush=True)
        def revision_evidence_regressions():
          for suffix,param in [('Revision','revision'),('Token','signature')]:
            vid='fixtureEvidence'+suffix
            page.goto('https://www.youtube.com/watch?v='+vid);page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
            page.evaluate("""([vid,param])=>{window.catalogVersion='A';const old=p.getPlayerResponse;p.getPlayerResponse=()=>{const r=old();r.captions.playerCaptionsTracklistRenderer.captionTracks[1].baseUrl+='&'+param+'='+catalogVersion;return r};fetch('/api/timedtext?v='+vid+'&lang=de&fmt=json3')}""",[vid,param])
            page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");seek(8.4);assert 'Rob Hol ' in line.inner_text();count=paid();worker.evaluate('nativeDelay=900');mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('AI-assisted merge')")
            for _ in range(50):
              if paid()==count+1:break
              page.wait_for_timeout(40)
            assert paid()==count+1;page.evaluate("catalogVersion='B'")
            page.wait_for_timeout(1200)
            assert mode.input_value()=='original' and 'Rob Hol ' in line.inner_text(), (suffix,mode.input_value(),line.inner_text())
            assert paid()==count+1
            worker.evaluate('nativeDelay=350')
            # No stale result or checkpoint from the cancelled revision. New
            # explicit selection is required even for an opaque token change.
            mode.press('End');page.wait_for_timeout(1200)
            if suffix=='Token':
              active();assert paid()==count+2 and 'Rob Hall ' in line.inner_text()
              # An already finished result is reusable by byte hash across an
              # explicit fresh retrieval after an opaque authentication change.
              page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('saved locally')")
              page.evaluate("catalogVersion='C'")
              page.wait_for_function("document.querySelector('[aria-label=\"CC mode\"]').value==='original'",timeout=5000)
              assert 'Rob Hol ' in line.inner_text() and paid()==count+2
              mode.press('End');active(True);assert paid()==count+2 and 'Rob Hall ' in line.inner_text()
            else:assert paid()==count+1 and 'Rob Hol ' in line.inner_text()
          page.goto('https://www.youtube.com/watch?v=fixtureEvidenceDense');page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixtureEvidenceDense&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");seek(8.4);assert 'Rob Hol ' in line.inner_text();count=paid();mode.press('End');active();assert paid()==count+1 and 'Rob Hol ' in line.inner_text();assert 'Agreed nearby item' not in worker.evaluate("nativeCalls.filter(x=>x.type==='smart_merge').at(-1).context")
          print('PASS same-key exact revision and opaque token change discard pending results; dense time-window contradiction retained',flush=True)
        if '--review-evidence-only' in sys.argv:
          revision_evidence_regressions();assert not errors,errors;raise SystemExit(0)
        if evidence_only:
          evidence_regressions();assert not errors,errors;raise SystemExit(0)
        def source_priority_regressions():
          page.goto('https://www.youtube.com/watch?v=fixture16');page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixture16&lang=de&kind=asr&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");seek(12.4);assert 'Lieblingsessen' in line.inner_text();before=paid();mode.press('End');active();assert paid()==before+1;seek(13.8);assert 'Lieblingsessen' in line.inner_text() and 'Lieblingsmesser' not in line.inner_text()
          page.get_by_role('button',name='Change',exact=True).click();a=page.get_by_role('combobox',name='Primary track');b=page.get_by_role('combobox',name='Supporting track');assert a.locator('option:checked').inner_text()=='German (auto-generated)' and b.locator('option:checked').inner_text()=='German (Germany)'
          for _ in range(60):
            cached=worker.evaluate("chrome.storage.local.get('subtitleMineSmartMergeCacheV1').then(x=>x.subtitleMineSmartMergeCacheV1)")
            if cached and any(len(e['result']['rows'])==1206 for e in cached['entries']):break
            page.wait_for_timeout(100)
          else:raise AssertionError('The 1206-cue reference was not preserved')
          # Sequence ownership exposes the candidate in either source order,
          # but the shorter exact alternative is not automatically substituted
          # over the complete reference despite a mock support decision.
          # With reversed precedence the strictly bracketed expansion is sent
          # once to the mock native reviewer and keeps exact supporting timing.
          a.press('Home');a.press('ArrowDown');b.press('Home');b.press('ArrowDown');b.press('ArrowDown');active();assert paid()==before+2;seek(12.4);assert 'Lieblingsessen' in line.inner_text() and 'Lieblingsmesser' not in line.inner_text()
          request=worker.evaluate("nativeCalls.filter(x=>x.type==='smart_merge').at(-1)");assert request['items']==[{'id':3,'primary':'Mein Lieblingsmesser.','support':'Ah, Nudeln, mein Lieblingsessen.'}];assert 'Agreed nearby item 3' in request['context']
          for _ in range(60):
            cached=worker.evaluate("chrome.storage.local.get('subtitleMineSmartMergeCacheV1').then(x=>x.subtitleMineSmartMergeCacheV1)")
            if cached and any(len(e['result']['rows'])==688 for e in cached['entries']):break
            page.wait_for_timeout(100)
          else:raise AssertionError('The corrected pair was not cached')
          corrected=next(e['result']['rows'][3] for e in cached['entries'] if len(e['result']['rows'])==688);assert corrected['start']==12 and corrected['end']==13.5 and corrected['text']=='Ah, Nudeln, mein Lieblingsessen.'
          with page.expect_download() as export:page.get_by_role('button',name='Download SRT',exact=True).click()
          exported=export.value.path().read_bytes().decode('utf-8');assert export.value.suggested_filename.endswith('smart-merge.srt')
          assert '00:00:12,000 --> 00:00:13,500\r\nAh, Nudeln, mein Lieblingsessen.' in exported and '\r\nMein Lieblingsmesser.\r\n' not in exported and len(exported.strip().split('\r\n\r\n'))==688 and paid()==before+2
          mode.press('Home');assert 'Lieblingsessen' in line.inner_text();mode.press('End');active(True);assert paid()==before+2;assert 'Lieblingsessen' in line.inner_text()
          # Previously cached edge gap from an identical ordered source pair:
          # project out only obsolete supporting ID when reusing; no paid call.
          worker.evaluate("""async()=>{const k='subtitleMineSmartMergeCacheV1',bucket=(await chrome.storage.local.get(k))[k],e=bucket.entries.find(x=>x.result.rows.length===1206);e.result.rows.push({id:1209,start:13.6,end:14.5,text:'Mein Lieblingsmesser.',words:null,review:null});e.result.rows.sort((a,b)=>a.start-b.start||a.id-b.id);await chrome.storage.local.set({[k]:bucket})}""")
          page.reload();page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixture16&lang=de&kind=asr&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");assert mode.input_value()=='original';seek(14.1);assert 'Lieblingsessen' in line.inner_text();mode.press('End');active(True);assert paid()==before+2 and 'Lieblingsessen' in line.inner_text() and 'Lieblingsmesser' not in line.inner_text();mode.press('Home');assert 'Lieblingsessen' in line.inner_text();print('PASS verified original ASR 1206 cues preserved over 688 manual; both source roles reviewed; reversed primary corrected by exact mock support choice with observed support timing, ordered cache reused and legacy bad gap filtered without model calls',flush=True)
        if source_priority_only:
          source_priority_regressions();assert not errors,errors;raise SystemExit(0)
        def review_load_regressions():
          page.goto('https://www.youtube.com/watch?v=fixture15');page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixture15&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");seek(1.2)
          worker.evaluate("nativeDelay=25;nativeFailure='';nativeFailureAt=0");before=paid();mode.press('End');active();assert paid()==before+12;assert 'A fictional line 0.' in line.inner_text();assert not page.get_by_role('button',name='Compare current caption').is_visible();assert page.get_by_role('combobox',name='Uncertain caption').count()==0
          for _ in range(60):
            cached=worker.evaluate("chrome.storage.local.get('subtitleMineSmartMergeCacheV1').then(x=>x.subtitleMineSmartMergeCacheV1)")
            if cached and any(len(e['result']['rows'])==1802 for e in cached['entries']):break
            page.wait_for_timeout(100)
          else:raise AssertionError('Long-video cache did not persist')
          # Simulate the old implementation's successfully paid result. Inject
          # the obsolete no-alternative reviews into this isolated fixture only,
          # retaining one prior explicit manual edit. No new provider work.
          worker.evaluate("""async()=>{const k='subtitleMineSmartMergeCacheV1',bucket=(await chrome.storage.local.get(k))[k],e=bucket.entries.find(x=>x.result.rows.length===1802);for(let i=0;i<629;i++){const r=e.result.rows[i*2];r.review={primary:{text:r.text,words:r.words},support:'',proposal:'',reason:'Supporting text spans several primary chunks; boundaries are ambiguous. Keep the original or edit after listening.',resolved:false}}const r=e.result.rows[1];r.review={primary:{text:r.text,words:r.words},support:'',proposal:'',reason:'User review',resolved:true};r.text='Manually saved line.';r.words=null;await chrome.storage.local.set({[k]:bucket})}""")
          page.reload();page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixture15&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");assert mode.input_value()=='original';seek(2.2);assert 'Continue now.' in line.inner_text();mode.press('End');active(True);assert paid()==before+12;assert 'Manually saved line.' in line.inner_text();assert not page.get_by_role('button',name='Compare current caption').is_visible();assert page.get_by_role('combobox',name='Uncertain caption').count()==0
          counts=worker.evaluate("chrome.storage.local.get('subtitleMineSmartMergeCacheV1').then(x=>{const rows=x.subtitleMineSmartMergeCacheV1.entries.find(e=>e.result.rows.length===1802).result.rows;return [rows.length,rows.filter(r=>r.review?.reason.startsWith('Supporting text spans')).length,rows.filter(r=>r.review?.resolved).length]})");assert counts==[1802,0,1],counts
          mode.press('Home');assert 'Continue now.' in line.inner_text();assert paid()==before+12;print('PASS long video: 1802 rendered cues, 629 obsolete reviews eliminated on cached reload, prior edit preserved, Original reverts, 12 new fixture batches then zero additional requests',flush=True)
        if review_load_only:
          review_load_regressions();assert not errors,errors;raise SystemExit(0)
        def native_regressions():
          global native_hold,native_fail
          def prepare(video,unverified_initial=False):
            page.goto('https://www.youtube.com/watch?v='+video);page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
            page.evaluate("""()=>{const id=new URL(location.href).searchParams.get('v');window.activeAudio='opaque-audio-id';window.nativeSelections=[];window.captionChoice={languageCode:'de-DE',kind:'',vss_id:'.de-DE',id:'original-native-option'};const tracks=[{vssId:'a.de',languageCode:'de',kind:'asr',name:{simpleText:'German (auto-generated)'},baseUrl:location.origin+'/api/timedtext?v='+id+'&lang=de&kind=asr&signature=fixture'},{vssId:'.de-DE',languageCode:'de-DE',name:{simpleText:'German (Germany)'},baseUrl:location.origin+'/api/timedtext?v='+id+'&lang=de-DE&signature=fixture'}];p.getAudioTrack=()=>({id:activeAudio});p.getAvailableAudioTracks=()=>[];p.getPlayerResponse=()=>({videoDetails:{videoId:id,title:'Synthetic private caption access'},captions:{playerCaptionsTracklistRenderer:{captionTracks:tracks,audioTracks:[{captionTrackIndices:[1,0]}]}}});p.getOptions=()=>['track','tracklist','reload'];p.getOption=(module,option)=>option==='track'?captionChoice:[];const read=()=>{const t=tracks.find(t=>t.languageCode===captionChoice.languageCode&&(t.kind||'')===(captionChoice.kind||''));if(t)void fetch(t.baseUrl+'&fmt=json3&c=WEB&cbr=Chrome&cbrver=1&cos=Windows&cosver=1&cplatform=DESKTOP&cplayer=UNIPLAYER&cver=1&pot=fixture-proof&potc=1&xobt=1&xorb=1&xovt=1')};p.setOption=(module,option,value)=>{if(option==='track'){captionChoice={...value};nativeSelections.push([captionChoice.languageCode,captionChoice.kind||'',captionChoice.id||''])}else if(option==='reload'){nativeSelections.push(['reload']);}else return;read()};if(id==='fixture12')activeAudio='';read()}""")
            page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");seek(1.2);assert 'im Tal.' in line.inner_text();
            if unverified_initial:page.evaluate("activeAudio='opaque-audio-id'")
          # Auto fallback serially asks native player for supporting track and
          # restores exact original option, without letting temporary text overwrite panel.
          prepare('fixture9');before=paid();native_hold=True;mode.press('End')
          for _ in range(100):
            if held_native:break
            page.wait_for_timeout(40)
          assert held_native, 'Native player was not asked to acquire the empty track'
          assert paid()==before and 'im Tal.' in line.inner_text();assert page.evaluate("p.getOption('captions','track').kind")=='asr';assert page.evaluate('v.paused&&Math.abs(v.currentTime-1.2)<.04')
          native_hold=False;r,rows=held_native.pop();r.fulfill(status=200,content_type='application/json',body=json.dumps(track(rows)));active();assert paid()==before+1;assert page.evaluate("p.getOption('captions','track').id")=='original-native-option';assert page.evaluate('nativeSelections')==[['de','asr',''],['de-DE','','original-native-option']];assert page.evaluate('v.paused&&Math.abs(v.currentTime-1.2)<.04');assert 'im Tal.' in line.inner_text();mode.press('Home');assert 'im Tal.' in line.inner_text()
          # No paid send if native acquisition returns empty, and original is restored.
          prepare('fixture10');before=paid();native_fail=True;mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('support: track_empty')",timeout=18000);native_fail=False;assert paid()==before;assert page.evaluate("p.getOption('captions','track').id")=='original-native-option';assert 'im Tal.' in line.inner_text()
          # Audio replacement while supporting native response is held must
          # invalidate consent and not restore captions onto the new audio.
          prepare('fixture11');before=paid();native_hold=True;mode.press('End')
          for _ in range(100):
            if held_native:break
            page.wait_for_timeout(40)
          assert held_native;page.evaluate("activeAudio='different-audio-id'");page.wait_for_function("document.querySelector('[aria-label=\"CC mode\"]').value==='original'",timeout=5000);native_hold=False;r,rows=held_native.pop();r.fulfill(status=200,content_type='application/json',body=json.dumps(track(rows)));page.wait_for_timeout(300);assert paid()==before;assert page.evaluate('nativeSelections')==[['de','asr','']]
          # Primary already selected but not previously verified: native reload
          # obtains fresh primary, then second track, with one final restore.
          prepare('fixture12',True);before=paid();mode.press('End');active();assert paid()==before+1;assert page.evaluate('nativeSelections')==[['reload'],['de','asr',''],['de-DE','','original-native-option']];assert page.evaluate('v.paused&&Math.abs(v.currentTime-1.2)<.04');mode.press('Home')
          # A user intentionally selecting their own original native option
          # during a delayed auto request must never be overwritten by restore.
          prepare('fixture13');before=paid();native_hold=True;mode.press('End')
          for _ in range(100):
            if held_native:break
            page.wait_for_timeout(40)
          assert held_native;page.evaluate("p.setOption('captions','track',{languageCode:'de-DE',kind:'',vss_id:'.de-DE',id:'user-chosen'})");page.wait_for_timeout(200);native_hold=False;r,rows=held_native.pop();r.fulfill(status=200,content_type='application/json',body=json.dumps(track(rows)));page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('support: track_empty')||document.querySelector('[aria-label=\"CC mode\"]').value==='original'",timeout=12000);assert paid()==before;assert page.evaluate("p.getOption('captions','track').id")=='user-chosen'
          # User changes CC during advertised read, before fallback begins;
          # do not overwrite that new selection. Simulate current-track UI
          # switch without a network response yet, then release the empty read.
          prepare('fixture14');before=paid();native_hold=True;mode.press('End')
          for _ in range(100):
            if held_native:break
            page.wait_for_timeout(40)
          assert held_native;page.evaluate("captionChoice={languageCode:'de',kind:'asr',vss_id:'a.de',id:'user-already-changed'}");native_hold=False;r,rows=held_native.pop();r.fulfill(status=200,content_type='application/json',body='');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('support: track_empty')");assert paid()==before;assert page.evaluate('nativeSelections')==[];assert page.evaluate("p.getOption('captions','track').id")=='user-already-changed'
          print('PASS native 200-empty fallback -> authenticated player acquisition, exact restoration, no paid on empty/changed audio',flush=True)
        if native_only:
          native_regressions();assert not errors,errors;raise SystemExit(0)
        def review_regressions():
          global hold_merge
          # Request/response provenance, including same-language track switch.
          if review_case in ('both','audio'):
            page.goto('https://www.youtube.com/watch?v=fixture7');page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
            page.evaluate("""window.stream='A';p.getAudioTrack=()=>({id:'de.'+stream,languageCode:'de'});p.getAvailableAudioTracks=()=>[{id:'de.A'},{id:'de.B'}];p.getPlayerResponse=()=>{const id='fixture7';return {videoDetails:{videoId:id,title:'Synthetic dual audio'},captions:{playerCaptionsTracklistRenderer:{audioTracks:[{audioTrackId:'de.'+stream,captionTrackIndices:[0,1]}],captionTracks:[{vssId:'.de',languageCode:'de',name:{simpleText:'German'},baseUrl:location.origin+'/api/timedtext?v='+id+'&lang=de&stream='+stream},{vssId:'a.de',languageCode:'de',kind:'asr',name:{simpleText:'German auto'},baseUrl:location.origin+'/api/timedtext?v='+id+'&lang=de&kind=asr&stream='+stream}]}}}};fetch('/api/timedtext?v=fixture7&lang=de&stream=A&fmt=json3')""")
            page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");before=paid();page.evaluate("stream='B'");mode.press('End');active();items=worker.evaluate("nativeCalls.filter(x=>x.type==='smart_merge').at(-1).items");print('Same-language switch payload primary:',items[0]['primary'],flush=True);assert items[0]['primary']=='Original B caption.';assert paid()==before+1
            # A request configured under A and dispatched under B must not
            # inherit B provenance just because the coarse URL key collides.
            mode.press('Home');page.evaluate("stream='A';window.staleXHR=new XMLHttpRequest();staleXHR.open('GET','/api/timedtext?v=fixture7&lang=de&stream=A&fmt=json3');stream='B';staleXHR.send()")
            page.wait_for_function("staleXHR.readyState===4")
            page.wait_for_timeout(300);before=paid();beforeSource=len(requests);mode.press('End');active(True)
            assert any('stream=B' in u and 'kind=asr' not in u for u in requests[beforeSource:]);assert paid()==before
            # Delayed old response dispatched on A resolves under B. It must not
            # inherit B provenance, even if exact advertised keys match.
            mode.press('Home');page.evaluate("stream='A';void fetch('/api/timedtext?v=fixture7&lang=de&stream=A&hold=1&fmt=json3')");page.wait_for_function('true');
            for _ in range(60):
              if held_merge:break
              page.wait_for_timeout(30)
            assert held_merge;page.evaluate("stream='B'");r,rows=held_merge.pop();r.fulfill(status=200,content_type='application/json',body=json.dumps(track(rows)));page.wait_for_timeout(300);before=paid();beforeSource=len(requests);mode.press('End');active(True);assert any('stream=B' in u and 'kind=asr' not in u for u in requests[beforeSource:]);assert paid()==before # exact B cache reused only after fresh B track read
          # Clearing while a track download is pending must prevent a later
          # checkpoint from resurrecting successfully paid earlier batches.
          if review_case in ('both','cache'):
            page.goto('https://www.youtube.com/watch?v=fixture8');page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixture8&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3")
            for cross_tab in (False,True):
              hold_merge=True;before=paid();worker.evaluate(f"nativeFailure='invalid_merge';nativeFailureAt={before+2};nativeDelay=250");mode.press('End')
              for _ in range(60):
                if held_merge:break
                page.wait_for_timeout(40)
              assert held_merge
              if cross_tab:
                # Real extension storage clear operation from the background;
                # equivalent to another tab requesting clear and triggers onChanged.
                worker.evaluate('durableMerge.clear()');page.wait_for_timeout(150)
              else:
                page.get_by_role('button',name='Change',exact=True).click();page.locator('.sm-merge-context summary').click();page.get_by_role('button',name='Clear cached smart subtitles').click();page.wait_for_function("document.querySelector('.sm-merge-cache-note').textContent.includes('cleared')")
              hold_merge=False;r,rows=held_merge.pop();r.fulfill(status=200,content_type='application/json',body=json.dumps(track(rows)));page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('AI review: invalid_merge')");assert paid()==before+2
              worker.evaluate("nativeFailure='';nativeFailureAt=0");page.get_by_role('button',name='Retry',exact=True).click();page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('stale_progress')");assert paid()==before+2 and mode.input_value()=='original' # accepted work must not be re-bought through Retry even after an explicit earlier clear
              mode.press('End');active();print('Clear during read, explicit fresh activation total paid mock requests:',paid()-before,'cross-tab:',cross_tab,flush=True);assert paid()==before+5
              mode.press('Home');worker.evaluate('durableMerge.clear()');page.wait_for_timeout(200)
        if review_only:
          review_regressions();assert not errors,errors;print('PASS focused Smart Merge review regressions');raise SystemExit(0)
        def catalog_revision_regressions():
          global hold_catalog
          worker.evaluate("nativeDelay=2500;nativeFailure='';nativeFailureAt=0")
          # Same active audio, vssId, language, name and index, but support track ID
          # changes while one already-admitted native request is pending.
          page.goto('https://www.youtube.com/watch?v=fixtureAuditIdentity');page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
          page.evaluate("""()=>{window.catalogVersion='A';const old=p.getPlayerResponse;p.getPlayerResponse=()=>{const r=old();r.captions.playerCaptionsTracklistRenderer.captionTracks[1].baseUrl+='&id='+catalogVersion;return r};fetch('/api/timedtext?v=fixtureAuditIdentity&lang=de&fmt=json3')}""")
          page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");seek(12.2);before=paid();mode.press('End')
          for _ in range(120):
            if paid()>before:break
            page.wait_for_timeout(30)
          assert paid()==before+1;page.evaluate("catalogVersion='B'");page.wait_for_function("document.querySelector('[aria-label=\"CC mode\"]').value==='original'",timeout=15000);assert paid()==before+1;assert 'gelerent' in line.inner_text()
          # MAIN's full advertised binding permits a legitimate observed response
          # without another network read, but revised primary must be reacquired.
          worker.evaluate('nativeDelay=100');page.goto('https://www.youtube.com/watch?v=fixtureAuditRevision');page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
          page.evaluate("""()=>{window.captionRevision='A';const old=p.getPlayerResponse;p.getPlayerResponse=()=>{const r=old();r.captions.playerCaptionsTracklistRenderer.captionTracks[0].baseUrl+='&revision='+captionRevision;return r};fetch('/api/timedtext?v=fixtureAuditRevision&lang=de&fmt=json3&revision=A')}""")
          page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");seek(16.2);assert 'Frau Winterfeld' in line.inner_text();count=len(requests);mode.press('End');active();assert not any('revision=A' in u for u in requests[count:]);mode.press('Home');page.evaluate("captionRevision='B'");count=len(requests);mode.press('End');active();assert any('revision=B' in u for u in requests[count:]);assert 'New current original caption.' in line.inner_text()
          # Direct supporting response captured under A completes after same-key
          # B replaces the catalog. Never forward the stale bytes or send to AI.
          page.goto('https://www.youtube.com/watch?v=fixtureAuditDelayed');page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
          page.evaluate("""()=>{window.catalogVersion='A';const old=p.getPlayerResponse;p.getPlayerResponse=()=>{const r=old();r.captions.playerCaptionsTracklistRenderer.captionTracks[1].baseUrl+='&id='+catalogVersion;return r};fetch('/api/timedtext?v=fixtureAuditDelayed&lang=de&fmt=json3')}""")
          page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&v.readyState>=3");seek(12.2);hold_catalog=True;before=paid();mode.press('End')
          for _ in range(120):
            if held_catalog:break
            page.wait_for_timeout(30)
          assert held_catalog and paid()==before;page.evaluate("catalogVersion='B'");hold_catalog=False;r,rows=held_catalog.pop();r.fulfill(status=200,content_type='application/json',body=json.dumps(track(rows)));page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('support: track_unavailable')",timeout=15000);assert paid()==before;assert 'gelerent' in line.inner_text()
          print('PASS same-key catalog identity change during AI, exact observed-response reuse versus revised primary, delayed direct response rejected before any paid send',flush=True)
        if catalog_only:
          catalog_revision_regressions();assert not errors,errors;raise SystemExit(0)
        seek(12.2);assert 'gelerent' in line.inner_text();assert mode.input_value()=='original' and paid()==0
        mode.select_option('merge');page.wait_for_timeout(300);assert mode.input_value()=='original' and paid()==0
        translation=page.get_by_role('combobox',name='Translation',exact=True);translation.press('Home');translation.press('ArrowDown');translation.press('ArrowDown');page.wait_for_function("document.querySelector('.sm-translation-text').textContent.includes('Loading site translation')");
        for _ in range(40):
          if held_routes:break
          page.wait_for_timeout(50)
        assert len(held_routes)==1
        beforeOriginal=len(requests);mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('AI-assisted merge')",timeout=5000);assert not any('/api/timedtext?' in u and 'kind=asr' not in u and 'tlang=' not in u for u in requests[beforeOriginal:]);assert 'gelerent' in line.inner_text();active();assert 'gelerent' in line.inner_text();assert paid()==1;assert 'No matching site translation' in page.locator('.sm-translation-text').inner_text()
        held_routes[0].fulfill(status=200,content_type='application/json',body=json.dumps(track([(12000,13500,'We learned a lot.')])));page.wait_for_timeout(150)
        seek(7.5);assert line.inner_text()=='Bring die Karte mit.'
        seek(14.2);assert 'Nordtor' in line.inner_text();assert not page.get_by_role('button',name='Compare current caption').is_visible();page.get_by_role('button',name='Change',exact=True).click();page.locator('.sm-merge-context summary').click();page.get_by_role('button',name='Compare current caption').click();page.set_viewport_size({'width':390,'height':844});assert page.locator('#subtitle-mine-bar').evaluate('e=>e.scrollWidth<=e.clientWidth+1');page.screenshot(path=str(root/'build'/'smart-merge-mobile.png'));page.set_viewport_size({'width':1280,'height':900});assert page.get_by_role('combobox',name='Uncertain caption').count()==0;page.get_by_role('button',name='Replay region').click();page.wait_for_function("actions.some(a=>a[0]==='seek'&&a[1]===14)");page.evaluate("v.pause()");page.get_by_role('button',name='Supporting: Wir kommen am Osttor.').click();page.get_by_role('button',name='Accept selected or edited').click();assert 'Osttor' in line.inner_text()
        mode.press('Home');assert 'Nordtor' in line.inner_text();seek(12.2);page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='We learned a lot.'");assert len(held_routes)==1;translation.press('Home');seek(14.2);mode.press('End');active(True);assert paid()==1 and 'Osttor' in line.inner_text()
        # Durable cache preserves explicit review choices after a real reload;
        # Original remains the initial mode and no paid request occurs until
        # explicit selection (a valid saved result then needs only fingerprint).
        for _ in range(50):
          cached=worker.evaluate("chrome.storage.local.get('subtitleMineSmartMergeCacheV1').then(x=>x.subtitleMineSmartMergeCacheV1)")
          if cached and any(r.get('review',{}).get('resolved') if isinstance(r.get('review'),dict) else False for e in cached['entries'] for r in e['result']['rows']):break
          page.wait_for_timeout(100)
        else:raise AssertionError('Durable review choice not saved')
        assert set(cached)=={'version','clearToken','entries'} and all(set(e)=={'key','fingerprint','created','used','result'} for e in cached['entries'])
        assert 'Fictional Eibenwald' not in json.dumps(cached) and 'baseUrl' not in json.dumps(cached)
        page.reload();page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixture1&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&document.querySelector('video').readyState>=3");assert mode.input_value()=='original' and paid()==1
        seek(14.2);assert 'Nordtor' in line.inner_text();mode.press('End');active(True);assert paid()==1 and 'Osttor' in line.inner_text()
        # Model fingerprint and supporting text content independently invalidate cache.
        mode.press('Home');worker.evaluate("fingerprint='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'");mode.press('End');active();assert paid()==2
        mode.press('Home');version=1;mode.press('End');active();assert paid()==3
        # Native YouTube seek remains in the existing player controller.
        seek(12.5);page.get_by_role('button',name='Replay subtitle').click();page.wait_for_function("actions.some(a=>a[0]==='seek')");assert page.evaluate("actions.filter(a=>a[0]==='seek').at(-1)")==['seek',12,True]
        # Duplicate selection causes no paid send, even after a source change.
        page.get_by_role('button',name='Change',exact=True).click();a=page.get_by_role('combobox',name='Primary track');b=page.get_by_role('combobox',name='Supporting track');b.press('Home');b.press('ArrowDown');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('different subtitle')");assert paid()==3
        # Explicit upload substitution real SRT parsing (no provider upload file bytes).
        with page.expect_file_chooser() as uploaded:page.get_by_role('button',name='Upload support',exact=True).click()
        uploaded.value.set_files({'name':'test.srt','mimeType':'text/plain','buffer':b'1\n00:00:12,000 --> 00:00:13,500\nWir haben viel gelernt.\n'});active();assert paid()==4
        # Late paid response after audio switch is ignored, and mode resets.
        page.get_by_role('button',name='Change',exact=True).click();page.locator('.sm-merge-context summary').click();worker.evaluate('nativeDelay=2500');page.get_by_role('textbox',name='Video glossary').fill('Current video glossary');page.get_by_role('textbox',name='Video glossary').press('Tab');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('AI-assisted merge')");page.evaluate("audio='en'");page.wait_for_function("document.querySelector('[aria-label=\"CC mode\"]').value==='original'",timeout=5000);page.wait_for_timeout(2700);assert paid()==5 and mode.input_value()=='original'
        # No unrequested sends on SPA route change; explicit mode selection required.
        page.evaluate("history.pushState({},'', '/watch?v=fixture2');document.dispatchEvent(new Event('yt-navigate-finish'));audio='de';fetch('/api/timedtext?v=fixture2&lang=de&fmt=json3')");page.wait_for_timeout(700);assert paid()==5 and mode.input_value()=='original'
        # Multi-batch fixture: route changes after batch 1 was admitted; no later paid batch.
        mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('AI-assisted merge 1/3')",timeout=5000)
        page.evaluate("history.pushState({},'', '/watch?v=fixture3');document.dispatchEvent(new Event('yt-navigate-finish'));fetch('/api/timedtext?v=fixture3&lang=de&fmt=json3')");page.wait_for_timeout(2700);assert paid()==6 and mode.input_value()=='original'
        # Only one advertised track: no implicit single-track spend until explicitly selected.
        page.evaluate("const old=p.getPlayerResponse;p.getPlayerResponse=()=>{const r=old();r.captions.playerCaptionsTracklistRenderer.captionTracks=r.captions.playerCaptionsTracklistRenderer.captionTracks.slice(0,1);return r}")
        worker.evaluate("nativeDelay=350;singleCorrection=true");mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Choose two tracks')");assert paid()==6
        page.get_by_role('combobox',name='Supporting track').press('End');active();assert paid()==7
        seek(12.2);assert 'gelerent' in line.inner_text();page.get_by_role('button',name='Change',exact=True).click();page.locator('.sm-merge-context summary').click();page.get_by_role('button',name='Compare current caption').click();page.get_by_role('textbox',name='Edit merged caption').fill('Wir haben viel gelernt.');page.get_by_role('button',name='Accept selected or edited').click();assert 'gelernt' in line.inner_text()
        mode.press('Home');mode.press('End');active(True);assert paid()==7 and 'gelernt' in line.inner_text()
        # Latest-only while a paid request is still in flight: wait for it,
        # discard its late response and process only the newer context.
        page.get_by_role('button',name='Change',exact=True).click();
        if not page.locator('.sm-merge-context').evaluate('e=>e.open'):page.locator('.sm-merge-context summary').click()
        glossary=page.get_by_role('textbox',name='Video glossary');worker.evaluate('nativeDelay=950');glossary.fill('First new context');glossary.press('Tab');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('AI-assisted merge')");glossary.fill('Latest context');glossary.press('Tab');active();assert paid()==9 and worker.evaluate('maxNativePending')==1
        # Failed provider is explicit; original remains intact.
        page.get_by_role('button',name='Change',exact=True).click();
        if not page.locator('.sm-merge-context').evaluate('e=>e.open'):page.locator('.sm-merge-context summary').click()
        worker.evaluate("nativeFailure='provider_auth'");glossary.fill('Different context to force fresh review');glossary.press('Tab');page.wait_for_function("document.querySelector('.sm-merge-note').classList.contains('sm-error')");assert 'gelerent' in line.inner_text();assert paid()==10;assert 'authorization' in status.inner_text();assert worker.evaluate('maxNativePending')==1
        # Actual Chromium quota pressure: original result and current-tab memory
        # remain usable when durable writes cannot retain another result.
        quota=worker.evaluate("chrome.storage.local.QUOTA_BYTES");assert quota>=5*1024*1024
        worker.evaluate("async()=>{const n=chrome.storage.local.QUOTA_BYTES-await chrome.storage.local.getBytesInUse(null)-48000;await chrome.storage.local.set({fixtureQuota:'x'.repeat(n)})}")
        worker.evaluate("nativeFailure='';nativeDelay=350");glossary.fill('Quota pressure context');glossary.press('Tab');active();page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('session cache only')");assert paid()==11
        mode.press('Home');mode.press('End');active(True);assert paid()==11
        worker.evaluate("chrome.storage.local.remove('fixtureQuota')")
        # Clear during pending merge cannot resurrect the durable entry, even
        # when the response arrives after the explicit deletion.
        page.get_by_role('button',name='Change',exact=True).click();
        if not page.locator('.sm-merge-context').evaluate('e=>e.open'):page.locator('.sm-merge-context summary').click()
        worker.evaluate('nativeDelay=900');glossary.fill('Pending clear context');glossary.press('Tab');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('AI-assisted merge')");page.get_by_role('button',name='Clear cached smart subtitles').click();page.wait_for_function("document.querySelector('.sm-merge-cache-note').textContent.includes('cleared')");active();assert paid()==12;assert worker.evaluate("chrome.storage.local.get('subtitleMineSmartMergeCacheV1').then(x=>x.subtitleMineSmartMergeCacheV1.entries.length)")==0
        mode.press('Home');mode.press('End');active();assert paid()==13
        # Regression: same-language commentary cannot be inferred merely from
        # language. Explicit active audio ID must resolve to caption indices.
        mode.press('Home');page.reload();page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixture3&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&document.querySelector('video').readyState>=3")
        page.evaluate("window.originalResponse=p.getPlayerResponse;p.getPlayerResponse=()=>{const r=originalResponse(),list=r.captions.playerCaptionsTracklistRenderer;list.audioTracks=[{audioTrackId:'de.dialogue',captionTrackIndices:[0,1]},{audioTrackId:'de.commentary',captionTrackIndices:[2]}];list.captionTracks[2]={...list.captionTracks[0],vssId:'commentary',name:{simpleText:'German commentary'},baseUrl:location.origin+'/api/timedtext?v=fixture3&lang=de&name=commentary'};return r};p.getAudioTrack=()=>({id:'de.unknown',languageCode:'de'})")
        prior=len(requests);mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('association could not be verified')");assert paid()==13;assert page.get_by_role('combobox',name='Primary track').locator('option').count()==1;assert len([u for u in requests[prior:] if '/api/timedtext?' in u])==0
        mode.press('Home');page.evaluate("p.getAudioTrack=()=>({id:'de.dialogue',languageCode:'de'})");mode.press('End');active();assert paid()==14;page.get_by_role('button',name='Change',exact=True).click();assert 'commentary' not in page.get_by_role('combobox',name='Primary track').inner_text().lower()
        mode.press('Home');page.evaluate("history.pushState({},'', '/watch?v=fixture4');document.dispatchEvent(new Event('yt-navigate-finish'));p.getPlayerResponse=originalResponse;p.getAudioTrack=()=>({id:'de.1',languageCode:'de'});fetch('/api/timedtext?v=fixture4&lang=de&fmt=json3')");page.wait_for_timeout(600);mode.press('End');active();assert paid()==15
        seek(16.2);assert 'leben.' in line.inner_text() and 'kleben' not in line.inner_text();seek(18.2);assert '5 degrees' in line.inner_text() and '\u2212' in line.inner_text();seek(20.2);assert 'Wir lernen heute.' in line.inner_text();assert not page.get_by_role('button',name='Compare current caption').is_visible()
        if not page.locator('#subtitle-mine-transcript').is_visible():page.get_by_role('button',name='Toggle transcript').click()
        page.get_by_role('searchbox',name='Search transcript').fill('Repeat this phrase.');page.wait_for_function("document.querySelectorAll('.sm-tr-row').length===1");assert page.locator('.sm-tr-row').inner_text().find('Repeat this phrase.')>=0
        # User-reported failure shape: same-language sources with unknown
        # audio metadata, but selected tracks returning an empty/invalid HTTP
        # body or native categorical failure. No paid send for source failures.
        mode.press('Home');page.evaluate("history.pushState({},'', '/watch?v=fixture5');document.dispatchEvent(new Event('yt-navigate-finish'));p.getAudioTrack=()=>undefined;fetch('/api/timedtext?v=fixture5&lang=de&fmt=json3')");page.wait_for_timeout(600);before=paid();beforeSource=len(requests);track_failure='empty';mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('support: track_empty')");assert paid()==before;assert any('/api/timedtext?' in u and 'kind=asr' not in u for u in requests[beforeSource:]) # audio was not verified; fetch fresh
        page.locator('.sm-merge-context summary').click();page.set_viewport_size({'width':390,'height':844});assert page.locator('#subtitle-mine-bar').evaluate('e=>e.scrollWidth<=e.clientWidth+1');assert page.locator('.sm-merge-context').evaluate("e=>{const a=e.querySelector('.sm-merge-review-all').getBoundingClientRect(),b=e.querySelector('.sm-merge-cache-row').getBoundingClientRect();return a.bottom<=b.top&&e.scrollWidth<=e.clientWidth+1}");page.screenshot(path=str(root/'build'/'smart-merge-settings-mobile.png'));page.set_viewport_size({'width':1280,'height':900});page.screenshot(path=str(root/'build'/'smart-merge-settings-wide.png'))
        track_failure='html';page.get_by_role('button',name='Retry',exact=True).click();page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('support: track_format')");assert paid()==before
        track_failure='403';page.get_by_role('button',name='Retry',exact=True).click();page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('support: track_access')");assert paid()==before
        track_failure='';worker.evaluate(f"nativeFailure='invalid_merge';nativeFailureAt={before+2}");page.get_by_role('button',name='Retry',exact=True).click();page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('AI review: invalid_merge')");assert paid()==before+2
        worker.evaluate("nativeFailure='';nativeFailureAt=0");page.get_by_role('button',name='Retry',exact=True).click();active();assert paid()==before+4 # one failed + three different accepted batches; no replay of accepted batch
        # Current-original fallback still verifies the live audio association
        # between paid batches, even when no advertised track was eligible.
        mode.press('Home');page.evaluate("history.pushState({},'', '/watch?v=fixture6');document.dispatchEvent(new Event('yt-navigate-finish'));p.getAudioTrack=()=>({id:audio+'.1',languageCode:audio});audio='de';const original=p.getPlayerResponse;p.getPlayerResponse=()=>{const r=original();r.captions.playerCaptionsTracklistRenderer.captionTracks=[];return r};fetch('/api/timedtext?v=fixture6&lang=de&fmt=json3')");page.wait_for_timeout(600);before=paid();mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Choose two tracks')");worker.evaluate('nativeDelay=1600');page.get_by_role('combobox',name='Supporting track').press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('AI-assisted merge 1/3')");page.evaluate("audio='en'");page.wait_for_function("document.querySelector('[aria-label=\"CC mode\"]').value==='original'",timeout=5000);page.wait_for_timeout(1800);assert paid()==before+1
        review_regressions()
        native_regressions()
        review_load_regressions()
        source_priority_regressions()
        catalog_revision_regressions()
        evidence_regressions()
        sequence_regressions()
        legacy_v4_regressions()
        revision_evidence_regressions()
        assert not errors,errors;assert not any('example.com/api/timedtext' in u or 'tlang=de' in u for u in requests),requests
        print('PASS real Chromium Smart Merge: original pending, advertised two-track fetch, local gap/offset, lexical insertion/deletion and signed facts review, local drift duplicate rejection, verified audio association, supported punctuation correction, durable reviewed cache on reload, real quota fallback and pending clear, model/source cache invalidation, native seek, duplicate and upload validation, audio/SPA stale rejection incl multi-batch, single-track contextual review, latest-only serialized requests, provider failure fallback, original site translation pending/reuse, mobile bounded layout, exact observed-caption reuse, categorized empty/HTML/403 and native errors, successful-batch retry checkpoint, current fallback audio invalidation, zero unrequested native sends')
      finally:ctx.close()
