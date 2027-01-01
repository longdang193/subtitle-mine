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

// German uses “ and ‘ as closing marks; both orientations of guillemets also occur.
// Match the punctuation with its closing marks so the same logic works inside or across rows.
private val sentenceMark = Regex("""([.!?。！？]+)["'’‘“”»«)\]}」』】）]*""")
private val commonAbbreviations = setOf("dr", "prof", "mr", "mrs", "ms", "nr", "bzw", "ca", "etc", "vs", "usw")
private val precedingInitial = Regex("""(?:^|[^\p{L}\p{N}])\p{L}\.\s*\p{L}$""")
private val followingInitial = Regex("""^\p{L}\.(?:\s|$)""")
private val bareOrdinal = Regex("""^\d{1,3}$""")
private val ordinalLead = Regex(
    """(?:^|\s)(?:am|im|zum|vom|beim|der|die|das|den|dem|des|ein(?:e[rmns]?)?|mein(?:e[rmns]?)?|sein(?:e[rmns]?)?|ihr(?:e[rmns]?)?)\s+\d+$""",
    RegexOption.IGNORE_CASE,
)
private val germanMonths = setOf(
    "januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember",
)
private const val CONTEXT_CHARACTERS = 96

/** A period is evidence, not proof: decimals, ordinal dates and abbreviated initials can continue. */
private fun isSentenceEnd(
    match: MatchResult,
    text: String,
    previous: String,
    next: String,
): Boolean {
    val punctuation = match.groupValues[1]
    val offset = match.range.last + 1
    // Do not split decimals, domains, or periods embedded in a token. CJK sentences need no space.
    val following = text.getOrNull(offset)
    if (following != null && !following.isWhitespace() && punctuation.none { it in "。！？" }) return false
    if (punctuation.any { it in "!?。！？" }) return true
    if (punctuation != ".") return false // Ellipsis alone is not a reliable end.

    val before = text.substring((match.range.first - CONTEXT_CHARACTERS).coerceAtLeast(0), match.range.first)
    val left = (previous.takeLast(CONTEXT_CHARACTERS) + " " + before).trim().takeLast(CONTEXT_CHARACTERS)
    val right = text.substring(offset, minOf(text.length, offset + CONTEXT_CHARACTERS))
        .trimStart().ifEmpty { next.take(CONTEXT_CHARACTERS).trimStart() }
    val token = left.takeLastWhile(Char::isLetter)
    val lowerToken = token.lowercase()
    if (lowerToken in commonAbbreviations) return false
    // A German street abbreviation before its house number is not a sentence ending.
    if (lowerToken.endsWith("str") && right.firstOrNull()?.isDigit() == true) return false
    // A standalone letter can end a sentence ("Vitamin A."). Only a sequence of dotted
    // initials, such as "z. B." or "u. a.", is evidence of an abbreviation.
    if (token.length == 1 && (precedingInitial.containsMatchIn(left) || followingInitial.containsMatchIn(right))) return false
    if (left.lastOrNull()?.isDigit() == true && right.isNotEmpty()) {
        val nextWord = right.takeWhile(Char::isLetter)
        if (nextWord.isNotEmpty() &&
            (nextWord.first().isLowerCase() || nextWord.lowercase() in germanMonths ||
                ordinalLead.containsMatchIn(left) || bareOrdinal.matches(left))
        ) return false
    }
    return true
}

/** Source word timestamps are kept by the existing splitter; untimed rows use its bounded estimate. */
internal fun sentencePauseBoundaries(rows: List<SubtitleSegment>): List<Long> =
    rows.flatMapIndexed { index, row ->
        val text = row.originalText.trim()
        val previous = rows.getOrNull(index - 1)?.originalText.orEmpty()
        val next = rows.getOrNull(index + 1)?.originalText.orEmpty()
        val offsets = sentenceMark.findAll(text)
            .filter { isSentenceEnd(it, text, previous, next) }
            .map { it.range.last + 1 }.toList()
        if (offsets.isEmpty()) return@flatMapIndexed emptyList()

        // Split only at confirmed boundaries, not at every period. This leaves the shared
        // display/translation formatter unchanged and keeps actual word timing when available.
        var start = 0
        val chunks = (offsets + text.length).distinct().map { end ->
            text.substring(start, end).trim().also { start = end }
        }.filter(String::isNotEmpty)
        val parts = if (chunks.size == 1) listOf(row) else SubtitleMerger.buildSplitSegments(row, chunks)
        var cursor = 0
        parts.mapNotNull { part ->
            val partText = part.originalText.trim()
            val found = text.indexOf(partText, cursor)
            if (found < 0) return@mapNotNull null
            cursor = found + partText.length
            // A word that straddles a proposed split can prevent the timing helper from
            // splitting there. Never infer a new stop merely because a part ended.
            if (offsets.binarySearch(cursor) < 0 || part.endMs <= part.startMs) return@mapNotNull null
            timedSentenceEnd(part).takeIf { it > part.startMs }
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
