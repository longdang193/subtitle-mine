package com.kienhoang.dualsubreplay.ui

import com.kienhoang.dualsubreplay.data.SubtitleSegment
import com.kienhoang.dualsubreplay.data.SubtitleWord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SentencePauseModeTest {
    private val setting = StudySettings(playMode = StudyPlayMode.PAUSE_AFTER_SENTENCE)
    private val rows =
        withSentenceSlices(
            "We can go home now.",
            listOf(
                SubtitleSegment(1, 1000, 2000, "We can"),
                SubtitleSegment(2, 2000, 3000, "go home now."),
            ),
        ) + SubtitleSegment(3, 3000, 4100, "See you.")

    private fun at(
        driver: StudyPlaybackDriver,
        ms: Long,
        segments: List<SubtitleSegment> = rows,
        settings: StudySettings = setting,
        paused: Boolean = false,
        session: String = "one",
        active: Boolean = true,
    ): StudyAction? = driver.tick(StudyTick("video", ms, session, paused, segments, settings, active = active))

    @Test
    fun shortRowsPauseOnlyAtTheSentenceEndAndContinueAfterPlay() {
        val driver = StudyPlaybackDriver()
        assertNull(at(driver, 1100))
        assertNull(at(driver, 1930))
        assertNull(at(driver, 2010))
        assertEquals(StudyAction.Pause, at(driver, 2900))
        assertNull(at(driver, 2950, paused = true))
        assertNull(at(driver, 2950))
        assertNull(at(driver, 3010))
        assertEquals(StudyAction.Pause, at(driver, 4000))
        assertNull(at(driver, 4070))
    }

    @Test
    fun slidingWindowKeepsSentenceIdentityAndDoesNotPauseAtAnInteriorWindowEdge() {
        val driver = StudyPlaybackDriver()
        assertNull(at(driver, 1000, listOf(rows.first())))
        assertNull(at(driver, 1930, listOf(rows.first())))
        assertNull(at(driver, 2050, rows.drop(1)))
        assertEquals(StudyAction.Pause, at(driver, 2900, rows.drop(1)))
        assertNull(at(driver, 2960, rows.drop(1)))
    }

    @Test
    fun learnerReplayRearmsTheSentenceAndExplicitLineReplayPauseStillWorks() {
        val driver = StudyPlaybackDriver()
        at(driver, 1100)
        at(driver, 2050)
        assertEquals(StudyAction.Pause, at(driver, 2910))
        driver.learnerSeek(1000)
        assertNull(at(driver, 1000, session = "replay"))
        assertNull(at(driver, 1930, session = "replay"))
        assertNull(at(driver, 2050, session = "replay"))
        assertEquals(StudyAction.Pause, at(driver, 2910, session = "replay"))
        val explicit = setting.copy(pauseAfterReplay = true)
        driver.learnerSeek(1000)
        assertNull(at(driver, 1050, settings = explicit, session = "explicit"))
        assertEquals(StudyAction.Pause, at(driver, 1930, settings = explicit, session = "explicit"))
        assertNull(at(driver, 1970, settings = explicit, session = "explicit"))
    }

    @Test
    fun lineModeStillPausesAtEachRowButSentenceModeNeedsNoGrouping() {
        val line = setting.copy(playMode = StudyPlayMode.PAUSE_AFTER_LINE)
        val driver = StudyPlaybackDriver()
        at(driver, 1100, rows, line)
        assertEquals(StudyAction.Pause, at(driver, 1930, rows, line))
        assertNull(at(driver, 2010, rows, line))
        assertEquals(StudyAction.Pause, at(driver, 2910, rows, line))

        val ungrouped = rows.map { it.copy(sentence = null) }
        val sentenceDriver = StudyPlaybackDriver()
        at(sentenceDriver, 1100, ungrouped)
        assertNull(at(sentenceDriver, 1930, ungrouped))
        assertNull(at(sentenceDriver, 2010, ungrouped))
        assertEquals(StudyAction.Pause, at(sentenceDriver, 2910, ungrouped))
        assertEquals(StudyPlayMode.NORMAL, storedStudyPlayMode(null))
        assertEquals(StudyPlayMode.PAUSE_AFTER_LINE, storedStudyPlayMode("pause_after_line"))
        assertEquals(StudyPlayMode.PAUSE_AFTER_SENTENCE, storedStudyPlayMode("pause_after_sentence"))
    }

    @Test
    fun replayDoesNotSteerInactivePlayerAndModeCanBeDisabled() {
        val driver = StudyPlaybackDriver()
        at(driver, 1000)
        at(driver, 2050)
        assertNull(at(driver, 2910, active = false))
        assertNull(at(driver, 2950, settings = StudySettings()))
        assertTrue(studySteersPlayback(setting, loopLineId = null))
    }

    @Test
    fun preparedCaptionFormatsUseTheSameSentencePauseTimes() {
        val text = "Ich habe mich gestern mit meinen Freunden getroffen, weil wir gemeinsam lernen wollten."
        val words = text.split(' ').mapIndexed { i, word -> SubtitleWord(word, 1000 + i * 400L, 1400 + i * 400L) }
        val end = words.last().endMs
        val source = listOf(SubtitleSegment(0, 1000, end, text, words = words))
        val short = captionDisplaySegments(source, CaptionFormat.SHORT_PHRASES, natural = true)
        val whole = captionDisplaySegments(source, CaptionFormat.WHOLE_SENTENCE, natural = true)
        assertTrue(short.size > 1)
        for (segments in listOf(short, whole)) {
            val driver = StudyPlaybackDriver()
            val stops = (1000L..end step 33).filter { at(driver, it, segments) == StudyAction.Pause }
            assertEquals(1, stops.size)
            assertTrue(stops.single() in (end - STUDY_PAUSE_LEAD_MS)..end)
        }
    }

    @Test
    fun naturalFlowOffStillPausesAtBothPunctuatedSentencesWithoutChangingTranslationSlices() {
        val text = "Ich gehe heute nach Hause. Morgen besuche ich meine Freunde."
        val words = text.split(' ').mapIndexed { i, word -> SubtitleWord(word, 1000 + i * 400L, 1400 + i * 400L) }
        val end = words.last().endMs
        val source = listOf(SubtitleSegment(0, 1000, end, text, words = words))
        val displayed = captionDisplaySegments(source, CaptionFormat.SHORT_PHRASES, natural = false)
        assertEquals(2, displayed.size)
        assertTrue(displayed.all { it.sentence?.text == text })
        val driver = StudyPlaybackDriver()
        val stops = (1000L..end step 33).filter { at(driver, it, displayed) == StudyAction.Pause }
        assertEquals(2, stops.size)
        displayed.zip(stops).forEach { (row, stop) ->
            assertTrue(stop in (row.endMs - STUDY_PAUSE_LEAD_MS)..row.endMs)
        }
    }

    @Test
    fun reportedGermanFragmentDoesNotPauseEvenAcrossGroupingAndTimingGap() {
        val source = listOf(
            SubtitleSegment(0, 1000, 3000, "19 Menschen sind in diesem"),
            SubtitleSegment(1, 4700, 6300, "Eisfall bereits gestorben."),
            SubtitleSegment(2, 6500, 8000, "Wir haben dich fest."),
        )
        for (natural in listOf(false, true)) {
            for (format in CaptionFormat.entries) {
                val displayed = captionDisplaySegments(source, format, natural)
                assertEquals(3, displayed.size)
                assertNull(displayed.first().sentence)
                val driver = StudyPlaybackDriver()
                val stops = (1000L..8000L step 33).filter { at(driver, it, displayed) == StudyAction.Pause }
                assertEquals(2, stops.size)
                assertTrue(stops[0] in 6200..6300)
                assertTrue(stops[1] in 7900..8000)
            }
        }
    }

    @Test
    fun multipleSentenceEndsInOneRowUseActualWordTimesAndNotTheDisplayEnd() {
        val words = listOf(
            SubtitleWord("Hallo.", 1000, 1400),
            SubtitleWord("Wir", 1800, 2000),
            SubtitleWord("gehen.", 2000, 2500),
        )
        val combined = listOf(SubtitleSegment(0, 1000, 3000, "Hallo. Wir gehen.", words = words))
        assertEquals(listOf(1400L, 2500L), sentencePauseBoundaries(combined))
        val driver = StudyPlaybackDriver()
        assertNull(at(driver, 1050, combined))
        assertEquals(StudyAction.Pause, at(driver, 1300, combined))
        assertNull(at(driver, 1330, combined, paused = true))
        assertNull(at(driver, 1290, combined))
        assertNull(at(driver, 1380, combined))
        assertEquals(StudyAction.Pause, at(driver, 2400, combined))
        assertNull(at(driver, 2990, combined))
    }

    @Test
    fun unpunctuatedAndAmbiguousRowsNeverGuessSentenceEnds() {
        val fragments = listOf(
            SubtitleSegment(0, 1000, 2000, "Wir lernen"),
            SubtitleSegment(1, 2100, 3000, "mit Dr."),
            SubtitleSegment(2, 3100, 4000, "Müller..."),
            SubtitleSegment(3, 5000, 6000, "bis morgen"),
        )
        assertEquals(emptyList<Long>(), sentencePauseBoundaries(fragments))
        val driver = StudyPlaybackDriver()
        assertEquals(emptyList<Long>(), (1000L..6200L step 33).filter { at(driver, it, fragments) == StudyAction.Pause })
    }

    @Test
    fun explicitReplayDoesNotPauseTwiceWhenTheLastWordEndsBeforeTheDisplayRow() {
        val replayRows = listOf(
            SubtitleSegment(0, 1000, 3000, "Hallo.", words = listOf(SubtitleWord("Hallo.", 1000, 2000))),
            SubtitleSegment(1, 3100, 4000, "Bis bald."),
        )
        val explicit = setting.copy(pauseAfterReplay = true)
        val driver = StudyPlaybackDriver()
        driver.learnerSeek(1000)
        assertNull(at(driver, 1100, replayRows, explicit))
        assertNull(at(driver, 1900, replayRows, explicit))
        assertEquals(StudyAction.Pause, at(driver, 2900, replayRows, explicit))
        assertNull(at(driver, 2950, replayRows, explicit, paused = true))
        assertNull(at(driver, 2950, replayRows, explicit))
        assertNull(at(driver, 3150, replayRows, explicit))
        assertEquals(StudyAction.Pause, at(driver, 3900, replayRows, explicit))
    }

    @Test
    fun sentenceBoundariesRespectClosingQuotesDecimalNumbersAndAbbreviations() {
        val row = SubtitleSegment(0, 1000, 5000, "Dr. Meyer sagt: 3.5 ist richtig.")
        val stops = sentencePauseBoundaries(listOf(row))
        assertEquals(listOf(5000L), stops)
        val quoted = SubtitleSegment(1, 6000, 7000, "Ja!”")
        assertEquals(listOf(7000L), sentencePauseBoundaries(listOf(quoted)))
        val cjk = SubtitleSegment(2, 8000, 9000, "好。", words = listOf(SubtitleWord("好。", 8000, 9000)))
        assertEquals(listOf(9000L), sentencePauseBoundaries(listOf(cjk)))
    }

    @Test
    fun GermanOrdinalsAndAbbreviationsAreNotSentenceEndsAcrossDisplayFormats() {
        for (text in listOf(
            "Am 19. Januar kommt er zurück.",
            "Das ist das 1. Kapitel.",
            "1. Kapitel: Wir lernen.",
            "Wir sprechen z. B. über Autos.",
            "Dr. Meyer kommt morgen.",
            "Er wohnt in der Hauptstr. 12.",
        )) {
            assertPreparedPauses(text, listOf(text.split(' ').size))
        }
    }

    @Test
    fun genuineNumericLetterAndQuotedSentenceEndsAcrossDisplayFormats() {
        assertPreparedPauses("Er ist 19. Morgen kommt er zurück.", listOf(3, 7))
        assertPreparedPauses("Das ist Vitamin A. Vitamin B fehlt.", listOf(4, 7))
        assertPreparedPauses("Er sagte: „Guten Morgen.“", listOf(4))
        assertPreparedPauses("„Ja!“ Danach geht er.", listOf(1, 4))
        assertPreparedPauses("Der Text heißt ‚Hallo.‘", listOf(4))
    }

    @Test
    fun ordinalAndAbbreviationContextAcrossIndependentSourceCues() {
        val chunks = listOf("Am", "19.", "Januar kommt er zurück.", "Wir sprechen z.", "B.", "über Autos.")
        val source = chunks.mapIndexed { i, text ->
            SubtitleSegment(i.toLong(), 1000L + i * 2000, 2500L + i * 2000, text)
        }
        assertEquals(listOf(6500L, 12500L), sentencePauseBoundaries(source))
    }

    private fun assertPreparedPauses(text: String, endWordIndices: List<Int>) {
        val words = text.split(' ').mapIndexed { i, word ->
            SubtitleWord(word, 1000 + i * 500L, 1500 + i * 500L)
        }
        val end = words.last().endMs
        val source = listOf(SubtitleSegment(0, 1000, end, text, words = words))
        val expected = endWordIndices.map { words[it - 1].endMs }
        for (natural in listOf(false, true)) {
            for (format in CaptionFormat.entries) {
                val displayed = captionDisplaySegments(source, format, natural)
                val label = "$text; natural=$natural; format=$format"
                assertEquals(label, expected, sentencePauseBoundaries(displayed))
                val driver = StudyPlaybackDriver()
                val stops = (1000L..end step 33).filter { at(driver, it, displayed) == StudyAction.Pause }
                assertEquals(label, expected.size, stops.size)
                expected.zip(stops).forEach { (boundary, stop) ->
                    assertTrue(label, stop in (boundary - STUDY_PAUSE_LEAD_MS)..boundary)
                }
            }
        }
    }

    @Test
    fun incompleteWordTimingCannotPauseBeforeTheUntimedSentenceTail() {
        val row = SubtitleSegment(
            0, 1000, 4000, "Wir gehen heute nach Hause.",
            words = listOf(SubtitleWord("Wir", 1000, 1400), SubtitleWord("gehen", 1400, 2000)),
        )
        assertEquals(listOf(4000L), sentencePauseBoundaries(listOf(row)))
    }

    @Test
    fun seekIntoAnAlreadyEndingSentenceDoesNotImmediatelyPause() {
        val driver = StudyPlaybackDriver()
        at(driver, 1100)
        at(driver, 2050)
        assertEquals(StudyAction.Pause, at(driver, 2900))
        assertNull(at(driver, 2950, session = "seek"))
        assertNull(at(driver, 2970, session = "seek"))
        assertNull(at(driver, 3050, session = "seek"))
        assertEquals(StudyAction.Pause, at(driver, 4000, session = "seek"))
    }

    @Test
    fun lateExplicitReplayPausesOnceEvenOnAnInteriorSentenceRow() {
        val short =
            withSentenceSlices(
                "Ich gehe heim.",
                listOf(SubtitleSegment(1, 1000, 1500, "Ich"), SubtitleSegment(2, 1500, 2400, "gehe heim.")),
            )
        val explicit = setting.copy(pauseAfterReplay = true)
        val driver = StudyPlaybackDriver()
        driver.learnerSeek(1000)
        assertEquals(StudyAction.Pause, at(driver, 1450, short, explicit))
        assertNull(at(driver, 1470, short, explicit, paused = true))
        assertNull(at(driver, 1470, short, explicit))
        assertNull(at(driver, 1600, short, explicit))
        assertEquals(StudyAction.Pause, at(driver, 2300, short, explicit))
        assertNull(at(driver, 1450, short, explicit, session = "manual-seek"))

        val disabled = StudyPlaybackDriver()
        disabled.learnerSeek(1000)
        assertNull(at(disabled, 1450, short))
    }

    @Test
    fun overlappingRowsAndLateTicksStillPauseOnlyOnce() {
        val overlap = rows.toMutableList().apply { set(2, rows[2].copy(startMs = 2950)) }
        val driver = StudyPlaybackDriver()
        assertNull(at(driver, 1100, overlap))
        assertNull(at(driver, 2010, overlap))
        assertEquals(StudyAction.Pause, at(driver, 2960, overlap))
        assertNull(at(driver, 2960, overlap, paused = true))
        assertNull(at(driver, 2960, overlap))
        assertEquals(StudyAction.Pause, at(driver, 4010, overlap))
    }
}
