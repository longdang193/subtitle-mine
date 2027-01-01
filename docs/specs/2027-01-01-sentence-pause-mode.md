# Pause after each sentence

Release intent: release:patch (Android APK only).

## Acceptance

- Settings → Study tools → Play mode includes "Pause after each sentence" separately from
  "Pause after each line". Normal remains the default. The existing preference stores the mode.
- With whole-sentence captions or short phrases, pause once at the final displayed row of
  the existing sentence unit. Resuming plays into the next sentence without seeking back.
- Keep the existing caption preparation and timing; when the caption track has no known
  sentence grouping (including natural subtitle flow off), use its line boundaries.
  Live fallback, ads, clips and existing loop/practice precedence stay unchanged.
- Replay-specific pause remains an explicit override; seeking to replay a sentence can pause
  at its end again. No additional polling, AI calls, downloads or permissions.

## Plan and validation

Reuse the existing StudyPlaybackDriver and SentenceSlice row index/cut count, and expose
the persisted mode through the existing radio choices, search and assistant schema.
Translate the label/description in the existing nine locales. Test real caption preparation
to short rows, continuous/resumed playback, windows, overlap, seeks, line-mode parity
and replay override; exercise selection/persistence in the Android settings UI test.
Run the fork's hosted JVM and APK CI. Physical device and live YouTube remain separate checks.
