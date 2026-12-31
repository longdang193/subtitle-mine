# Fork translation hot-path efficiency

## Status
Implemented (owner requested another optimization pass; hosted CI pending).

## Context and goals
Applying cached upgrades to a playback window repeatedly scans and copies the same list. Sentence slicing counts the same sorted boundary list inside nested scans. Reduce local CPU and temporary allocations while leaving translation quality, request budgets, caching, seek behavior, and UI unchanged.

## Plan and acceptance criteria
- Index sentence membership only when an upgrade is available; copy a window at most once per pass, preserving unchanged row identity and no-change list identity.
- Score candidate translation boundaries using their sorted indices instead of counting the same boundaries repeatedly. Preserve tie ordering, punctuation, prefix and fallback policies exactly.
- Compare pre/post outputs on deterministic multilingual and repeated-sentence fixtures, including partial windows and no-op upgrades; run the existing focused JUnit suites and hosted fork CI.
- No dependencies, network calls, background jobs, version bumps, or upstream workflow changes. Keep the patch isolated to translation helpers for upstream compatibility.

## Release intent
APK patch; no release or merge requested.

## Results
- 36 focused JVM tests passed on both revisions (translation upgrades, slicing, prefetch, cancellation). The local harness compiled the actual affected Kotlin sources with existing coroutine/JUnit jars; Android resources and the unrelated CJK analyzer were stubbed. Hosted Android CI remains required.
- Deterministic differential comparison (seed 139): 6,000 multilingual slicing cases plus 600 128-row upgrade windows, including partial/repeated sentences; outputs and unchanged-row/list identities matched exactly.
- A 128-row all-upgrade batch now makes one full list copy instead of 128. JVM thread allocations measured 95,232 → 28,240 bytes per batch (70% reduction); 50-token slicing measured 31,496 → 29,449 bytes. The no-upgrade path differed by only 40 bytes. These are synthetic desktop JVM measurements, not mobile latency claims.
