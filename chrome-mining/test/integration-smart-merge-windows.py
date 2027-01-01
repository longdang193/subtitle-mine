"""Offline combined Chrome -> actual compiled native host -> isolated AI Tools -> loopback provider.
Build the Chrome extension first; pass the matching AI Tools Smart Merge checkout.
Refuses to overwrite any existing Chromium host registration. No real provider or user profile.
"""
import argparse,ctypes,json,os,shutil,subprocess,tempfile,time,winreg
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from threading import Thread
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright
from fixture_settings import open_settings
parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('ai_tools_checkout',type=Path);parser.add_argument('--ahk',type=Path,default=Path(r'C:/Program Files/AutoHotkey/v2/AutoHotkey64.exe'));args=parser.parse_args()
EXT=Path(__file__).resolve().parents[2]/'build'/'chrome-mining';REG=r'Software\Chromium\NativeMessagingHosts\io.vocabularycapture.subtitle_mine';TESTREG=fr'Software\AI-Tools\SubtitleMineMergeTest-{os.getpid()}'
calls=[]
class MockProvider(BaseHTTPRequestHandler):
 def log_message(self,*_):pass
 def do_POST(self):
  body=json.loads(self.rfile.read(int(self.headers['Content-Length'])));prompt=body['messages'][-1]['content'];data=json.loads(prompt.split('\n')[-1]);calls.append((body.get('model'),self.headers.get('Authorization'),data));rows=[({'id':i['id'],'decision':'corrected','text':i['primary'].replace('gelerent','gelernt')} if not i['support'] and 'gelerent' in i['primary'] else {'id':i['id'],'decision':'support' if i['support'] else 'primary','text':i['support'] or i['primary']}) for i in data['items']]
  response=json.dumps({'choices':[{'message':{'content':json.dumps({'items':rows},ensure_ascii=False)},'finish_reason':'stop'}]}).encode();self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(response)));self.end_headers();self.wfile.write(response)
provider=ThreadingHTTPServer(('127.0.0.1',0),MockProvider);Thread(target=provider.serve_forever,daemon=True).start()
find_window=ctypes.windll.user32.FindWindowW;find_window.argtypes=[ctypes.c_wchar_p,ctypes.c_wchar_p];find_window.restype=ctypes.c_void_p
with tempfile.TemporaryDirectory(prefix='sm-combined-') as tmp:
 base=Path(tmp);root=base/'ai-tools';root.mkdir();repo=args.ai_tools_checkout.resolve()
 for filename in ['AI-Tools.ahk','settings.ini.default']:shutil.copyfile(repo/filename,root/filename)
 for folder in ['lib','res','chrome-bridge']:shutil.copytree(repo/folder,root/folder)
 entry=root/'AI-Tools-fixture.ahk';(root/'AI-Tools.ahk').rename(entry)
 unique='AI Tools Vocabulary Capture Bridge v1 fixture '+str(os.getpid());real_key=r'HKCU\Software\Google\Chrome\NativeMessagingHosts\io.vocabularycapture.subtitle_mine'
 for file in [root/'lib'/'VocabularyChromeBridge.ahk',root/'chrome-bridge'/'NativeHost.cs']:
  source=file.read_text(encoding='utf-8-sig');assert source.count('AI Tools Vocabulary Capture Bridge v1')==1;source=source.replace('AI Tools Vocabulary Capture Bridge v1',unique)
  if file.suffix=='.ahk':assert source.count(real_key)==1;source=source.replace(real_key,'HKCU\\'+TESTREG)
  file.write_text(source,encoding='utf-8')
 app_env={**os.environ,'LOCALAPPDATA':str(base/'managed-cache')};hostdir=Path(app_env['LOCALAPPDATA'])/'AI-Tools'/'SubtitleMineBridge';manifest=hostdir/'host.json';host=hostdir/'SubtitleMineBridge.exe'
 (root/'settings.ini').write_text('[settings]\ndefault_mode=mode_fixture\nconfirm_before_send=false\nmine_hotkey=^!+F12\nask_hotkey=^!+F8\nmenu_hotkey=^!+F11\ncancel_hotkey=^!+F10\n[mode_fixture]\nendpoint=http://127.0.0.1:'+str(provider.server_port)+'/v1/chat/completions\napi_key=mock-only-key\nmodel=fixture-default\n[vocabulary_capture]\nmodel=fixture-override\n[popup_menu]\n',encoding='utf-8')
 media=base/'synthetic.mp4';subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=0x203433:s=320x180:r=10','-t','21','-c:v','libx264','-pix_fmt','yuv420p',str(media)],check=True);data=media.read_bytes()
 html='''<!doctype html><meta charset=utf-8><style>body{background:#121212;color:white}video{width:600px;height:340px}#below{width:900px;max-width:100%}</style><div id=player><div id=movie_player><video muted src='/fixture.mp4'></video><button class=ytp-subtitles-button aria-pressed=true>CC</button></div></div><div id=below></div><script>const p=document.querySelector('#movie_player');p.getAudioTrack=()=>({id:'de.1',languageCode:'de'});p.getPlayerResponse=()=>({videoDetails:{videoId:'fixture1',title:'Fictional Eibenwald'},captions:{playerCaptionsTracklistRenderer:{captionTracks:[{vssId:'.de',languageCode:'de',name:{simpleText:'German (Germany)'},baseUrl:location.origin+'/api/timedtext?v=fixture1&lang=de&fmt=json3'},{vssId:'a.de',languageCode:'de',kind:'asr',name:{simpleText:'German (auto-generated)'},baseUrl:location.origin+'/api/timedtext?v=fixture1&lang=de&kind=asr&fmt=json3'}]}}});</script>'''
 primary=[(1000,2000,'Wir lernen heute.'),(5000,6000,'Ein zweiter Satz.'),(10000,11000,'Ein dritter Satz.'),(12000,13500,'Wir haben viel gelerent.'),(14000,15500,'Wir kommen am Nordtor.')];support=[(1150,2150,'Wir lernen heute.'),(5150,6150,'Ein zweiter Satz.'),(7150,8150,'Bring die Karte mit.'),(10150,11150,'Ein dritter Satz.'),(12150,13650,'Wir haben viel gelernt.'),(14150,15650,'Wir kommen am Osttor.')]
 contextual_primary=[(1000,2000,'Er wartet hier.'),(5000,6000,'Ich glaube, wir treffen Herrn Rob Hall am Seil.'),(8000,9000,'Wir treffen Herrn Rob Hol am Seil.'),(11000,12000,'Wie gesagt, wir treffen Herrn Rob Hall am Seil.'),(15000,16000,'Wir bleiben dort.'),(18000,19000,'Temperatur minus fünf Grad.')];contextual_support=[(a,b,'Wir treffen Herrn Rob Hall am Seil.' if i==2 else 'Temperatur fünf Grad.' if i==5 else t) for i,(a,b,t) in enumerate(contextual_primary)]
 sequence_primary=[(1000,2000,'Wir sind schon zu Hause.'),(5000,6000,'Das Abendessen ist fertig.'),(8000,9200,'Mein Lieblingsmesser.'),(11000,12000,'Das sieht sehr lecker aus.'),(15000,16000,'Wir räumen den Tisch ab.'),(18000,19000,'Wir haben fünf Teller.')]
 sequence_support=[(1250,2240,sequence_primary[0][2]),(4680,5780,sequence_primary[1][2]),(7280,7930,'Ah, Nudeln,'),(7980,8990,'mein Lieblingsessen.'),(11360,12120,sequence_primary[3][2]),(14900,16180,sequence_primary[4][2]),(17810,18990,'Wir haben sechs Teller.')]
 registered=[];app=None
 try:
  for key in [TESTREG,REG]:
   try:
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER,key):raise AssertionError('Existing registration; do not touch: '+key)
   except FileNotFoundError:pass
   with winreg.CreateKey(winreg.HKEY_CURRENT_USER,key) as handle:winreg.SetValueEx(handle,None,0,winreg.REG_SZ,str(manifest))
   registered.append(key)
  assert not find_window('AutoHotkeyGUI',unique);app=subprocess.Popen([str(args.ahk),'/ErrorStdOut',str(entry)],cwd=root,env=app_env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,creationflags=subprocess.CREATE_NO_WINDOW)
  deadline=time.monotonic()+12
  while time.monotonic()<deadline and not (host.is_file() and manifest.is_file() and find_window('AutoHotkeyGUI',unique)):
   assert app.poll() is None,app.communicate();time.sleep(.1)
  assert host.is_file() and manifest.is_file() and find_window('AutoHotkeyGUI',unique),'Native receiver not ready'
  with sync_playwright() as pw:
   ctx=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,args=['--disable-extensions-except='+str(EXT),'--load-extension='+str(EXT)],viewport={'width':1280,'height':900})
   try:
    page=ctx.pages[0];errors=[];page.on('pageerror',lambda e:errors.append(str(e)));worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker',timeout=15000);assert worker.url.split('/')[2]=='jmndlcenklhmlgfgdidiebglicgnaocj'
    def route(r):
     u=r.request.url
     if '/watch?' in u:r.fulfill(status=200,content_type='text/html',body=html.replace('fixture1',parse_qs(urlsplit(u).query)['v'][0]))
     elif '/fixture.mp4' in u:
      rng=r.request.headers.get('range','')
      if rng.startswith('bytes='):
       a,b=rng[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1);r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
      else:r.fulfill(status=200,content_type='video/mp4',body=data)
     elif '/api/timedtext?' in u:
      params=parse_qs(urlsplit(u).query);asr=params.get('kind')==['asr'];rows=(contextual_support if asr else contextual_primary) if params.get('v')==['fixtureEvidence'] else (sequence_support if asr else sequence_primary) if params.get('v')==['fixtureSequence'] else (support if asr else primary);r.fulfill(status=200,content_type='application/json',body=json.dumps({'events':[{'tStartMs':s,'dDurationMs':e-s,'segs':[{'utf8':t}]} for s,e,t in rows]}))
     else:r.fulfill(status=404,body='')
    ctx.route('**/*',route);page.goto('https://www.youtube.com/watch?v=fixture1');page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixture1&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&document.querySelector('video').readyState>=3")
    page.evaluate("document.querySelector('video').currentTime=12.4");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('gelerent')");assert not calls
    mode=page.get_by_role('combobox',name='CC mode');mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Smart Merge active')",timeout=25000)
    assert len(calls)==1,calls;model,auth,payload=calls[0];assert model=='fixture-override' and auth=='Bearer mock-only-key',(model,auth);assert payload['language']=='de' and 'Fictional Eibenwald' in payload['context'];assert payload['items']==[{'id':3,'primary':'Wir haben viel gelerent.','support':'Wir haben viel gelernt.'},{'id':4,'primary':'Wir kommen am Nordtor.','support':'Wir kommen am Osttor.'}],payload
    assert 'gelerent' in page.locator('.sm-line').inner_text();page.evaluate("document.querySelector('video').currentTime=14.3");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Nordtor')");assert not page.get_by_role('button',name='Compare current caption').is_visible()
    mode.press('Home');mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Cached Smart Merge reused')",timeout=25000);assert len(calls)==1,calls;assert not errors,errors
    # Actually close and reopen Chromium with its disposable profile while the
    # same AHK config/process remains active. A valid durable cache must survive.
    for _ in range(50):
     saved=worker.evaluate("chrome.storage.local.get('subtitleMineSmartMergeCacheV1').then(x=>x.subtitleMineSmartMergeCacheV1)")
     if saved and saved['entries']:break
     page.wait_for_timeout(100)
    else:raise AssertionError('Durable cache entry not saved')
    ctx.close();ctx=pw.chromium.launch_persistent_context(str(base/'profile'),channel='chromium',headless=True,args=['--disable-extensions-except='+str(EXT),'--load-extension='+str(EXT)],viewport={'width':1280,'height':900});page=ctx.pages[0];page.on('pageerror',lambda e:errors.append(str(e)));worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker',timeout=15000);ctx.route('**/*',route);page.goto('https://www.youtube.com/watch?v=fixture1');page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixture1&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&document.querySelector('video').readyState>=3");mode=page.get_by_role('combobox',name='CC mode');assert mode.input_value()=='original' and len(calls)==1
    page.evaluate("document.querySelector('video').currentTime=12.4");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('gelerent')");mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Cached Smart Merge reused')",timeout=25000);assert 'gelerent' in page.locator('.sm-line').inner_text() and len(calls)==1
    mode.press('Home');page.evaluate("const old=p.getPlayerResponse;p.getPlayerResponse=()=>{const r=old();r.captions.playerCaptionsTracklistRenderer.captionTracks=r.captions.playerCaptionsTracklistRenderer.captionTracks.slice(0,1);return r}");mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Choose two tracks')");assert len(calls)==1
    page.get_by_role('combobox',name='Supporting track').press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Smart Merge active')",timeout=25000);assert len(calls)==2 and all(not i['support'] for i in calls[-1][2]['items']);page.evaluate("document.querySelector('video').currentTime=12.4");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('gelerent')");assert not page.get_by_role('button',name='Compare current caption').is_visible()
    assert 'gelerent' in page.locator('.sm-line').inner_text()
    page.get_by_role('button',name='Change',exact=True).click();page.locator('.sm-merge-context summary').click();page.get_by_role('button',name='Clear cached smart subtitles').click();page.wait_for_function("document.querySelector('.sm-merge-cache-note').textContent.includes('cleared')");assert worker.evaluate("chrome.storage.local.get('subtitleMineSmartMergeCacheV1').then(x=>x.subtitleMineSmartMergeCacheV1.entries.length)")==0;assert 'gelerent' in page.locator('.sm-line').inner_text()
    mode.press('Home');mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Smart Merge active')",timeout=25000);assert len(calls)==3
    page.goto('https://www.youtube.com/watch?v=fixtureEvidence');page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixtureEvidence&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&document.querySelector('video').readyState>=3");page.evaluate("document.querySelector('video').currentTime=8.4");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Rob Hol am')");mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Smart Merge active')",timeout=25000);assert len(calls)==4;assert 'Rob Hall am' in page.locator('.sm-line').inner_text();assert 'Agreed nearby item 2' in calls[-1][2]['context'];assert 'Verified audio language: de' in calls[-1][2]['context'];page.evaluate("document.querySelector('video').currentTime=18.4");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('minus fünf')");assert 'minus fünf' in page.locator('.sm-line').inner_text();assert not errors,errors
    page.goto('https://www.youtube.com/watch?v=fixtureSequence');page.wait_for_selector('#subtitle-mine-bar');open_settings(page);page.evaluate("fetch('/api/timedtext?v=fixtureSequence&lang=de&fmt=json3')");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Captions ready')&&document.querySelector('video').readyState>=3");page.evaluate("document.querySelector('video').currentTime=8.5");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('Lieblingsmesser')");count=len(calls);mode.press('End');page.wait_for_function("document.querySelector('.sm-merge-note').textContent.includes('Smart Merge active')",timeout=25000);assert len(calls)>count
    assert any(i['primary']=='Mein Lieblingsmesser.' and i['support']=='Ah, Nudeln, mein Lieblingsessen.' for _,_,payload in calls[count:] for i in payload['items']),calls[count:];assert any('Nearby source item 2' in payload['context'] and 'Das sieht sehr lecker aus.' in payload['context'] for _,_,payload in calls[count:]);assert 'Ah, Nudeln, mein Lieblingsessen.' in page.locator('.sm-line').inner_text();page.evaluate("document.querySelector('video').currentTime=18.5");page.wait_for_function("document.querySelector('.sm-line').textContent.includes('fünf Teller')");assert 'sechs Teller' not in page.locator('.sm-line').inner_text();assert not errors,errors
    print('PASS combined sequence alignment with staggered split source, exact native source choice, and native number protection',flush=True)
    print('PASS combined actual Chromium extension -> compiled native host -> isolated AI Tools -> loopback mock: exact effective model/auth, bounded real payload, lexical typo and factual conflict retained for review, durable cache reuse after Chromium restart without second paid call, explicit cache clear, single-track unsupported AI correction retains original without required review, verified local exact name correction renders, spoken fact retained',flush=True)
   finally:ctx.close()
 finally:
  if app:app.terminate();app.wait(timeout=5)
  for key in reversed(registered):
   with winreg.OpenKey(winreg.HKEY_CURRENT_USER,key) as handle:owned=winreg.QueryValueEx(handle,None)[0]==str(manifest)
   if owned:winreg.DeleteKey(winreg.HKEY_CURRENT_USER,key)
provider.shutdown();provider.server_close()
