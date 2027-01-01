# Compact Subtitle Mine controls below captions

The existing full controls appear above the subtitle and translation, taking attention away from the words the learner is studying. Move the controls below both caption rows, keep the short title, and collapse detailed settings by default.

## Acceptance criteria
- Caption/history and translation appear before all controls. A compact lower toolbar keeps previous/replay/next, Transcript, Settings and any active Smart Merge Change/Download actions visible. The Settings button opens/closes the native caption, CC mode, listening and translation fields below the captions; these fields retain existing values and focus/keyboard behavior. No persistent preference or request for opening/closing Settings.
- Smart Merge configuration/status/review remain independent of Settings visibility, below the caption. Progress/errors/partial review remain visible, and the Change and Download SRT actions remain accessible even when Settings is closed. Source changes, review controls and local download behavior unchanged.
- Avoid duplicate instructional status, use existing dark style and compact wrap; narrow viewport and overlay controls are reachable without page-width overflow. No new UI framework, dependency, API calls or permission.
- Browser-only PR, includes dependency on the SRT feature (PR #36); no merge/deployment until explicitly authorized.

Validation: full Node regressions; real Chromium tests for collapsed/open settings, layout/focus, native caption preferences, listening, translations, sidebar, Smart Merge status/partial/cache/download, and streaming-site overlay.
