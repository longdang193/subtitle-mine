# Bounded Smart Merge anchor partition

## Scope

Browser-only, no dependencies or provider changes. The owner requested independent review and improvement of Smart Merge. Exact primary text, timings, audio provenance, and lexical/factual safety remain authoritative.

## Problem and approach

Unique, exact anchors should constrain local alignment, not connect unrelated caption groups because of tiny timing overlaps. Consume corroborated, monotonic one-to-one anchors before forming overlap components. Do not copy support that straddles a resolved anchor. For small many-to-many split components with equal token lengths, substantial positional agreement and overlapping source intervals, map each support token span to its corresponding primary chunk; otherwise retain primary. Prevent a support-only duplicate from being inserted twice when its identical text overlaps an already accepted gap cue.

This borrows the anchor-then-local-alignment principle from [Bertalign](https://github.com/bfsujason/bertalign) (Liu and Zhu, 2022), not its multilingual embedding or DP implementation. All checks remain local, bounded, and text-source attributable.

## Acceptance / validation

- A 72-cue continuous fixture with a 200ms support offset, 71 exact unique matches, and one discrepancy exposes the discrepancy once rather than suppressing it in an oversized component.
- 3:2 regrouped captions with a safe punctuation-only difference expose precisely the corresponding alternative while preserving all primary bounds; uncertain regroupings do not create candidates.
- Two overlapping identical support-only gap cues produce at most one addition; adjacent distinct cues survive.
- Existing signed facts, ambiguous lexical changes, drift, duplicate, cache, and transcript tests pass. No live requests, no deployment, no additional model.

Release intent: browser only; APK unchanged. Independent isolated patch for integration/review; no push or merge.

Validation evidence (8c60a36 vs isolated candidate; synthetic): 72-cue fixture admitted 0 -> 1 discrepancy; 1,802 contiguous shifted cues with 18 discrepancies admitted 0 -> 18 while every primary cue and timestamp remained identical. Warmed alternating VM benchmark median 12.33 -> 10.64 ms (45 timed iterations each; before local-corroboration hardening, no browser/real-video claim). Regrouping 0 -> 1 safe punctuation candidate; overlapping gap fixture 3 -> 2 insertions (one duplicate suppressed, adjacent distinct preserved). Final Node suite 85/85 pass. No installed-browser, source/media, provider, or deployment activity. New plans only; cached results are not silently reprocessed.
