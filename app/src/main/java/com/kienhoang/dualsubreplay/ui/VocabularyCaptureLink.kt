package com.kienhoang.dualsubreplay.ui

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import com.kienhoang.dualsubreplay.data.SubtitleSegment

private const val MINE_REQUEST_CODE = 0x5643
private const val VOCABULARY_CAPTURE_PACKAGE = "io.vocabularycapture"
internal const val EXTRA_SELECTED_EXPRESSION = "io.vocabularycapture.extra.SELECTED_EXPRESSION"
internal const val EXTRA_SELECTION_START = "io.vocabularycapture.extra.SELECTION_START"
internal const val EXTRA_SELECTION_END = "io.vocabularycapture.extra.SELECTION_END"

internal data class SubtitleMinePayload(
    val sentence: String,
    val expression: String? = null,
    val start: Int = -1,
    val end: Int = -1,
)

private fun exactRange(
    text: String,
    expression: String,
    start: Int,
    end: Int,
): Boolean =
    expression.isNotBlank() &&
        start >= 0 &&
        start < end &&
        end <= text.length &&
        end - start == expression.length &&
        text.regionMatches(start, expression, 0, expression.length) &&
        !Character.isLowSurrogate(text[start]) &&
        !Character.isHighSurrogate(text[end - 1])

/** Use the actual original-language sentence and the selected row's position, not a first-match search. */
internal fun subtitleMinePayload(
    segment: SubtitleSegment?,
    displayed: String,
    expression: String,
    start: Int,
    end: Int,
): SubtitleMinePayload? {
    val row = segment?.originalText ?: displayed
    val sentence = segment?.sentence
    val rowStart = sentence?.let { if (it.index == 0) 0 else it.cuts.getOrNull(it.index - 1) }
    if (sentence != null && rowStart != null && rowStart >= 0 &&
        rowStart <= sentence.text.length - row.length &&
        sentence.text.startsWith(row, rowStart)
    ) {
        return if (displayed == row && exactRange(row, expression, start, end)) {
            SubtitleMinePayload(sentence.text, expression, rowStart + start, rowStart + end)
        } else {
            SubtitleMinePayload(sentence.text)
        }
    }
    if (row.isBlank()) return null
    return if (displayed == row && exactRange(row, expression, start, end)) {
        SubtitleMinePayload(row, expression, start, end)
    } else {
        SubtitleMinePayload(row)
    }
}

/** A plain-text, package-targeted share. Unknown or invalid ranges are omitted; receiver must review. */
internal fun vocabularyCaptureIntent(payload: SubtitleMinePayload): Intent? {
    if (payload.sentence.isBlank()) return null
    return Intent(Intent.ACTION_SEND)
        .setType("text/plain")
        .setPackage(VOCABULARY_CAPTURE_PACKAGE)
        .putExtra(Intent.EXTRA_TEXT, payload.sentence)
        .apply {
            val expression = payload.expression
            if (expression != null && exactRange(payload.sentence, expression, payload.start, payload.end)) {
                putExtra(EXTRA_SELECTED_EXPRESSION, expression)
                putExtra(EXTRA_SELECTION_START, payload.start)
                putExtra(EXTRA_SELECTION_END, payload.end)
            }
        }
}

/** Obtain the actual Compose host Activity even if the UI uses a themed context wrapper. */
internal fun mineHostActivity(context: Context): Activity? {
    var current = context
    while (current is ContextWrapper) {
        if (current is Activity) return current
        val base = current.baseContext ?: return null
        if (base === current) return null
        current = base
    }
    return current as? Activity
}

/** User-triggered only. No fallback to a browser, chooser or AI request. */
internal fun sendToVocabularyCapture(
    context: Context,
    payload: SubtitleMinePayload,
): Boolean {
    val intent = vocabularyCaptureIntent(payload) ?: return false
    return try {
        val host = mineHostActivity(context)
        // Android exposes getCallingPackage() to the Mine receiver only for
        // result-based launches. Its pinned certificate check establishes the
        // trusted source; the result itself is intentionally ignored.
        if (host != null) {
            @Suppress("DEPRECATION")
            host.startActivityForResult(intent, MINE_REQUEST_CODE)
        } else {
            // Non-Activity callers keep the manual-review share path. Android requires NEW_TASK
            // when launching from an application context; never apply it to the result-based path.
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
        true
    } catch (_: ActivityNotFoundException) {
        false
    } catch (_: SecurityException) {
        false
    }
}
