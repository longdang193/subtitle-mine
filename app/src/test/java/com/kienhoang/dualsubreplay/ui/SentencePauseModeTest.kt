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
        natural: Boolean = true,
    ): StudyAction? =
        driver.tick(StudyTick("video", ms, session, paused, segments, settings, active = active, naturalSubtitlesEnabled = natural))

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
    fun originalLineModeAndUnavailableGroupingKeepLineBoundaries() {
        val line = setting.copy(playMode = StudyPlayMode.PAUSE_AFTER_LINE)
        for ((segments, settings) in listOf(rows to line, rows.map { it.copy(sentence = null) } to setting)) {
            val driver = StudyPlaybackDriver()
            at(driver, 1100, segments, settings)
            assertEquals(StudyAction.Pause, at(driver, 1930, segments, settings))
            assertNull(at(driver, 2010, segments, settings))
            assertEquals(StudyAction.Pause, at(driver, 2910, segments, settings))
        }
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
    fun naturalFlowOffPausesAtEachDisplayedLineWithoutRemovingTranslationSlices() {
        val text = "Ich gehe heute nach Hause. Morgen besuche ich meine Freunde."
        val words = text.split(' ').mapIndexed { i, word -> SubtitleWord(word, 1000 + i * 400L, 1400 + i * 400L) }
        val end = words.last().endMs
        val source = listOf(SubtitleSegment(0, 1000, end, text, words = words))
        val displayed = captionDisplaySegments(source, CaptionFormat.SHORT_PHRASES, natural = false)
        assertEquals(2, displayed.size)
        assertTrue(displayed.all { it.sentence?.text == text })
        val driver = StudyPlaybackDriver()
        val stops = (1000L..end step 33).filter { at(driver, it, displayed, natural = false) == StudyAction.Pause }
        assertEquals(2, stops.size)
        displayed.zip(stops).forEach { (row, stop) ->
            assertTrue(stop in (row.endMs - STUDY_PAUSE_LEAD_MS)..row.endMs)
        }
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
