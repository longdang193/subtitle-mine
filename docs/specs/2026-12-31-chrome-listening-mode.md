# Listening mode for the Chrome mining add-on

## Scope
Offer one opt-in persisted selector: Off, Pause after chunk, Pause after sentence. Keep the existing mining, translation, transcript and native caption settings unchanged. Retain the just-heard caption at a pause; resume with Space or native play. No Android, native-bridge, provider, permission or dependency change.

## Timing and lifecycle
Derive raw chunk ends from the existing parsed timed track, merging overlapping intervals so another speaker is not interrupted. Derive sentence ends from reconstructed, punctuation-complete source sentences only at the final text fragment, using the existing word-timed/proportional split. Skip ambiguous overlapping sentence units. Build the compact end arrays at track replacement, not on every refresh. A binary search arms only the next relevant end on the same media clock; the existing caption timer considers the earlier of the display and listening ends. Pause through the same site adapter, never by seeking backward. Hold the last row before the boundary through the native pause event, preserving exact source offsets and preventing any next caption leaking through the suppressed native overlay. Resume, seeks, ads, route or player/track replacement, and unsupported fullscreen clear stale boundary state. No timing is inferred for DOM-only fragments.

## Test contract
- Unit: raw vs complete sentence boundaries, real timed splits, overlap grouping, paused/resumed/replayed/seeked/changed clocks, async native pause settling, Off/empty input.
- Actual unpacked Chromium: default Off; persisted control; chunk boundaries vs sentence boundaries in the same track; exact held source capture and replay; Space; speed change; Off while playing; ad/SPA invalidation; native TextTrack; fragment-only safety. Existing seven synthetic fixtures and performance budgets pass, including the added Tagesschau overlap and delayed Disney native-pause checks.
- Real streaming account playback and provider calls are not part of this verification.
