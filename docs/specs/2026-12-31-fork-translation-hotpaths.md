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

## Sparse-window review follow-up
The reviewer observed that indexing every row for a single cached sentence increases allocations. The first cached split sentence now scans for matches; only the second matching cached sentence triggers a full index. Unrelated cuts are not hashed in the single-sentence case. Lookup order and identity guarantees are unchanged.

Validation: the added regression failed at c409557 (252 unrelated cut hashes), then passed after the fix (zero). All 37 focused JVM tests pass; the 6,600-case differential checksum remains identical to main. On a synthetic 128-row / 64-sentence window, sparse per-pass allocation was 39,612 bytes on main, 45,000 at c409557, and 39,889 after this fix (<1% above main); dense allocation was 158,784, 120,472, and 125,120 bytes respectively (21% below main). Exact measurements vary by JVM/JIT; no mobile timing claim.
