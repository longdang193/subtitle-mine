package com.kienhoang.dualsubreplay.ui

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContextWrapper
import android.content.Intent
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VocabularyCaptureIntentTest {
    @Test
    fun intentIsTargetedPlainTextWithExactOffsetsAndNoTrustFlags() {
        val payload = SubtitleMinePayload("💡 Hallo Welt", "Welt", 9, 13)
        val intent = vocabularyCaptureIntent(payload)!!
        assertEquals(Intent.ACTION_SEND, intent.action)
        assertEquals("text/plain", intent.type)
        assertEquals("io.vocabularycapture", intent.`package`)
        assertEquals(payload.sentence, intent.getStringExtra(Intent.EXTRA_TEXT))
        assertEquals(payload.expression, intent.getStringExtra(EXTRA_SELECTED_EXPRESSION))
        assertEquals(payload.start, intent.getIntExtra(EXTRA_SELECTION_START, -1))
        assertEquals(payload.end, intent.getIntExtra(EXTRA_SELECTION_END, -1))
        assertEquals(
            setOf(Intent.EXTRA_TEXT, EXTRA_SELECTED_EXPRESSION, EXTRA_SELECTION_START, EXTRA_SELECTION_END),
            intent.extras!!.keySet(),
        )
        assertNull(intent.data)
        assertEquals(0, intent.flags and Intent.FLAG_ACTIVITY_CLEAR_TASK)
    }

    @Test
    fun invalidOffsetsOmitAllSelectionExtras() {
        val intent = vocabularyCaptureIntent(SubtitleMinePayload("ich mag Tee", "Tee", 0, 3))!!
        assertEquals("ich mag Tee", intent.getStringExtra(Intent.EXTRA_TEXT))
        assertEquals(setOf(Intent.EXTRA_TEXT), intent.extras!!.keySet())
    }

    @Test
    fun wrappedActivityUsesResultBasedLaunchSoAndroidIdentifiesCaller() {
        var received: Intent? = null
        var code = -1
        val host =
            object : Activity() {
                @Suppress("DEPRECATION")
                override fun startActivityForResult(
                    intent: Intent,
                    requestCode: Int,
                ) {
                    received = intent
                    code = requestCode
                }
            }
        val wrapped = ContextWrapper(ContextWrapper(host))
        assertEquals(host, mineHostActivity(wrapped))
        assertTrue(sendToVocabularyCapture(wrapped, SubtitleMinePayload("Hallo Welt.")))
        assertTrue(code >= 0)
        assertEquals("io.vocabularycapture", received!!.`package`)
        assertEquals(Intent.ACTION_SEND, received!!.action)
        assertEquals("Hallo Welt.", received!!.getStringExtra(Intent.EXTRA_TEXT))
        assertEquals(0, received!!.flags and Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    @Test
    fun nonActivityContextUsesNewTaskWithoutResultOrTrustExtras() {
        val target = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext
        var received: Intent? = null
        val wrapped = object : ContextWrapper(target) {
            override fun startActivity(intent: Intent) {
                received = intent
            }
        }
        assertNull(mineHostActivity(wrapped))
        assertTrue(sendToVocabularyCapture(wrapped, SubtitleMinePayload("Hallo Welt")))
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, received!!.flags and Intent.FLAG_ACTIVITY_NEW_TASK)
        assertEquals("io.vocabularycapture", received!!.`package`)
        assertEquals(setOf(Intent.EXTRA_TEXT), received!!.extras!!.keySet())
    }

    @Test
    fun missingReceiverDoesNotCrashOrOpenAnotherApp() {
        val target = InstrumentationRegistry.getInstrumentation().targetContext
        var attempted = false
        val missing =
            object : ContextWrapper(target) {
                override fun startActivity(intent: Intent) {
                    attempted = true
                    assertEquals("io.vocabularycapture", intent.`package`)
                    throw ActivityNotFoundException()
                }
            }
        assertFalse(sendToVocabularyCapture(missing, SubtitleMinePayload("Hallo Welt")))
        assertTrue(attempted)
    }
}
