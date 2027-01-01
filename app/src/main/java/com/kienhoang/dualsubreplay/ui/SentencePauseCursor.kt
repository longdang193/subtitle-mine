package com.kienhoang.dualsubreplay.ui

import com.kienhoang.dualsubreplay.data.SubtitleMerger
import com.kienhoang.dualsubreplay.data.SubtitleSegment

/**
 * Listening boundaries are punctuation/timing evidence, not translation units or display rows.
 * Unknown/unfinished phrases do not manufacture a sentence ending. In particular a long
 * silence, a rolling-window edge, or a readability limit is not evidence that speech ended.
 */
internal class SentencePauseCursor {
    private var rows: List<SubtitleSegment>? = null
    private var boundaries = emptyList<Long>()
    private var observedThrough: Long? = null

    fun reset() {
        rows = null
        boundaries = emptyList()
        observedThrough = null
    }

    /** Rebuild only on a changed window; ticks perform one binary search, never reparsing captions. */
    fun sample(tick: StudyTick): StudyAction? {
        if (rows !== tick.segments) {
            rows = tick.segments
            boundaries = sentencePauseBoundaries(tick.segments)
        }
        val time = tick.timeMs
        val previous = observedThrough
        // Resume and small clock corrections must not ask for a consumed boundary again.
        observedThrough = maxOf(previous ?: time, time)
        if (tick.paused || previous == null || time <= previous) return null
        val earliest = maxOf(previous + STUDY_PAUSE_LEAD_MS + 1, time - STUDY_CATCH_UP_MS + 1)
        val index = boundaries.binarySearch(earliest).let { if (it >= 0) it else -it - 1 }
        val end = boundaries.getOrNull(index) ?: return null
        return StudyAction.Pause.takeIf { end <= time + STUDY_PAUSE_LEAD_MS }
    }
}

private val sentenceMark = Regex("[.!?。！？]")
private val closingMarks = setOf('"', '\'', '’', '”', '»', ')', ']', '}', '」', '』', '】', '）')
private val commonAbbreviations = setOf("dr", "prof", "mr", "mrs", "ms", "nr", "bzw", "ca", "etc", "vs", "z", "b", "u", "a")

/** Favor an explicit terminal mark; an ellipsis or familiar abbreviation alone is ambiguous. */
private fun endsListeningSentence(text: String): Boolean {
    val end = text.trimEnd { it.isWhitespace() || it in closingMarks }
    val last = end.lastOrNull() ?: return false
    if (last in "!?。！？") return true
    if (last != '.' || end.endsWith("...")) return false
    val token = end.dropLast(1).takeLastWhile { it.isLetter() }.lowercase()
    return token !in commonAbbreviations
}

/** Source word timestamps are kept by the existing splitter; untimed rows use its bounded estimate. */
internal fun sentencePauseBoundaries(rows: List<SubtitleSegment>): List<Long> =
    rows.flatMap { row ->
        if (!sentenceMark.containsMatchIn(row.originalText)) return@flatMap emptyList()
        SubtitleMerger.splitAtSentenceEnds(listOf(row)).mapNotNull { part ->
            if (!endsListeningSentence(part.originalText) || part.endMs <= part.startMs) return@mapNotNull null
            val spokenEnd = timedSentenceEnd(part)
            spokenEnd.takeIf { it > part.startMs }
        }
    }.distinct().sorted()

/** A partial word map cannot time a terminal word that it never covered. Use the row's end then. */
private fun timedSentenceEnd(part: SubtitleSegment): Long {
    val last = part.words.lastOrNull() ?: return part.endMs
    val token = last.text.trimEnd { !it.isLetterOrDigit() }
    val text = part.originalText.trimEnd { !it.isLetterOrDigit() }
    return if (token.isNotBlank() && text.endsWith(token, ignoreCase = true)) {
        last.endMs.coerceIn(part.startMs, part.endMs)
    } else {
        part.endMs
    }
}
