package com.kienhoang.dualsubreplay.ui

import com.kienhoang.dualsubreplay.data.SentenceSlice
import com.kienhoang.dualsubreplay.data.SubtitleSegment
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class VocabularyCaptureLinkTest {
    @Test
    fun repeatedWordUsesTheSelectedRowAndUtf16Offsets() {
        val sentence = "💡 Ich mag Tee; ich mag Kaffee."
        val row = "ich mag Kaffee."
        val rowStart = sentence.indexOf(row)
        val cue = SubtitleSegment(1, 0, 1000, row, sentence = SentenceSlice(sentence, listOf(rowStart), 1))
        val start = row.indexOf("mag")
        assertEquals(
            SubtitleMinePayload(sentence, "mag", rowStart + start, rowStart + start + 3),
            subtitleMinePayload(cue, row, "mag", start, start + 3),
        )
    }

    @Test
    fun exactMultiwordSelectionRetainsWhitespaceAndPunctuation() {
        val cue = SubtitleSegment(1, 0, 1000, "Das ist sehr  gut!")
        assertEquals(
            SubtitleMinePayload(cue.originalText, "sehr  gut", 8, 17),
            subtitleMinePayload(cue, cue.originalText, "sehr  gut", 8, 17),
        )
    }

    @Test
    fun unavailableSentenceFallsBackToOriginalCue() {
        val cue = SubtitleSegment(1, 0, 1000, "schon wieder", sentence = SentenceSlice("other", listOf(4), 1))
        assertEquals(
            SubtitleMinePayload(cue.originalText, "wieder", 6, 12),
            subtitleMinePayload(cue, cue.originalText, "wieder", 6, 12),
        )
    }

    @Test
    fun invalidSelectionKeepsOriginalContextWithoutExpression() {
        val cue = SubtitleSegment(1, 0, 1000, "Hallo Welt")
        assertEquals(SubtitleMinePayload(cue.originalText), subtitleMinePayload(cue, cue.originalText, "Welt", 0, 4))
        assertEquals(SubtitleMinePayload(cue.originalText), subtitleMinePayload(cue, "Hello world", "world", 6, 11))
        assertNull(subtitleMinePayload(null, "  ", "", 0, 0))
    }

    @Test
    fun invalidSurrogateSliceIsNotAnExpression() {
        val cue = SubtitleSegment(1, 0, 1000, "💡 test")
        assertEquals(
            SubtitleMinePayload(cue.originalText),
            subtitleMinePayload(cue, cue.originalText, cue.originalText.substring(0, 1), 0, 1),
        )
    }
}
