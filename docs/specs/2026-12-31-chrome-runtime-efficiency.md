# Chrome runtime efficiency

## Status
Validated in offline Chromium, owner requested optimization of the deployed add-on (2026-12-31).

## Goals and non-goals
Reduce repeated DOM discovery, translation rendering and transcript row allocations while preserving caption timing, source provenance, exact mining, and existing provider choices. No extra permissions, dependencies, storage or paid API calls. Do not change Android, the existing AHK bridge or the public payload.

## Plan / acceptance
- Filter unrelated page messages before player/context reads. Reuse one synchronous refresh snapshot rather than repeatedly querying players/ads. Always validate live context independently for user actions and asynchronous results.
- Avoid identical translation DOM writes, memoize the current site alignment by immutable track and cue identity, and release local translator resources when switching away. Preserve retry, cache bounds and asynchronous invalidation.
- Reconcile visible transcript rows by cue identity rather than recreating the whole page. Retain the existing 60-row limit, bounded observed history, current highlighting, search, translation updates and keyboard/pointer behavior.
- Instrument an offline unpacked Chromium fixture against the baseline and final head, reporting actual operation counts rather than speculative latency. Run all existing Chrome unit and six browser fixtures plus runtime regression. No new UI or release of APK.
- Release intent: Chrome-only (release:skip); no APK, new native installation or production deployment without approval.

## Results
Implemented Chrome v0.2.3; actual isolated Chromium comparative fixture against main 17bce6b1 (v0.2.2), same synthetic video and captions:

| Scenario | Baseline | Optimized |
|---|---:|---:|
| 201 unrelated messages: player/ad reads | 201 / 201 | 0 / 0 |
| 201 unrelated messages: URL parses | 603 | 0 |
| 100 stable refreshes: player/ad reads | 300 / 400 | 100 / 100 |
| 100 stable refreshes: URL parses, site alignments | 501 / 100 | 0 / 0 |
| 100 stable refreshes: translation DOM mutations | 300 | 0 |
| 100 stable refreshes: median synchronous elapsed, seven samples | 5.3 ms | 1.2–1.9 ms across repeated runs |
| 45 new live fragments: DOM elements created | 9,810 | 585 |
| 45 new live fragments: player/ad reads | 360 / 360 | 90 / 45 |
| First row and focused word retained | No | Yes |

Operation counts are deterministic fixture measurements; elapsed timing is illustrative for this desktop and not a general latency guarantee. Also verified 200-fragment cap and disappearance of native target translations while the source cue is inactive. Local mode switches release the active model while preserving reusable cached strings. 31 existing Node tests and all seven Chromium fixtures passed (including the new performance regression). No new dependency, permissions, actual provider requests, production browser or APK deployment.
