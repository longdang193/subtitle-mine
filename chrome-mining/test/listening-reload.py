"""Regression: an unpacked Chrome extension reload invalidates existing tabs."""
import shutil
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
from fixture_settings import open_settings

root = Path(__file__).resolve().parents[2]
html = '<html><div id="movie_player"><video muted></video><button class="ytp-subtitles-button" aria-pressed="true">CC</button></div><div id="below"></div></html>'
url = 'https://www.youtube.com/watch?v=reloadfixture'

with tempfile.TemporaryDirectory(prefix='sm-reload-test-') as tmp:
    base = Path(tmp)
    ext = base / 'extension'
    shutil.copytree(root / 'build' / 'chrome-mining', ext)
    with sync_playwright() as pw:
        def launch():
            ctx = pw.chromium.launch_persistent_context(
                str(base / 'profile'), channel='chromium', headless=True,
                args=['--disable-extensions-except=' + str(ext), '--load-extension=' + str(ext)])
            ctx.route('**/*', lambda r: r.fulfill(status=200, content_type='text/html', body=html)
                      if '/watch?' in r.request.url else r.fulfill(status=404, body=''))
            return ctx

        def open_video(ctx):
            page = ctx.pages[0]
            page.goto(url)
            open_settings(page)
            selector = page.get_by_role('combobox', name='Listening mode')
            selector.wait_for()
            page.wait_for_function("!document.querySelector('[aria-label=\"Listening mode\"]').disabled")
            return page, selector

        def worker(ctx):
            return ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker', timeout=15000)

        ctx = launch()
        try:
            page, selector = open_video(ctx)
            selector.press('End')
            page.wait_for_function("document.querySelector('[aria-label=\"Listening mode\"]').value==='sentence'")
            assert worker(ctx).evaluate("chrome.storage.local.get('subtitleMineListening').then(x=>x.subtitleMineListening)") == 'sentence'
            try:
                worker(ctx).evaluate("chrome.runtime.reload()")
            except Exception:
                # The worker may close before the evaluate call returns.
                pass
            page.wait_for_timeout(300)
            selector.press('Home')
            page.wait_for_function("document.querySelector('.sm-status').textContent.includes('Refresh this tab')", timeout=5000)
            assert selector.is_disabled() and selector.input_value() == 'off'
            assert 'Listening disconnected' in page.locator('.sm-listening-state').inner_text()
            print('PASS stale tab stops auto-pause and explains refresh')
        finally:
            ctx.close()

        # Headless load-extension runtime.reload may unload the extension
        # until the next Chromium launch. A clean context using the same
        # persistent profile models the fresh content-script session after
        # reconnect, and verifies that the failed save did not overwrite it.
        ctx = launch()
        try:
            page, selector = open_video(ctx)
            assert selector.input_value() == 'sentence'
            selector.press('Home')
            page.wait_for_function("document.querySelector('[aria-label=\"Listening mode\"]').value==='off'")
            page.wait_for_function("!document.querySelector('.sm-status').textContent.includes('Refresh this tab')")
            assert worker(ctx).evaluate("chrome.storage.local.get('subtitleMineListening').then(x=>x.subtitleMineListening)") == 'off'
            print('PASS new content context preserves prior mode and saves changes')
        finally:
            ctx.close()
