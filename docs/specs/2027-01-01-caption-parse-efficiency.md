# Caption parsing and timing efficiency

## Problem and scope
Expanding each timed JSON3/SRV3 chunk rescans the prefix of the same cue to
find the next timing anchor. Dense or sparsely anchored cues incur quadratic
work. Caption merging also repeats text cleanup and recompiles constant
regular expressions. This affects initial subtitle preparation and reformatting,
not the playback clock or translation/provider behavior.

## Plan and acceptance
- Advance one next-anchor cursor monotonically; preserve the first later
  supplied offset, including equal, descending and out-of-range values and
  the existing clipping/fallback behavior.
- Reuse fixed regexes and the already cleaned cue text. Use primitive
  timing weights instead of boxing each weight.
- Preserve exact text, word order, times and fallback behavior for JSON3 and
  XML, including sparse offsets, whitespace, markup and multilingual text.
- No new dependencies, persistent cache, settings, threads or changes to
  source handoff. Compare exact outputs against the original implementation
  using synthetic fixtures, plus focused repository tests and hosted CI.
- Measure parser/merger work and allocations with an isolated JVM harness.
  Physical Android latency is not inferred from desktop measurements.

Release intent: next Android release after review; no version bump or auto-release.

## Local validation

Isolated Kotlin 2.2.21 / JDK 21, using the repository's JSON dependency and
a test-only non-CJK tokenizer boundary (no Android or morphology runtime).
All 10 parser tests pass; the exact original and candidate produced the same
digest over 1,800 seeded synthetic JSON3 tracks with mixed/missing/malformed
anchors, multilingual spaced text and whitespace, plus dense/sparse tracks,
merged and split output. The Android suite still covers CJK and real tokenizers.

Median elapsed time and per-operation thread allocations over seven measured
rounds after warm-up; synthetic workloads, not physical-device measurements:

| Workload | Original → candidate ms | Allocated bytes (original → candidate) |
| --- | ---: | ---: |
| 100 dense chunks | 0.147 → 0.132 | 352,257 → 224,073 |
| 1,000 dense chunks | 1.607 → 1.278 | 3,495,273 → 2,215,046 |
| 4,000 dense chunks | 11.023 → 3.860 | 13,921,752 → 8,801,224 |
| 16,000 dense chunks | 117.808 → 18.412 | 55,954,160 → 35,473,632 |
| 16,000 sparse chunks | 108.244 → 7.550 | 26,424,016 → 14,666,744 |
| Merge 4,000 cues | 20.531 → 15.770 | 46,789,630 → 16,165,630 |

The three production files are untouched by the current 12 upstream commits.
The existing upstream merge already conflicts in README, app Gradle and
PlaybackTranslation; this change adds no new conflicted file. No CI gate is
weakened. Nine sync-safety and 40 Chrome tests pass locally.
