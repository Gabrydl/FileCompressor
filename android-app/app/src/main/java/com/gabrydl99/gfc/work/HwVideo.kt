package com.gabrydl99.gfc.work

import android.media.MediaCodecInfo
import android.media.metrics.LogSessionId
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import androidx.annotation.OptIn
import androidx.media3.common.Effect
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.FrameDropEffect
import androidx.media3.effect.Presentation
import androidx.media3.transformer.AudioEncoderSettings
import androidx.media3.transformer.Codec
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.EncoderSelector
import androidx.media3.transformer.EncoderUtil
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import com.google.common.collect.ImmutableList
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * 1.13.2: H.264 on the phone's own video chip (MediaCodec, through Media3 Transformer) instead of x264 on the processor.
 * The chip decodes, the graphics processor resizes and the chip encodes, so a video takes a fraction of the time.
 * Same rules as the NVIDIA path of the Windows engine (desktop/engine/media.js): only for MP4 with at most one audio
 * track and no subtitles (Transformer writes one video and one audio track), never for Best quality or WebM, and
 * any error means that file is done again with x264, as before.
 */
@OptIn(UnstableApi::class)
object HwVideo {
    /** After this many failures in a row the chip is left alone until the app restarts (each one costs the time it ran). */
    private const val MAX_FAILURES = 3
    @Volatile private var failures = 0

    /** The phone's hardware H.264 encoders (software ones like c2.android.avc.encoder look worse than x264 and are never used). */
    private val encoders: List<MediaCodecInfo> by lazy {
        try { EncoderUtil.getSupportedEncoders(MimeTypes.VIDEO_H264).filter { EncoderUtil.isHardwareAccelerated(it, MimeTypes.VIDEO_H264) } }
        catch (e: Exception) { AppLog.error("Looking for the phone's video encoder", e); emptyList() }
    }

    /** Whether to try the chip for this file: same rule as useGpu() on Windows, plus what Transformer can write. */
    fun usable(speed: String, fmt: String, info: Media.Info): Boolean =
        speed != "best" && fmt == "mp4" && info.subs.isEmpty() && info.audioCodecs.size <= 1 && failures < MAX_FAILURES && encoders.isNotEmpty()

    /** What to make: [startS]/[endS] the part kept (0 = from the start / to the end), [shortSide] and [fps] 0 to keep them. */
    class Job(
        val src: File, val out: File, val startS: Double, val endS: Double, val shortSide: Int, val fps: Double,
        val videoKbps: Int, val audioKbps: Int,
    )

    /** Encodes [job]; throws [Fail] when the chip can't do it (the caller then uses x264) and [Skip] when the user stopped. */
    fun encode(job: Job, ctx: Ctx) {
        ctx.check()
        job.out.delete()
        val t0 = System.currentTimeMillis()
        try {
            val r = run(job, ctx)
            failures = 0
            AppLog.line("INFO", "Video chip ${r.videoEncoderName ?: "?"}: ${r.width}x${r.height}, asked ${job.videoKbps} kbps, got " +
                "${r.averageVideoBitrate / 1000} kbps, audio ${r.audioEncoderName ?: "copied"}, ${(System.currentTimeMillis() - t0) / 1000.0} s")
        } catch (e: Skip) {
            job.out.delete()
            throw e
        } catch (e: Exception) {
            job.out.delete()
            failures++
            AppLog.line("INFO", "Video chip refused ${job.src.name} after ${(System.currentTimeMillis() - t0) / 1000.0} s, x264 instead: ${e.message}")
            throw if (e is Fail) e else Fail("video chip: ${e.message}")
        }
    }

    private fun run(job: Job, ctx: Ctx): ExportResult {
        val clip = MediaItem.ClippingConfiguration.Builder()
        if (job.startS > 0) clip.setStartPositionMs((job.startS * 1000).toLong())
        if (job.endS > 0) clip.setEndPositionMs((job.endS * 1000).toLong())
        val item = MediaItem.Builder().setUri(Uri.fromFile(job.src)).setClippingConfiguration(clip.build()).build()
        val effects = mutableListOf<Effect>()
        if (job.fps > 0) effects.add(FrameDropEffect.createDefaultFrameDropEffect(job.fps.toFloat()))
        if (job.shortSide > 0) effects.add(Presentation.createForShortSide(job.shortSide))
        val edited = EditedMediaItem.Builder(item).setEffects(Effects(emptyList(), effects)).build()
        val composition = Composition.Builder(EditedMediaItemSequence.Builder(edited).build())
            // phone recordings are often HDR (HLG, HDR10): turned into normal colours, as H.264 players expect
            .setHdrMode(if (Build.VERSION.SDK_INT >= 29) Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL else Composition.HDR_MODE_KEEP_HDR)
            .build()

        val factory = DefaultEncoderFactory.Builder(Engine.app)
            .setVideoEncoderSelector(EncoderSelector { mime ->
                if (MimeTypes.isVideo(mime)) ImmutableList.copyOf(EncoderUtil.getSupportedEncoders(mime).filter { EncoderUtil.isHardwareAccelerated(it, mime) })
                else EncoderUtil.getSupportedEncoders(mime)
            })
            .setRequestedVideoEncoderSettings(VideoEncoderSettings.Builder().setBitrate(job.videoKbps * 1000)
                .setBitrateMode(MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR).build())
            .apply { if (job.audioKbps > 0) setRequestedAudioEncoderSettings(AudioEncoderSettings.Builder().setBitrate(job.audioKbps * 1000).build()) }
            // B-frames where Google's list says the chip handles them well (smaller file for the same look)
            .setEnableCodecDbLite(true)
            .build()

        val looperThread = HandlerThread("video-chip").apply { start() }
        val h = Handler(looperThread.looper)
        val done = CountDownLatch(1)
        var result: ExportResult? = null
        var error: ExportException? = null
        var transformer: Transformer? = null
        try {
            h.post {
                try {
                    transformer = Transformer.Builder(Engine.app)
                        .setLooper(looperThread.looper)
                        .setVideoMimeType(MimeTypes.VIDEO_H264)
                        .setAudioMimeType(MimeTypes.AUDIO_AAC)
                        .setEncoderFactory(if (job.fps > 0) FpsEncoderFactory(factory, job.fps.toFloat()) else factory)
                        .addListener(object : Transformer.Listener {
                            override fun onCompleted(composition: Composition, exportResult: ExportResult) { result = exportResult; done.countDown() }
                            override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) { error = exportException; done.countDown() }
                        })
                        .build()
                    transformer!!.start(composition, job.out.absolutePath)
                } catch (e: Exception) {
                    error = ExportException.createForUnexpected(e)
                    done.countDown()
                }
            }
            // progress, the stop button, and a watchdog in case the chip stops answering
            val holder = ProgressHolder()
            val percent = AtomicInteger(-1)
            var last = -1L
            var lastChange = System.currentTimeMillis()
            while (!done.await(250, TimeUnit.MILLISECONDS)) {
                if (ctx.aborted) {
                    h.post { transformer?.cancel() }
                    ctx.check()
                }
                h.post {
                    val t = transformer ?: return@post
                    if (t.getProgress(holder) == Transformer.PROGRESS_STATE_AVAILABLE) { percent.set(holder.progress); ctx.progress(holder.progress / 100.0) }
                }
                // alive while the percentage moves or the file grows (some files have no length, so no percentage)
                val p = percent.get() * 1_000_000_000_000L + job.out.length()
                if (p != last) { last = p; lastChange = System.currentTimeMillis() }
                else if (System.currentTimeMillis() - lastChange > 180_000) {
                    h.post { transformer?.cancel() }
                    throw Fail("video chip stopped answering")
                }
            }
            error?.let { throw Fail("video chip: ${it.errorCodeName} ${it.message ?: ""} ${it.cause?.message ?: ""}".trim()) }
            val r = result ?: throw Fail("video chip: no result")
            if (!job.out.isFile || job.out.length() == 0L) throw Fail("video chip: empty file")
            return r
        } finally {
            looperThread.quitSafely()
        }
    }

    /**
     * Transformer tells the encoder the frame rate of the input; when frames are dropped (60 -> 30 fps) the chip would then
     * spend only half the bits it is given, so it is told the real output rate.
     */
    private class FpsEncoderFactory(private val inner: DefaultEncoderFactory, private val fps: Float) : Codec.EncoderFactory {
        override fun createForAudioEncoding(format: Format, logSessionId: LogSessionId?): Codec = inner.createForAudioEncoding(format, logSessionId)
        override fun createForVideoEncoding(format: Format, logSessionId: LogSessionId?): Codec =
            inner.createForVideoEncoding(if (format.frameRate == Format.NO_VALUE.toFloat() || format.frameRate > fps) format.buildUpon().setFrameRate(fps).build() else format, logSessionId)
        override fun audioNeedsEncoding(): Boolean = inner.audioNeedsEncoding()
        override fun videoNeedsEncoding(): Boolean = inner.videoNeedsEncoding()
    }
}
