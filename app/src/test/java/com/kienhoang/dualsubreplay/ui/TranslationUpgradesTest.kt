package com.kienhoang.dualsubreplay.ui

import com.kienhoang.dualsubreplay.data.SentenceSlice
import com.kienhoang.dualsubreplay.data.SubtitleSegment
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

internal fun withUpgrades(
    rows: List<SubtitleSegment>,
    lookup: (String) -> String?,
): List<SubtitleSegment> = withUpgrades(rows, TranslationUpgrades(MutableStateFlow(0L), lookup = lookup))

/** Translate with AI shows Google's lines first; each sentence takes the AI's when it arrives (owner request 2026-10-28). */
class TranslationUpgradesTest {
    private val sentence = "The reality is that two different things are happening at once right now."
    private val cut = sentence.indexOf("happening")
    private val prefix = sentence.substring(0, cut).trim()

    private val googleRows =
        listOf(
            SubtitleSegment(0, 0, 2_000, prefix, sentence = SentenceSlice(sentence, listOf(cut), 0), translatedText = "Thực tế là hai"),
            SubtitleSegment(
                1,
                2_000,
                4_000,
                sentence.substring(cut),
                sentence = SentenceSlice(sentence, listOf(cut), 1),
                translatedText = "điều khác nhau đang xảy ra.",
            ),
            SubtitleSegment(2, 4_000, 5_000, "On one side, we have the CVEs.", translatedText = "Một bên, chúng tôi có CVE."),
            SubtitleSegment(3, 5_000, 6_000, "Not translated yet."),
        )

    private val ai =
        mapOf(
            sentence to "Thực tế là có hai chuyện khác nhau đang diễn ra cùng lúc.",
            prefix to "Thực tế là có hai chuyện khác nhau",
            "Not translated yet." to "Chưa dịch.",
        )

    @Test fun theAiTranslationReplacesGooglesRowsAndFillsEmptyOnes() {
        val upgraded = withUpgrades(googleRows) { ai[it] }
        assertEquals("Thực tế là có hai chuyện khác nhau", upgraded[0].translatedText)
        assertEquals("đang diễn ra cùng lúc.", upgraded[1].translatedText)
        // The AI has not written this line yet: Google's stays.
        assertEquals("Một bên, chúng tôi có CVE.", upgraded[2].translatedText)
        assertEquals("Chưa dịch.", upgraded[3].translatedText)
    }

    @Test fun rowsAlreadyShowingTheAiTranslationStayAsTheyAre() {
        val upgraded = withUpgrades(googleRows) { ai[it] }
        // Without the prefix the cut would be proportional; the shown rows already read as the AI's, so they are kept.
        val again = withUpgrades(upgraded) { if (it == prefix) null else ai[it] }
        assertSame(upgraded, again)
    }

    @Test fun partialAndRepeatedSentencesUpgradeTogetherWithoutChangingOtherRows() {
        val first = googleRows[0]
        val second = googleRows[1]
        // A window can start mid-sentence and contain the same sentence again later.
        val rows = listOf(second, googleRows[2], first.copy(id = 4), second.copy(id = 5), googleRows[3])
        val upgraded = withUpgrades(rows) { ai[it] }
        assertEquals("đang diễn ra cùng lúc.", upgraded[0].translatedText)
        assertEquals("Thực tế là có hai chuyện khác nhau", upgraded[2].translatedText)
        assertEquals("đang diễn ra cùng lúc.", upgraded[3].translatedText)
        assertEquals("Chưa dịch.", upgraded[4].translatedText)
        assertSame(rows[1], upgraded[1])
        assertEquals(second.translatedText, rows[0].translatedText)
    }

    @Test fun aSingleCachedSentenceDoesNotIndexUnrelatedRows() {
        var unrelatedHashes = 0
        val unrelatedCuts =
            object : AbstractList<Int>() {
                override val size = 1
                override fun get(index: Int): Int = 4
                override fun hashCode(): Int {
                    unrelatedHashes++
                    return super.hashCode()
                }
            }
        val unrelated = List(126) { i ->
            val text = "Row $i is not cached."
            SubtitleSegment(i + 2L, i * 1000L, (i + 1) * 1000L, text, sentence = SentenceSlice(text, unrelatedCuts, 0))
        }
        val rows = googleRows.take(2) + unrelated
        val upgraded = withUpgrades(rows) { ai[it] }
        assertEquals("Thực tế là có hai chuyện khác nhau", upgraded[0].translatedText)
        assertEquals("đang diễn ra cùng lúc.", upgraded[1].translatedText)
        assertEquals(0, unrelatedHashes)
        unrelated.indices.forEach { i -> assertSame(unrelated[i], upgraded[i + 2]) }
    }

    @Test fun denseWindowUpgradesAllRowsWithoutMutatingTheInput() {
        val rows = List(128) { i -> SubtitleSegment(i.toLong(), i * 1000L, (i + 1) * 1000L, "Row $i") }
        val upgraded = withUpgrades(rows) { "Translation of $it" }
        assertEquals(rows.map { "Translation of ${it.originalText}" }, upgraded.map { it.translatedText })
        assertEquals(List(128) { null }, rows.map { it.translatedText })
        assertSame(upgraded, withUpgrades(upgraded) { "Translation of $it" })
    }

    @Test fun nothingArrivedLeavesTheRows() {
        assertSame(googleRows, withUpgrades(googleRows) { null })
    }
}
