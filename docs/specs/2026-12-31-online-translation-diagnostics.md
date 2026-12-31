# Online translation diagnostics and compatible response parsing

## Acceptance
- A native/AI provider error is shown as a specific bounded status, not generic failure; no provider content, credential, or text is logged or exposed in errors.
- Existing provider choice, exact-count array contract, quota opt-in, transport limits, one inflight request and no automatic retries remain unchanged. Recovery accepts only explicitly structured, ordered translations; no inference for missing rows. For output validation/size failures, a user's Retry requests only the currently visible caption rather than the failed multi-caption batch.
- The current user's historical local router metadata stores success timings but redacts request and response content, so prior exact response shape cannot be reconstructed. Tests use synthetic provider replies and isolated Chromium/native fixtures only.

## Plan
Map native error categories to actionable Chrome messages; preserve old native status compatibility. Tighten retry scope without adding provider calls or a new dependency. Companion AI Tools PR returns bounded categorical outcomes and handles compatible structured response variants.

## Validation and release
Run 31+ local Node checks and the actual unpacked Chromium translation fixture with provider/refusal/parse/count errors, no auto retries, and successful one-caption recovery. Chrome-only bump 0.2.4, release:skip; no Android change or deployment.
