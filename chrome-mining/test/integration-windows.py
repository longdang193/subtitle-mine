import argparse,json,struct,subprocess,time,winreg,ctypes,sys,tempfile,shutil,os
from pathlib import Path
import win32gui,win32process
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import sync_playwright
from fixture_settings import open_settings
parser=argparse.ArgumentParser(description='Offline Chromium and native AHK integration test (Windows)')
parser.add_argument('ai_tools_checkout', type=Path, help='Checkout containing the matching Chrome bridge')
parser.add_argument('--ahk', type=Path, default=Path(r'C:/Program Files/AutoHotkey/v2/AutoHotkey64.exe'))
args=parser.parse_args()
# Keep all generated data isolated; never load the user's actual settings or export list.
tmp=tempfile.TemporaryDirectory(prefix='subtitle-mine-test-')
base=Path(tmp.name)
ROOT=base/'ai-tools';ROOT.mkdir()
for filename in ('AI-Tools.ahk','settings.ini.default'):
 shutil.copyfile(args.ai_tools_checkout/filename,ROOT/filename)
for folder in ('lib','res','chrome-bridge'):
 shutil.copytree(args.ai_tools_checkout/folder,ROOT/folder)
EXT=Path(__file__).resolve().parents[2]/'build'/'chrome-mining'
# Redirect just the AHK application's registry key in the isolated copy. The
# installed user's actual Chrome bridge registration is never touched.
TESTREG=fr'Software\AI-Tools\SubtitleMineTest-{os.getpid()}'
bridge_script=ROOT/'lib'/'VocabularyChromeBridge.ahk'
bridge_text=bridge_script.read_text(encoding='utf-8-sig')
# Use a unique receiver title in both isolated source copies, so the real
# running AI Tools instance can never receive a test request.
original_title='AI Tools Vocabulary Capture Bridge v1'
TITLE=f'{original_title} fixture {os.getpid()}'
assert bridge_text.count(original_title)==1
bridge_text=bridge_text.replace(original_title,TITLE)
host_source=ROOT/'chrome-bridge'/'NativeHost.cs'
host_text=host_source.read_text(encoding='utf-8-sig')
assert host_text.count(original_title)==1
host_source.write_text(host_text.replace(original_title,TITLE),encoding='utf-8')
original_key=r'HKCU\Software\Google\Chrome\NativeMessagingHosts\io.vocabularycapture.subtitle_mine'
assert bridge_text.count(original_key)==1
bridge_script.write_text(bridge_text.replace(original_key, 'HKCU\\'+TESTREG),encoding='utf-8')
app_env={**os.environ,'LOCALAPPDATA':str(base/'managed-cache')}
managed_root=Path(app_env['LOCALAPPDATA'])/'AI-Tools'/'SubtitleMineBridge'
HOST=managed_root/'SubtitleMineBridge.exe'
# Avoid matching the user's Start with Windows shortcut name.
script=ROOT/'AI-Tools-fixture.ahk'
(ROOT/'AI-Tools.ahk').rename(script)
EXID='jmndlcenklhmlgfgdidiebglicgnaocj'
ORIGIN=f'chrome-extension://{EXID}/'
REG=r'Software\Chromium\NativeMessagingHosts\io.vocabularycapture.subtitle_mine'
settings=ROOT/'settings.ini'
manifest=managed_root/'host.json'
video=base/'synthetic.mp4'
subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=0x203433:s=640x360:r=10','-t','24','-c:v','libx264','-pix_fmt','yuv420p',str(video)],check=True)
def native_response(payload,origin=ORIGIN):
 data=json.dumps(payload,ensure_ascii=False).encode()
 p=subprocess.run([str(HOST),origin],input=struct.pack('<I',len(data))+data,capture_output=True,timeout=8,creationflags=subprocess.CREATE_NO_WINDOW)
 assert not p.stderr,p.stderr
 size=struct.unpack('<I',p.stdout[:4])[0]
 assert size==len(p.stdout)-4
 return json.loads(p.stdout[4:])
def native(payload,origin=ORIGIN):return native_response(payload,origin)['status']
def find(title,cls=None):return win32gui.FindWindow(cls,title)
def wait(fn,seconds=8):
 end=time.monotonic()+seconds
 while time.monotonic()<end:
  result=fn()
  if result:return result
  time.sleep(.1)
 raise AssertionError('timeout '+str(fn))
u=ctypes.windll.user32
def controls(pid):
 out=[]
 def parent(h,_):
  if win32process.GetWindowThreadProcessId(h)[1]==pid and win32gui.IsWindowVisible(h):
   def child(c,_):
    if win32gui.GetClassName(c)=='Edit':
     n=u.SendMessageW(c,0x000e,0,0);b=ctypes.create_unicode_buffer(n+1);u.SendMessageW(c,0x000d,n+1,b);out.append(b.value)
   win32gui.EnumChildWindows(h,child,None)
 win32gui.EnumWindows(parent,None)
 return out
S='Was ich auch interessant finde: Beim Haustausch lernt man ein Land ganz anders kennen.'
P={'type':'mine','sentence':S,'expression':'Haustausch','start':S.index('Haustausch'),'end':S.index('Haustausch')+10}
assert not find(TITLE,'AutoHotkeyGUI'), 'Existing live bridge present; do not touch'
assert not settings.exists()
try:
 with winreg.OpenKey(winreg.HKEY_CURRENT_USER,REG): raise AssertionError('Existing registration; do not touch')
except FileNotFoundError:pass
provider_calls=[]
class MockProvider(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_POST(self):
  body=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
  gemini='contents' in body
  content=body['contents'][0]['parts'][0]['text'] if gemini else body['messages'][-1]['content']
  texts=json.loads(content.split('\n')[-1])
  provider_calls.append({'texts':texts,'auth':self.headers.get('x-goog-api-key' if gemini else 'Authorization')})
  result={'candidates':[{'content':{'parts':[{'thought':True,'text':'internal'},{'text':json.dumps(['EN: '+x for x in texts],ensure_ascii=False)}]},'finishReason':'STOP'}]} if gemini else {'choices':[{'message':{'content':json.dumps(['EN: '+x for x in texts],ensure_ascii=False)},'finish_reason':'stop'}]}
  response=json.dumps(result).encode()
  self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(response)));self.end_headers();self.wfile.write(response)
provider=ThreadingHTTPServer(('127.0.0.1',0),MockProvider)
Thread(target=provider.serve_forever,daemon=True).start()
settings.write_text('[settings]\ndefault_mode=mode_fixture\nconfirm_before_send=false\nmine_hotkey=^!+F12\nask_hotkey=^!+F8\nmenu_hotkey=^!+F11\ncancel_hotkey=^!+F10\n[mode_fixture]\nendpoint=http://127.0.0.1:'+str(provider.server_port)+'/v1/chat/completions\napi_key=test-only-key\nmodel=fixture\n[popup_menu]\n',encoding='utf-8')
app=None
errors=[]
registered=[]
def start_app():
 return subprocess.Popen([str(args.ahk),'/ErrorStdOut',str(script)],cwd=ROOT,env=app_env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,creationflags=subprocess.CREATE_NO_WINDOW)
try:
 # No opt-in registration means the normal entry point does not build a host.
 app=start_app();time.sleep(1)
 assert app.poll() is None and not find(TITLE,'AutoHotkeyGUI') and not managed_root.exists()
 app.terminate();app.wait(timeout=5);app=None
 # Simulate the already-enabled setting, then let AI Tools build/repair its
 # own host on normal startup. No installer script or second AHK is involved.
 for path in (TESTREG,REG):
  try:
   with winreg.OpenKey(winreg.HKEY_CURRENT_USER,path):raise AssertionError('Existing registration; do not touch: '+path)
  except FileNotFoundError:pass
  with winreg.CreateKey(winreg.HKEY_CURRENT_USER,path) as key:winreg.SetValueEx(key,None,0,winreg.REG_SZ,str(manifest))
  registered.append(path)
 app=start_app()
 wait(lambda:find(TITLE,'AutoHotkeyGUI'))
 assert HOST.is_file() and manifest.is_file() and (managed_root/'host.receipt.json').is_file()
 assert native({**P,'expression':'changed'})=='invalid'
 assert native(P,'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/')=='unauthorized'
 translation={'type':'translate','source':'de','target':'en','texts':['Guten Tag.','Bis bald.']}
 assert native({**translation,'texts':[]})=='invalid'
 assert native({**translation,'source':'../../invalid'})=='invalid'
 assert native(translation,'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/')=='unauthorized'
 assert not provider_calls
 translated=native_response(translation)
 assert translated=={'status':'ok','texts':['EN: Guten Tag.','EN: Bis bald.']},translated
 assert provider_calls==[{'texts':translation['texts'],'auth':'Bearer test-only-key'}]
 print('PASS native online translation, exact batch and existing provider auth',flush=True)
 built=HOST.stat().st_mtime_ns
 fg=win32gui.GetForegroundWindow()
 print('native status',native(P),flush=True)
 assert S in controls(app.pid) and 'Haustausch' in controls(app.pid),controls(app.pid)
 assert win32gui.GetForegroundWindow()==fg,'Native review stole focus'
 print('PASS actual native host -> AHK, exact prefill, no focus steal',flush=True)
 # Second, distinct request via the browser proves that it is not the previous native call.
 body={'events':[{'tStartMs':0,'dDurationMs':2000,'segs':[{'utf8':'Was ich auch interessant finde:'}]},
 {'tStartMs':2000,'dDurationMs':2000,'segs':[{'utf8':'Beim Haustausch lernt man ein Land'}]},
 {'tStartMs':4000,'dDurationMs':2000,'segs':[{'utf8':'ganz anders kennen.'}]}]}
 html='''<!doctype html><meta charset=utf-8><style>body{background:#121212;color:white}#player{width:800px}video{width:800px;height:400px}#below{width:800px}</style><div id=player><div id=movie_player><video muted src="/fixture.mp4"></video><button class=ytp-subtitles-button aria-pressed=true>CC</button></div></div><div id=below></div>'''
 with sync_playwright() as p:
  profile=base/'chromium-profile'
  context=p.chromium.launch_persistent_context(str(profile),channel='chromium',headless=True,args=['--disable-extensions-except='+str(EXT),'--load-extension='+str(EXT)],viewport={'width':1366,'height':768})
  try:
   page=context.pages[0]
   worker=context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker',timeout=15000)
   result={'id':worker.url.split('/')[2]}
   print('extension',result,flush=True);assert result['id']==EXID
   page.on('pageerror',lambda e: errors.append(str(e)))
   def route(r):
    url=r.request.url
    if url=='https://www.youtube.com/' or '/watch?' in url:r.fulfill(status=200,content_type='text/html',body=html)
    elif '/fixture.mp4' in url:
     data=video.read_bytes();req=r.request.headers.get('range','')
     if req.startswith('bytes='):
      a,b=req[6:].split('-');a=int(a or 0);b=min(int(b or len(data)-1),len(data)-1)
      r.fulfill(status=206,content_type='video/mp4',headers={'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{len(data)}'},body=data[a:b+1])
     else:r.fulfill(status=200,content_type='video/mp4',headers={'Accept-Ranges':'bytes'},body=data)
    elif '/api/timedtext?' in url:r.fulfill(status=200,content_type='application/json',body=json.dumps(body))
    else:r.fulfill(status=404,body='')
   page.route('https://www.youtube.com/**',route)
   # Reproduce the actual YouTube SPA flow, where sender.url remains '/'.
   page.goto('https://www.youtube.com/')
   page.evaluate("window.originalDocument=document; history.pushState({},'', '/watch?v=fixture1');document.dispatchEvent(new Event('yt-navigate-finish'))")
   page.wait_for_selector('#subtitle-mine-bar');open_settings(page)
   page.evaluate("fetch('/api/timedtext?v=fixture1&lang=de&fmt=json3').then(r=>r.json())")
   page.wait_for_function("document.querySelector('video').readyState>=2")
   page.evaluate("document.querySelector('video').currentTime=2.5")
   page.get_by_role('button',name='Mine lernt',exact=True).wait_for()
   page.get_by_role('button',name='Mine lernt',exact=True).click()
   page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')",timeout=12000)
   assert S in controls(app.pid) and 'lernt' in controls(app.pid),controls(app.pid)
   assert page.evaluate("document.querySelector('video').paused")
   page.keyboard.press('Space');page.wait_for_function("!document.querySelector('video').paused")
   page.keyboard.press('Space');page.wait_for_function("document.querySelector('video').paused")
   page.evaluate("document.querySelector('video').currentTime=2.5")
   page.get_by_role('button',name='Mine lernt',exact=True).wait_for()
   a=page.get_by_role('button',name='Mine lernt',exact=True).bounding_box();b=page.get_by_role('button',name='Mine man',exact=True).bounding_box()
   page.mouse.move(a['x']+1,a['y']+a['height']/2);page.mouse.down();page.mouse.move(b['x']+b['width']-1,b['y']+b['height']/2,steps=12);page.mouse.up()
   page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
   assert 'lernt man' in controls(app.pid),controls(app.pid)
   # Native online mode is explicit; playback uses one bounded batch.
   count=len(provider_calls)
   page.evaluate("document.querySelector('video').currentTime=.5")
   page.get_by_role('button',name='Mine interessant',exact=True).wait_for()
   mode=page.get_by_role('combobox',name='Translation',exact=True)
   mode.click();page.keyboard.press('End');page.keyboard.press('Enter')
   page.wait_for_function("document.querySelector('.sm-translation-origin').textContent==='Online AI'&&document.querySelector('.sm-translation-origin').hidden",timeout=15000)
   assert page.locator('.sm-translation-text').inner_text()=='EN: Was ich auch interessant finde:'
   assert len(provider_calls)==count+1, provider_calls
   assert provider_calls[-1]['texts']==['Was ich auch interessant finde:','Beim Haustausch lernt man ein Land','ganz anders kennen.']
   page.evaluate("document.querySelector('video').currentTime=4.5")
   page.wait_for_function("document.querySelector('.sm-translation-text').textContent==='EN: ganz anders kennen.'")
   assert len(provider_calls)==count+1
   mode.click();page.keyboard.press('Home');page.keyboard.press('Enter')
   page.wait_for_function("document.querySelector('.sm-translation-line').hidden")
   print('PASS actual Chromium/native/AHK online batch, cached next cue, provider unchanged, opt-out',flush=True)
   # A second watch navigation retains the original document, but only
   # the new video's track and current selection may be captured.
   page.evaluate("history.pushState({},'', '/watch?v=fixture2');document.dispatchEvent(new Event('yt-navigate-finish'))")
   page.wait_for_function("!document.querySelector('.sm-word')")
   page.evaluate("fetch('/api/timedtext?v=fixture2&lang=de&fmt=json3').then(r=>r.json())")
   page.evaluate("document.querySelector('video').currentTime=4.5")
   page.get_by_role('button',name='Mine anders',exact=True).click()
   page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')")
   assert 'anders' in controls(app.pid),controls(app.pid)
   assert page.evaluate("window.originalDocument===document")
   # Programmatic clicks cannot initiate a handoff.
   page.evaluate("document.querySelector('.sm-word').click()")
   assert 'anders' in controls(app.pid)
   # Space in an editable YouTube field must still insert a space.
   page.evaluate("const input=document.createElement('input');input.id='fixture-input';document.body.append(input);input.focus()")
   page.keyboard.type('a b');assert page.locator('#fixture-input').input_value()=='a b'
   assert page.evaluate("document.querySelector('video').paused")
   page.evaluate("history.pushState({},'', '/');document.dispatchEvent(new Event('yt-navigate-finish'))")
   page.wait_for_function("document.querySelector('#subtitle-mine-bar').hidden")
   assert page.evaluate("window.originalDocument===document")
   assert not errors,errors
   print('PASS real Chromium unpacked extension, page caption hook, home -> watch -> second watch -> home SPA, word + phrase handoff to actual AHK, Space pause/resume',flush=True)
   # Same actual background validation, native host and AHK receiver for
   # the three additional origins. All caption and media data are synthetic.
   stream_css='<style>video{width:800px;height:340px}.player-timedtext,timed-text-override-region{display:block;width:500px}</style>'
   stream_html={
    'https://www.netflix.com/watch/123456':stream_css+'<div class="watch-video"><video muted src="/fixture.mp4"></video><div class="player-timedtext">Ein Netflixwort.</div></div>',
    'https://www.disneyplus.com/de-de/play/test-episode':stream_css+'<disney-web-player><video class="hive-video" muted src="/fixture.mp4"></video></disney-web-player><timed-text-override-region>Ein Disneywort.</timed-text-override-region><script>const p=document.querySelector("disney-web-player"),v=p.querySelector("video"); p.mediaPlayer={pause:()=>v.pause(),play:()=>v.play()};</script>',
    'https://www.tagesschau.de/video/test.html':stream_css+'<div data-v-type="MediaPlayer"><video muted src="/fixture.mp4"></video></div><script>document.querySelector("[data-v-type]").setAttribute("data-v",JSON.stringify({mc:{subtitles:[{kind:"normal",languageCode:"de",sources:[{kind:"ebutt",url:"/video/untertitel-42.xml"}]}]}}))</script>'
   }
   for url,word in zip(stream_html,['Netflixwort','Disneywort','Tagesschauwort']):
    other=context.new_page()
    other.on('pageerror',lambda e: errors.append(str(e)))
    def stream_route(r):
     target=r.request.url
     if target==url:r.fulfill(status=200,content_type='text/html',body='<!doctype html><meta charset=utf-8>'+stream_html[url])
     elif target.endswith('/video/untertitel-42.xml'):r.fulfill(status=200,content_type='text/xml',body='<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p begin="00:00:00.000" end="00:00:10.000">Ein Tagesschauwort.</p></div></body></tt>')
     else:route(r)
    other.route('**/*',stream_route)
    other.goto(url)
    other.get_by_role('button',name='Mine '+word,exact=True).click(timeout=15000)
    other.wait_for_function("document.querySelector('.sm-status').textContent.includes('Captured')",timeout=12000)
    assert 'Ein '+word+'.' in controls(app.pid) and word in controls(app.pid),controls(app.pid)
    assert other.evaluate("document.querySelector('video').paused")
    print('PASS actual extension/native AHK handoff',url,flush=True)
    other.close()
   assert not errors,errors
  finally:context.close()
 # Reload the already-enabled application. The built helper should be reused.
 app.terminate();app.wait(timeout=5);app=None
 assert native(P)=='not_running'
 app=start_app();wait(lambda:find(TITLE,'AutoHotkeyGUI'))
 assert HOST.stat().st_mtime_ns==built, 'Unchanged helper recompiled'
 assert native(P)=='ok'
 print('PASS disabled startup, automatic managed build, unchanged reload reuse',flush=True)
 # Exercise actual Gemini body/auth and final text extraction without a paid request.
 app.terminate();app.wait(timeout=5);app=None
 settings.write_text(settings.read_text(encoding='utf-8').replace('/v1/chat/completions','/generativelanguage.googleapis.com/{model}:generateContent'),encoding='utf-8')
 app=start_app();wait(lambda:find(TITLE,'AutoHotkeyGUI'))
 assert native_response(translation)=={'status':'ok','texts':['EN: Guten Tag.','EN: Bis bald.']}
 assert provider_calls[-1]=={'texts':translation['texts'],'auth':'test-only-key'}
 assert HOST.stat().st_mtime_ns==built
 print('PASS real AHK Gemini request path and thought-stripping with loopback mock',flush=True)
finally:
 provider.shutdown();provider.server_close()
 if app: app.terminate();app.wait(timeout=5)
 for key in registered:winreg.DeleteKey(winreg.HKEY_CURRENT_USER,key)
 if settings.exists():settings.unlink()
 if manifest.exists():manifest.unlink()
