# Chrome transcript sidebar

## Status
Validated with offline Chromium fixtures (owner approved interactive prototype, 2026-12-31).

## Behavior
- Collapsible transcript alongside the video on wide YouTube layouts; compact inline alternative on narrow layouts, and a bounded side panel for streaming overlays.
- Search source text and already available translations, follow playback, jump to current cue, seek using existing adapter, click or drag expressions and mine the available complete sentence through the existing bridge.
- Full timed track when available; otherwise bounded observed-fragment history with no fabricated future captions or unsafe seek. Clear history on source/episode/ad/seek invalidation. Do not retain captions on disk.
- Use existing translation settings and caches only; the sidebar never schedules translation work, adds a provider, or changes the existing caption line. Keep original range validation, native captions, and Space behavior.

## Plan / acceptance
1. Add bounded transcript UI with per-page rows, shared word segmentation, keyboard and pointer mining, search and follow.
2. Connect existing source lifecycle, adapter seek and exact capture; reject stale selections.
3. Expose read-only translation cache results; no extra AI requests. Validate actual unpacked extension on synthetic fixtures, including route/track change, narrow layout, fragment history and paid-call count.
4. Update Chrome README. Release intent: `release:skip` (Chrome only; no APK or native bridge changes).

## Results
Implemented Chrome v0.2.2. Thirty-one existing Node tests and all six isolated Chromium fixtures passed (including the new sidebar fixture). Desktop and narrow layout inspected. Sidebar uses at most 60 rendered rows, 120 cached word segmentations and 200 observed fragments, without additional translation requests. No real signed-in streaming session, live provider, production native bridge, or Android APK tested or changed.
