# Subtitle Mine for Chrome
A small personal-use Chrome Manifest V3 extension for YouTube. The approved workflow shows original captions below the player; clicking a word or dragging a phrase pauses playback and sends the complete available source sentence, selected expression and exact range to the existing Windows AI Tools Vocabulary Capture window. Space resumes playback while the Subtitle Mine panel has focus. Editable fields and native YouTube shortcuts are left alone.

Build: `node chrome-mining/build.js`. Load the resulting `build/chrome-mining` folder via Chrome > Extensions > Developer mode > Load unpacked. To enable handoff, install the matching Windows AI Tools bridge and reload AI Tools (see the bridge README in ai-tools-ahk-src). The fixed public manifest key provides a stable extension ID; it is not a signing secret. Do not run both caption extensions simultaneously.

Uses the existing Linami/Subtitle Mine original caption capture hook and parser, not a separate downloader. YouTube CC must be available; incomplete source is reviewed as actual cue text, never AI-generated punctuation. No API credentials, translation, Anki access, background network listener or external service. Click only opens a review window, not a paid provider call. Fullscreen uses ordinary YouTube captions. Synthetic tests do not establish live YouTube compatibility.

## Verification

Run `node --test chrome-mining/test/*.test.js`. For the offline Windows integration test, build first and run `python chrome-mining/test/integration-windows.py PATH_TO_AI_TOOLS_CHECKOUT` with Python Playwright, pywin32, Chromium and ffmpeg installed. It compiles the host, uses an isolated AHK configuration and a synthetic caption/video fixture, temporarily registers the Chromium native host, and removes that registration afterwards. It refuses to run if another bridge or that registration is already active. The real user settings and Anki collection are not used.
