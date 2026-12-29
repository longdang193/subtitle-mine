# Subtitle Mine

Personal Android language-learning fork of [Linami (formerly DualSub Replay)](https://github.com/hoangkien1703/dual-sub-replay), by Hoang Trung Kien and contributors. Independently maintained; not an official Linami release or endorsed by its maintainers. Original MIT license and third-party notices remain intact.

## Mine a subtitle

- On the original-language subtitle, tap a word or select a phrase, then tap **Mine** in the configurable tap bar.
- Subtitle Mine shares the complete available original sentence and exact selected range to [Vocabulary Capture](https://github.com/longdang193/vocabulary-capture). If the source cannot establish the full sentence or selection, it sends the actual cue without inventing text.
- The receiver opens its existing review flow; no automatic AI calls or Anki writes are added by the sender. The exact-selection receiver is being developed in [Vocabulary Capture PR #7](https://github.com/longdang193/vocabulary-capture/pull/7). The EPUB-only beta does not have that receiver and uses a separate package.

## Build status

The app identity is `io.vocabularycapture.subtitlemine`; it can coexist with upstream Linami and is manually updated. Upstream app updates and remote switch/message polling are not enabled for this distinct package. Check [Releases](https://github.com/longdang193/subtitle-mine/releases) for verified preview APKs and their limitations. Previews use a separate test signing key; an existing installation can only be updated by an APK signed with the same key. Never replace the official Linami app or publish signing material.

The original app's architecture and build requirements are preserved: Android SDK 37.2, JDK 21 for the pinned Gradle daemon (Java 17 source compatibility), and the pinned Gradle wrapper. See [the upstream build and user documentation](https://github.com/hoangkien1703/dual-sub-replay) for inherited functionality. This fork is tested against synthetic captions only; native device and live YouTube behavior need verification.

## Maintain the fork

Keep `main` as the maintained Subtitle Mine fork. Merge new upstream changes through a separate branch, resolve only relevant conflicts, and repeat the focused tests before building a new APK. Do not run upstream publishing, signing, remote messaging or Play workflows from this fork.

```sh
./gradlew testDebugUnitTest --tests '*VocabularyCaptureLinkTest'
./gradlew assembleDebug
```

The upstream [MIT license](LICENSE), [third-party notices](THIRD_PARTY_NOTICES.md) and [privacy overview](PRIVACY.md) apply to inherited source. The Mine action is a local Android share to the named receiver, not an upload to a Subtitle Mine service.

### Manual fork build

The **Subtitle Mine manual APK build** workflow can be run on this fork's main
branch using GitHub Actions → Run workflow. It assembles the app, verifies the
five focused Mine tests and retains an APK, checksum, signing report and exact
source commit as a workflow artifact. It never publishes a release or sends
messages automatically. For a published preview, re-sign this checked APK using
the separately retained fork signing key and verify the certificate before
publishing. The CI debug signature is only for build verification, not future
in-place upgrades.

Upstream workflow files are preserved as inactive references under
`.github/upstream-workflows/`. Keep upstream publishing, messaging, signing,
Play, and scheduled workflows inactive in the fork when integrating updates;
only the manual fork build belongs in `.github/workflows/`.
