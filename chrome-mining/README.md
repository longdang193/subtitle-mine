# Subtitle Mine for Chrome
A small personal-use Chrome Manifest V3 extension for YouTube, Netflix, Disney+ and Tagesschau. The same mining panel shows original captions below YouTube and Tagesschau players, or over the viewport-filling Netflix and Disney+ players; clicking a word or dragging a phrase pauses playback and sends the complete available source sentence, selected expression and exact range to the existing Windows AI Tools Vocabulary Capture window. Space resumes playback while the Subtitle Mine panel has focus. Editable fields and shortcuts outside the mining panel are left alone.

Build: `node chrome-mining/build.js`. Load the resulting `build/chrome-mining` folder (the folder that directly contains `manifest.json`) via Chrome > Extensions > Developer mode > Load unpacked. To enable handoff, update and reload your existing AI Tools, then enable Chrome subtitle mining using its tray menu or Vocabulary Capture Settings. AI Tools maintains its own helper; no separate installer script (see the bridge README in ai-tools-ahk-src). The fixed public manifest key provides a stable extension ID; it is not a signing secret. Do not run both caption extensions simultaneously.

### Site support

| Site | Captions and playback |
| --- | --- |
| YouTube | Original timedtext already received by its player; full available sentence. Seek/play/pause use YouTube’s player controller when available, with HTML video fallback. |
| Netflix | A readable native TextTrack, or the rendered native caption fragment. Timed navigation uses Netflix’s own seek API only; fragment mode disables timeline controls. |
| Disney+ | A readable native TextTrack, or the rendered native caption fragment. Uses the player’s pause/play controls; seeking is intentionally disabled because the media-element clock may differ from programme time. |
| Tagesschau | The selected player's German EBU-TT-D XML declared in its page configuration, or available native text. No media retrieval. Timed navigation when a full track is available. |

Enable the site's captions when required. For DOM-only live fragments, the panel explicitly identifies the fragment; missing previous or future words are never fabricated. Changing episodes or seeking invalidates stale captured fragments. No DRM access, video/audio recording, downloaded media, or new AHK installer. The extension requests only the four supported sites, and the original mining payload remains unchanged. The player's native captions stay available through the existing preference. YouTube full screen keeps its ordinary captions; a player using a bare video element in fullscreen may also need native captions. Netflix and Disney+ support is fixture-tested but not confirmed against a real signed-in account; player changes may require updates. Tagesschau's public subtitle XML was independently verified, although live playback compatibility is still unverified.


## Verification

Run `node --test chrome-mining/test/*.test.js`. After building, `python chrome-mining/test/caption-timing.py` exercises timed caption transitions, mining through silence, and delayed CC in an isolated Chromium profile. For the offline Windows integration test, build first and run `python chrome-mining/test/integration-windows.py PATH_TO_AI_TOOLS_CHECKOUT` with Python Playwright, pywin32, Chromium and ffmpeg installed. It checks disabled and enabled startup, managed host compilation and warm reuse, uses an isolated AHK configuration and a synthetic caption/video fixture, temporarily registers the Chromium native host, and removes that registration afterwards. It uses a unique receiver title in isolated copies and refuses to overwrite an existing Chromium host registration. It also checks home-to-watch and watch-to-watch navigation without reloading the document. The real user settings and Anki collection are not used.

Subtitle Mine claims the full Space gesture before normal player shortcuts when it owns that gesture, avoiding duplicate play/pause toggles. Native controls and editable inputs retain their own keyboard behavior. After reloading the extension in Chrome, refresh already-open video tabs. Chrome invalidates their existing content-script connection. If Listening cannot save because the extension was reloaded, Subtitle Mine stops auto-pausing in that stale tab and shows a refresh message; the previously saved preference is preserved.

The panel header has a **Show native captions** checkbox. It remembers your choice across tabs and reloads. Off preserves the previous behavior (hide the overlay only while the mining panel has an active caption); On lets the site render its native CC overlay normally. This does not change the player CC switch or stop clickable mining.

Multi-site fixtures: after building, run `python chrome-mining/test/netflix-stream.py`, `python chrome-mining/test/disney-stream.py`, and `python chrome-mining/test/tagesschau-stream.py` with Playwright, Chromium and ffmpeg. They use synthetic silent media and intercept all page requests.

Site adapter design and selectors were informed by [LinguaMiner](https://github.com/thecopybookhare-cmd/lingua-miner/tree/e5ea064d97736d45901109f63e64ed21f8dc4e21) (MIT); see the bundled third-party notices.

### Optional translations (v0.2.1)

Use the panel header's **Translation** selector:

- **Off** (default): no translation requests or local translation model.
- **Site first + local AI**: use a matching site-provided caption track first, then optional Chrome on-device translation if it is unavailable.
- **Site captions only**: never use AI.
- **Local AI**: use Chrome's on-device Translator API, without a paid provider or an additional Windows bridge.
- **Online AI (sends text)**: use the AI provider/model already selected in Windows AI Tools Vocabulary Capture settings (or its default mode). Requires the companion AI Tools update and an enabled Chrome bridge; no extra API key or script. This explicitly sends current and nearby upcoming caption text to your configured provider and may incur charges.

Choose the target language (English by default). For a stream with no source language metadata, choose **Source fallback** explicitly; the original track language takes precedence when known. The translated line is not clickable and never affects the original captured sentence or selected range. YouTube translation uses the actual player's previously obtained timedtext URL with the selected language, fetched only when translation is on; it doesn't alter YouTube's CC setting or touch other sites. When another player has a readable target-language TextTrack, the extension uses its timing without turning on or downloading that track. Fragment-only sources use the selected AI option instead.

The Chrome Translator API requires a supported desktop browser and language pair; if a model needs downloading, click **Prepare local AI**. The first download is through Chrome, not AI Tools. Model availability and no-cost locally executed fallback are documented in [Chrome's Translator API](https://developer.chrome.com/docs/ai/translator-api). Translation output is cached in memory (bounded), not stored in notes. Only Online AI sends text to a configured external provider; local and site-only modes never invoke it. Late translation results never replace a newer caption. The setting is saved in extension storage; original mining works even if no translation is available.

Online AI batches up to eight nearby subtitles (at most 6,000 characters), sends one request at a time, and reuses translated captions during replay. Provider failures pause requests until **Retry online AI** is clicked, and the panel distinguishes authorization, model/endpoint, HTTP, rate-limit, timeout and unusable-output failures without exposing provider response details. After an invalid, truncated, empty, wrong-count or oversized response, the explicit retry requests only the currently visible caption rather than the failed batch. Disabling the mode stops new requests and prevents late results from appearing. Original vocabulary mining continues independently.

Verification: `python chrome-mining/test/translation-stream.py` runs the unpacked extension in Chromium with a synthetic site translation track and local Translator API fixture (no provider or model download). Actual Google Chrome 160 exposed the Translator API in the isolated content world and reported German→English and German→Vietnamese models downloadable; real model translations depend on the user's first explicit setup.

The Windows integration fixture also verifies the real Chrome background/native host/AHK path against local mock OpenAI-compatible and Gemini responses, existing provider authentication, batch reuse, and opt-out. It makes no actual paid requests.


### Transcript sidebar (v0.2.2)

Open **Transcript** in the mining panel. The sidebar is collapsed by default and opens beside the video in YouTube's wide layout, below the mining panel on narrower pages and Tagesschau, or as a bounded side overlay on Netflix/Disney+. Use search (original text and available translations), **Follow playback**, **Current line**, and page controls to navigate the available captions. Timestamp buttons use the same safe site-specific seek as the main panel and are disabled for Disney+ and observed fragments. Click a word or drag within a row to mine its exact occurrence with the available full source sentence, or use **+** to capture the whole sentence if it fits the bridge's 300-character expression limit. Space resumes playback following capture; Escape closes the focused sidebar.

A full timed track is shown where the site exposes one. For live DOM-only fragments, the list contains at most 200 actually observed captions, not an invented episode transcript. Episode, source, ad and relevant seek changes invalidate old rows. The list renders at most 60 rows at a time; closing it removes row DOM. It uses only the existing translation caches (including already downloaded site tracks and existing AI results), with a separate display toggle; search, opening and browsing never make translation requests. Untranslated captions remain original-only until existing playback translation produces a result. No new permissions, persistent transcript storage or Windows script.

Run the additional offline Chromium fixture after building: `python chrome-mining/test/transcript-sidebar.py`. It checks search, pagination, follow, exact word/drag/whole-sentence capture, keyboard and Space, safe seeking, existing translation-cache reuse and no added AI calls, responsive layout and stale fragment/episode invalidation. The Netflix, Disney+ and Tagesschau fixtures also exercise sidebar navigation or capture with their own adapters.


### Runtime efficiency (v0.2.3)

Playback refresh reuses one live route/player/ad/fullscreen snapshot; user actions and asynchronous results still revalidate live context independently. Unrelated page messages are rejected before player discovery. The transcript retains unchanged visible rows and focused words rather than rebuilding the page as live captions arrive. Translation reads are bounded and non-requesting for the sidebar, unchanged UI is not rewritten, and local AI instances are destroyed when switching to a mode that cannot use them. Disappearing native translation tracks invalidate cached sidebar translations, including while no source cue is active.

Run `python chrome-mining/test/runtime-efficiency.py` after building to exercise operation budgets using actual unpacked Chromium and synthetic page traffic. Pass `--baseline PATH_TO_BUILT_EXTENSION` to report baseline counts without enforcing new thresholds. The fixture checks retained focus, the 200-fragment limit, and native translation invalidation. It never uses the production browser profile, network provider, or Anki.

### Listening mode (v0.2.4)

Choose **Listening → Off** (default), **Pause after chunk** (each timed subtitle cue, or the end of a simultaneous group), or **Pause after sentence** (complete punctuated sentences reconstructed from the source track, even across chunks). Sentence cuts within a cue use the existing word timing anchors where available and proportional timing otherwise. In sentence mode the subtitle field accumulates only the spoken chunks of the current sentence, keeping the latest three at most (each paired with its available translation). A seek or replay starts a fresh window. Click **Replay subtitle** or press **Ctrl+Space** to replay the current sentence from its first precise chunk boundary in sentence mode (including chunks outside the visible three), or the current/last displayed chunk in Off and chunk modes. The shortcut leaves editable fields untouched and uses the same site-specific playback controls as the button. Click a word or drag across visible chunks to mine its exact occurrence in the full available sentence. The finished caption remains selectable when playback pauses; press Space or use the native player to continue, or mine the caption as usual. The preference is saved locally and changes apply across supported tabs.

Listening pauses reuse the existing media clock and caption-boundary timer. They do not seek, poll while paused, send text to a provider, or submit mining requests. Seeks, media/track changes, ad transitions, and unsupported fullscreen contexts discard old pause boundaries. Native-only overlapping captions are not guessed to be complete sentences. YouTube timedtext, native TextTrack, and Tagesschau timed captions support both modes. A DOM-only live fragment has no reliable end timestamp; the panel explains this limitation and does not invent a pause boundary.

Verification: `node --test chrome-mining/test/*.test.js` and, after building, `python chrome-mining/test/listening-mode.py`. The Chromium fixture tests real playback deadlines, exact held-caption mining, Space, replay, speed changes, Off, seeking, ad and route changes, native tracks and the live-fragment fallback. The Tagesschau and Disney+ fixtures additionally check overlapping TTML cues and delayed native player pauses. The additional `python chrome-mining/test/sentence-panel.py` fixture checks the three-chunk cap, exact cross-chunk mining, translation modes, and history reset. Run `python chrome-mining/test/replay-mode.py` for mode-dependent replay, native YouTube seek arbitration and keyboard focus. No real account, provider, or user profile is used.

### Listening resume fix (v0.2.5)

After clicking a transcript timestamp, Space resumes/pause playback instead of reactivating the selected timestamp and replaying the same sentence. While Listening has automatically paused, Space on a focused timestamp or previous/replay/next control resumes; Enter still activates the control. Text inputs and word mining keep their existing keys. A small backward correction of the media clock no longer re-arms a consumed pause; intentional seeking still resets it.
