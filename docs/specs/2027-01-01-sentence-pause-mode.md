# Pause after each sentence

Release intent: release:patch (Android APK only).

## Acceptance

- Settings → Study tools → Play mode includes "Pause after each sentence" separately from
  "Pause after each line". Normal remains the default. The existing preference stores the mode.
- With whole-sentence captions or short phrases, pause once at the spoken sentence ending.
  Resuming plays into the next sentence without seeking back.
- Pause only at punctuated sentence ends, independently of translation units and the Natural
  Subtitle Flow toggle. A grouped unit ending at a readability cap, timing gap or window edge
  is not a sentence end. Multiple independently timed sentences in one row each pause.
  Without sentence punctuation, continue playing; the user can choose line mode instead.
  Live fallback, ads, clips and existing loop/practice precedence stay unchanged.
- Replay-specific pause remains an explicit override; seeking to replay a sentence can pause
  at its end again. No additional polling, AI calls, downloads or permissions.

## Plan and validation

Reuse the existing StudyPlaybackDriver and word timing, with a cached sentence-pause cursor,
and expose the persisted mode through the existing radio choices, search and assistant schema.
Translate the label/description in the existing nine locales. Test real caption preparation
to short rows, continuous/resumed playback, windows, overlap, seeks, line-mode parity
and replay override; exercise selection/persistence in the Android settings UI test.
Run the fork's hosted JVM and APK CI. Physical device and live YouTube remain separate checks.

## Follow-up: premature pause on preview 7

Reproduced from the reported rows "19 Menschen sind in diesem" / "Eisfall bereits gestorben."
with a gap exceeding the translation join limit. Use a distinct cached punctuation/timing plan
on the existing playback clock. Confirm that both subtitle display formats, natural flow on/off,
short clock corrections, explicit replay and rolling windows preserve the pause contract.

Review follow-up: distinguish German ordinals (including dates and chapter numbers) and
multi-part abbreviations from sentence punctuation using neighboring source text, even when
the formatter divided it into rows. Accept German closing quotes and standalone letter
endings; retain true numeric endings. Keep the existing display/translation formatter unchanged.
Validate with real caption preparation and playback ticks in all four display configurations.
