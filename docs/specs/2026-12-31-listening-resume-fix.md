# Listening playback stuck at adjacent sentence timestamps

## Evidence and cause
At the reported 4:39 position, the screenshot showed two adjacent transcript cues labeled 4:39, the second timestamp focus ring, and the previous sentence held. The live tab had paused at 4:40 with the Listening status "Paused after sentence · Space to resume". The old key router excluded buttons, so a focused timestamp's normal Space activation called transcriptSeek again rather than playback. The actual unpacked Chromium baseline reproduced the same loop: expected next pause at 5.5 seconds, stopped again at 4.0133 seconds. A separate deterministic controller probe reproduced a second re-arm path: after consuming 279.8, a paused clock correction from 279.805 to 279.790 cleared the held boundary and rearmed 279.8 on resume. This is a demonstrated controller defect, not proof the user's actual video clock had that correction.

## Fix
Hand focus back to the existing playback panel after successful transcript navigation. If Listening is paused and a navigation control is focused, Space resumes and Enter keeps its native activation; other controls, editing and word mining retain the previous behavior. Track the last consumed boundary for backward clock corrections near the consumed boundary (100 ms tolerance); explicit seek/track/mode/route resets still rearm eligible boundaries. No new timer, request, permission, dependency or native bridge change.

## Verification
The regression fixture verifies the focused timestamp cannot seek backward on Space and preserves the same-second rows, explicit Enter seeking, and navigation control Space handling. Unit check verifies jitter, explicit replay/seek and next-boundary progression. Existing caption, all four supported site adapters, translation, sidebar and performance fixtures are retained. Offline silent synthetic media only; no live provider call or modification of the user's video.

The full regression run also exposed an existing translation fixture race: enabling Site mode restored the previous Italian target before the request-count checkpoint, but its asynchronously received request could be counted after the checkpoint (actual `[it,en,fr,it,en]` versus expected `[en,fr,it,en]`). Wait for that initial Italian result before taking the count. No translation production behavior changes.
