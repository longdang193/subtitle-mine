package com.kienhoang.dualsubreplay.data

import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.Closeable
import java.io.DataInput
import java.io.DataInputStream
import java.io.DataOutput
import java.io.DataOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.io.RandomAccessFile

internal const val SUBTITLE_LOOK_AHEAD_MS = 60_000L

/** A minute back, like the minute ahead (owner pick 2026-11-28, issue #276; was 30 s). */
internal const val SUBTITLE_LOOK_BEHIND_MS = 60_000L

/**
 * The most rows a window holds, half of them before the playing line at most. It bounds memory on
 * very dense or very long tracks (owner, 2026-11-17: a 6-hour video crashed the app without one).
 */
internal const val MAX_WINDOW_SEGMENTS = 128

/**
 * Only timestamps and file offsets stay in memory; text and word timings live on disk.
 *
 * The file is in the app's cache, which Android empties when the phone is low on storage, even while
 * a video plays. So the store writes and reads through one [handle] that stays open until [close]: a
 * deleted file stays readable for as long as it is open. Never open the file again by its path.
 */
internal class SubtitleStore private constructor(
    private val file: File,
    private val handle: RandomAccessFile,
    private val starts: LongArray,
    private val offsets: LongArray,
) : Closeable {
    val size: Int get() = starts.size

    @Volatile
    private var closed = false

    fun windowIndices(timeMs: Long): IntRange {
        if (size == 0) return IntRange.EMPTY
        val current = (upperBound(timeMs) - 1).coerceAtLeast(0)
        // Keep one boundary cue for a sentence that started before the time window.
        val first = maxOf(0, upperBound(timeMs - SUBTITLE_LOOK_BEHIND_MS) - 1, current - MAX_WINDOW_SEGMENTS / 2)
        val last = minOf(size - 1, upperBound(timeMs + SUBTITLE_LOOK_AHEAD_MS) - 1, first + MAX_WINDOW_SEGMENTS - 1)
        return first..maxOf(first, last)
    }

    /** Rows starting after [fromMs] and up to [toMs], at most [maxRows] of them. */
    fun indicesBetween(
        fromMs: Long,
        toMs: Long,
        maxRows: Int,
    ): IntRange {
        val first = upperBound(fromMs)
        val last = minOf(upperBound(toMs) - 1, first + maxRows - 1)
        return if (first > last) IntRange.EMPTY else first..last
    }

    private fun upperBound(timeMs: Long): Int {
        var low = 0
        var high = size
        while (low < high) {
            val middle = (low + high).ushr(1)
            if (starts[middle] <= timeMs) low = middle + 1 else high = middle
        }
        return low
    }

    /** Call on an IO dispatcher. Reads may overlap: each one keeps its own place in the file. */
    suspend fun read(indices: IntRange): List<SubtitleSegment> {
        if (indices.isEmpty()) return emptyList()
        require(indices.first >= 0 && indices.last < size) {
            "Subtitle window ${indices.first}..${indices.last} is outside 0..${size - 1}."
        }
        val input = DataInputStream(BufferedInputStream(SharedFileInput(handle, offsets[indices.first])))
        return indices.map {
            currentCoroutineContext().ensureActive()
            input.readSegment()
        }
    }

    /** Reuse the overlapping rows of the previous window of this immutable store. Read only new edges. */
    suspend fun readWindow(
        indices: IntRange,
        previousIndices: IntRange,
        previousRows: List<SubtitleSegment>,
    ): List<SubtitleSegment> {
        if (indices.isEmpty()) return emptyList()
        require(indices.first >= 0 && indices.last < size)
        currentCoroutineContext().ensureActive()
        if (closed) throw IOException("Subtitle store is closed.")
        val firstShared = maxOf(indices.first, previousIndices.first)
        val lastShared = minOf(indices.last, previousIndices.last)
        if (previousIndices.isEmpty() || firstShared > lastShared || previousRows.size != previousIndices.count()) {
            return read(indices)
        }
        if (indices == previousIndices) return previousRows
        return buildList(indices.count()) {
            addAll(read(indices.first until firstShared))
            addAll(previousRows.subList(firstShared - previousIndices.first, lastShared - previousIndices.first + 1))
            addAll(read((lastShared + 1)..indices.last))
        }
    }

    /** Later reads fail with an IOException. */
    override fun close() {
        synchronized(handle) {
            closed = true
            handle.close()
        }
        file.delete()
    }

    companion object {
        /** The provider's response is capped separately at 8 MiB. Bound expanded storage too. */
        private const val MAX_STORE_BYTES = 64L * 1024 * 1024
        private const val MAX_SEGMENTS = 200_000

        suspend fun create(
            directory: File,
            segments: List<SubtitleSegment>,
        ): SubtitleStore = create(directory) { append -> append(segments) }

        /**
         * Writes caption batches directly to disk. This keeps formatting a very long transcript
         * bounded too; lazy translation is not useful if preparation first materializes the whole
         * track a second time.
         */
        suspend fun create(
            directory: File,
            writeBatches: suspend (append: suspend (List<SubtitleSegment>) -> Unit) -> Unit,
        ): SubtitleStore {
            check(directory.isDirectory || directory.mkdirs()) { "Cannot create subtitle storage." }
            val file = File.createTempFile("transcript-", ".bin", directory)
            var handle: RandomAccessFile? = null
            try {
                val opened = RandomAccessFile(file, "rw").also { handle = it }
                var starts = LongArray(0)
                var offsets = LongArray(0)
                var count = 0
                DataOutputStream(BufferedOutputStream(SharedFileOutput(opened))).use { output ->
                    writeBatches { batch ->
                        require(batch.size <= MAX_SEGMENTS - count) {
                            "Caption track contains too many entries."
                        }
                        val required = count + batch.size
                        if (required > starts.size) {
                            // Grow primitive arrays in batches: no boxed Long object per timestamp or file offset.
                            val capacity = maxOf(required, starts.size * 2, 256).coerceAtMost(MAX_SEGMENTS)
                            starts = starts.copyOf(capacity)
                            offsets = offsets.copyOf(capacity)
                        }
                        batch.forEach { sourceSegment ->
                            currentCoroutineContext().ensureActive()
                            val segment = sourceSegment
                            // Overlapping YouTube ASR cues can make a split chunk start after the
                            // following cue. Keep the display order, but clamp only the lookup key
                            // so binary search remains valid instead of crashing with an unnamed
                            // IllegalArgumentException ("Failed requirement").
                            starts[count] = maxOf(segment.startMs, if (count > 0) starts[count - 1] else Long.MIN_VALUE)
                            offsets[count] = output.size().toLong()
                            count++
                            output.writeSegment(segment)
                            check(output.size().toLong() <= MAX_STORE_BYTES) {
                                "Caption storage limit exceeded."
                            }
                        }
                    }
                }
                return SubtitleStore(
                    file,
                    opened,
                    if (starts.size == count) starts else starts.copyOf(count),
                    if (offsets.size == count) offsets else offsets.copyOf(count),
                )
            } catch (error: Throwable) {
                handle?.close()
                file.delete()
                throw error
            }
        }
    }
}

/** Reads from its own place in a file that others read too. Closing it leaves the file open. */
private class SharedFileInput(
    private val file: RandomAccessFile,
    private var position: Long,
) : InputStream() {
    override fun read(): Int {
        val one = ByteArray(1)
        return if (read(one, 0, 1) < 0) -1 else one[0].toInt() and 0xFF
    }

    override fun read(
        bytes: ByteArray,
        offset: Int,
        length: Int,
    ): Int {
        val count =
            synchronized(file) {
                file.seek(position)
                file.read(bytes, offset, length)
            }
        if (count > 0) position += count
        return count
    }
}

/** Writes on at the file's end. Closing it leaves the file open for reading. */
private class SharedFileOutput(
    private val file: RandomAccessFile,
) : OutputStream() {
    override fun write(byte: Int) = file.write(byte)

    override fun write(
        bytes: ByteArray,
        offset: Int,
        length: Int,
    ) = file.write(bytes, offset, length)
}

private fun DataOutput.writeSegment(segment: SubtitleSegment) {
    writeLong(segment.id)
    writeLong(segment.startMs)
    writeLong(segment.endMs)
    writeText(segment.originalText)
    require(segment.words.size <= 16_384) { "A caption contains too many timed words." }
    writeInt(segment.words.size)
    segment.words.forEach { word ->
        writeText(word.text)
        writeLong(word.startMs)
        writeLong(word.endMs)
    }
    val sentence = segment.sentence
    writeBoolean(sentence != null)
    if (sentence != null) {
        writeText(sentence.text)
        require(sentence.cuts.size <= 16_384) { "A caption sentence has too many rows." }
        writeInt(sentence.cuts.size)
        sentence.cuts.forEach(::writeInt)
        writeInt(sentence.index)
    }
}

private fun DataInput.readSegment(): SubtitleSegment {
    val id = readLong()
    val start = readLong()
    val end = readLong()
    val text = readText()
    val count = readInt()
    require(count in 0..16_384) { "Stored caption word count is invalid." }
    val words = List(count) { SubtitleWord(readText(), readLong(), readLong()) }
    val sentence = if (readBoolean()) readSentence() else null
    return SubtitleSegment(id, start, end, text, words = words, sentence = sentence)
}

private fun DataInput.readSentence(): SentenceSlice {
    val text = readText()
    val count = readInt()
    require(count in 0..16_384) { "Stored caption sentence is invalid." }
    return SentenceSlice(text, List(count) { readInt() }, readInt())
}

private fun DataOutput.writeText(text: String) {
    val bytes = text.toByteArray(Charsets.UTF_8)
    require(bytes.size <= 1024 * 1024) { "A caption text entry is larger than 1 MiB." }
    writeInt(bytes.size)
    write(bytes)
}

private fun DataInput.readText(): String {
    val count = readInt()
    require(count in 0..1024 * 1024) { "Stored caption text length is invalid." }
    val bytes = ByteArray(count)
    readFully(bytes)
    return bytes.toString(Charsets.UTF_8)
}
