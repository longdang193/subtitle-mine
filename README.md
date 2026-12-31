# Subtitle Mine

Personal Android language-learning fork of [Linami (formerly DualSub Replay)](https://github.com/hoangkien1703/dual-sub-replay), by Hoang Trung Kien and contributors. Independently maintained; not an official Linami release or endorsed by its maintainers. Original MIT license and third-party notices remain intact.

## Mine a subtitle

- On the original-language subtitle, tap a word or select a phrase, then tap **Mine** in the configurable tap bar.
- Subtitle Mine shares the complete available original sentence and exact selected range to [Vocabulary Capture](https://github.com/longdang193/vocabulary-capture). If the source cannot establish the full sentence or selection, it sends the actual cue without inventing text.
- The sender uses Android's result-based activity launch so the updated Vocabulary Capture receiver can authenticate the actual caller and its public signing certificate. With Smart Mine enabled in Vocabulary Capture, a verified complete subtitle sentence triggers one whole-sentence vocabulary generation. Otherwise the existing review panel opens. No AI request or Anki write is made by Subtitle Mine itself; + Add expression in the receiver retains the exact selected term. Older receiving versions still accept a normal text share.

## Chrome subtitle mining

[Subtitle Mine for Chrome](chrome-mining/README.md) shows original subtitles below YouTube videos and opens the existing Windows AI Tools Vocabulary Capture review window with the full available sentence and selected expression. This separate lightweight extension reuses the original caption hook and parser, with optional subtitle translations but without loading dictionaries or direct Anki integration.

## Build status

The app identity is `io.vocabularycapture.subtitlemine`; it can coexist with upstream Linami and is manually updated. Upstream app updates, remote switch/message polling and background Explore catalog refresh are not enabled for this distinct package. Explore uses the catalog bundled with each manually published APK. Check [Releases](https://github.com/longdang193/subtitle-mine/releases) for verified preview APKs and their limitations. Previews use a separate test signing key; an existing installation can only be updated by an APK signed with the same key. Never replace the official Linami app or publish signing material.

The original app's architecture and build requirements are preserved: Android SDK 37.2, JDK 21 for the pinned Gradle daemon (Java 17 source compatibility), and the pinned Gradle wrapper. See [the upstream build and user documentation](https://github.com/hoangkien1703/dual-sub-replay) for inherited functionality. This fork is tested against synthetic captions only; native device and live YouTube behavior need verification.

## Maintain the fork

Keep `main` as the maintained Subtitle Mine fork. The **Sync upstream** workflow runs daily at 04:17 UTC (or manually on `main`). It fetches Linami's `main`; if already incorporated it exits without a build. Otherwise it creates a merge candidate and dispatches the existing read-only validation workflow. It advances `main` only after the exact candidate's Android build and tests pass, using an exact-base lease and fast-forward ancestry. Merge conflicts, changed automation definitions, failed tests and concurrent changes stop the run and require review (see its Actions summary). No release, signing key or message is published or used by the sync.

Resolve blocked updates on a separate branch and run the validation checks before merging. Preserve this fork's README, identity and Mine handoff. Do not run upstream publishing, signing, remote messaging or Play workflows from this fork.

```sh
./gradlew testDebugUnitTest --tests '*VocabularyCaptureLinkTest'
./gradlew assembleDebug
```

The upstream [MIT license](LICENSE), [third-party notices](THIRD_PARTY_NOTICES.md) and [privacy overview](PRIVACY.md) apply to inherited source. The Mine action is a local Android share to the named receiver, not an upload to a Subtitle Mine service.

### Manual fork build

The **Subtitle Mine validation and manual APK build** workflow can be run on a selected branch of this fork using GitHub Actions → Run workflow. It assembles the app, verifies the
full JVM unit suite (including the five focused Mine tests), compiles Android instrumentation checks, and retains an APK, checksum, signing report and exact
source commit as a workflow artifact. It never publishes a release or sends
messages automatically. For a published preview, re-sign this checked APK using
the separately retained fork signing key and verify the certificate before
publishing. The CI debug signature is only for build verification, not future
in-place upgrades.

Upstream workflow files are preserved as inactive references under
`.github/upstream-workflows/`. Keep upstream publishing, messaging, signing,
Play, and scheduled workflows inactive in the fork when integrating updates;
only fork validation and safe upstream synchronization belong in `.github/workflows/`. PRs and automatic sync candidates are validated without retaining APK artifacts; manual builds still retain them.
