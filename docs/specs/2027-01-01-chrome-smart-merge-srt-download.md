# Download the active Smart Merge result as SRT

Problem: the browser add-on can review and edit captions but has no way to save the resulting subtitle track.

Acceptance criteria:
- Show a compact **Download SRT** button beside Change only for an installed Smart Merge result, including a cached result and a capped/partial review. A partial-review download is explicitly marked in its filename and tooltip; unreviewed cues remain original.
- Export the same complete materialized cue track used for playback, including manual edits, accepted support timing and verified gap cues. Preserve overlaps and cue order by start time; round to millisecond SRT resolution. Do not send text to a provider, fetch captions, export translations, or modify any cache or playback state.
- The user must click the button for a local UTF-8 download. Reject stale video/track or inactive results; use a Windows-safe filename based on the title/video ID and language. Release temporary object URLs. No new extension permission or dependency.
- No Android or native bridge changes. Open a focused browser-only PR; no release or deployment until approved.

Validation: Node serializer/filename edge cases, offline real Chromium download bytes, manual edit and partial/cached result behavior, stale activation/route and compact layout; full Chrome regressions and hosted CI.
