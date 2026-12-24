package com.gabrydl99.gfc.work

import java.io.File
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Videos and audio with ffmpeg: the same steps as the Windows engine (desktop/engine/media.js). */
object Media {
    val VIDEO_EXT = listOf("mp4", "mkv", "mov", "avi", "webm", "m4v", "wmv", "flv", "3gp", "ts", "mts", "m2ts", "mpg", "mpeg", "ogv")
    val AUDIO_EXT = listOf("mp3", "m4a", "aac", "wav", "flac", "ogg", "opus", "wma", "amr", "aiff", "aif", "m4b", "oga")

    class VInfo(val codec: String, var w: Int, var h: Int, val fps: Double)
    class AInfo(val codec: String, val mono: Boolean)
    class Info {
        var duration = 0.0
        var bitrate = 0
        var video: VInfo? = null
        var audio: AInfo? = null
        val audioCodecs = mutableListOf<String>()
        val layouts = mutableListOf<String>()   // stereo, 5.1(side)... for each audio track
        val subs = mutableListOf<String>()
        var cover = ""
    }

    // ------------------------------------------------------------------ reading what is inside
    fun probe(file: File): Info {
        val out = Ff.probeText(file)
        val info = Info()
        Regex("""Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)""").find(out)?.let {
            info.duration = it.groupValues[1].toDouble() * 3600 + it.groupValues[2].toDouble() * 60 + it.groupValues[3].toDouble()
        }
        Regex("""bitrate:\s*(\d+)\s*kb/s""").find(out)?.let { info.bitrate = it.groupValues[1].toInt() }
        val vRe = Regex("""Stream #\S+.*?Video:\s*([a-z0-9_]+)(.*)""", RegexOption.IGNORE_CASE)
        val aRe = Regex("""Stream #\S+.*?Audio:\s*([a-z0-9_]+)(.*)""", RegexOption.IGNORE_CASE)
        for (line in out.split(Regex("\\r?\\n"))) {
            val v = vRe.find(line)
            if (v != null && info.video == null && !line.contains("attached pic")) {
                val rest = v.groupValues[2]
                val wh = Regex("""\b(\d{2,5})x(\d{2,5})\b""").find(rest)
                val fps = Regex("""([\d.]+)\s*fps""").find(rest) ?: Regex("""([\d.]+)\s*tbr""").find(rest)
                info.video = VInfo(v.groupValues[1].lowercase(), wh?.groupValues?.get(1)?.toInt() ?: 0, wh?.groupValues?.get(2)?.toInt() ?: 0,
                    fps?.groupValues?.get(1)?.toDoubleOrNull() ?: 30.0)
            }
            val a = aRe.find(line)
            if (a != null) {
                if (info.audio == null) info.audio = AInfo(a.groupValues[1].lowercase(), Regex("""\bmono\b""").containsMatchIn(a.groupValues[2]))
                info.audioCodecs.add(a.groupValues[1].lowercase())
                info.layouts.add(Regex("""Hz,\s*([^,]+)""").find(a.groupValues[2])?.groupValues?.get(1)?.trim() ?: "stereo")
            }
            Regex("""Stream #\S+.*?Subtitle:\s*([a-z0-9_]+)""", RegexOption.IGNORE_CASE).find(line)?.let { info.subs.add(it.groupValues[1].lowercase()) }
            if (info.cover.isEmpty()) Regex("""Stream #\S+.*?Video:\s*([a-z0-9_]+).*attached pic""", RegexOption.IGNORE_CASE).find(line)?.let { info.cover = it.groupValues[1].lowercase() }
        }
        Regex("""rotation of (-?[\d.]+) degrees""").find(out)?.let {
            val vi = info.video
            if (vi != null && abs(it.groupValues[1].toDouble().roundToInt()) % 180 == 90) { val t = vi.w; vi.w = vi.h; vi.h = t }
        }
        if (Regex("Invalid data found|could not find codec parameters|moov atom not found", RegexOption.IGNORE_CASE).containsMatchIn(out) && info.video == null && info.audio == null)
            throw Fail("ffmpeg could not process the file: unreadable")
        if (Regex("No such file|Permission denied", RegexOption.IGNORE_CASE).containsMatchIn(out) && info.video == null && info.audio == null)
            throw Fail("The file isn't there anymore or can't be read (" + out.trim().lines().lastOrNull() + ")")
        return info
    }

    // ------------------------------------------------------------------ trimming (start/end in seconds, per file)
    private class Trim(val a: Double, val b: Double, val dur: Double)
    private fun trimOf(s: Settings, info: Info): Trim? {
        val full = info.duration
        val a = max(0.0, s.trimStart)
        var b = s.trimEnd
        if (b <= 0 || (full > 0 && b > full)) b = full
        if (!(a > 0.05) && !(full > 0 && b < full - 0.05)) return null
        if (b > 0 && b - a < 0.5) throw Fail("the trim leaves less than half a second")
        return Trim(a, b, if (b > 0) b - a else 0.0)
    }
    /** Input arguments with the trim applied, and the length of what is kept ([start]/[end] in seconds for the video chip, 0 = not cut). */
    private class Input(val args: List<String>, val dur: Double, val trimmed: Boolean, val note: String, val start: Double = 0.0, val end: Double = 0.0)
    private fun input(src: File, s: Settings, info: Info): Input {
        val t = trimOf(s, info) ?: return Input(listOf("-i", src.absolutePath), info.duration, false, "")
        fun fmt(x: Double): String { val m = floor(x / 60).toInt(); val sec = "%.1f".format(java.util.Locale.US, x - m * 60); return "$m:${sec.padStart(4, '0')}" }
        val args = (if (t.a > 0) listOf("-ss", "%.3f".format(java.util.Locale.US, t.a)) else emptyList()) + listOf("-i", src.absolutePath) +
            (if (t.dur > 0) listOf("-t", "%.3f".format(java.util.Locale.US, t.dur)) else emptyList())
        return Input(args, if (t.dur > 0) t.dur else info.duration - t.a, true, "Trimmed ${fmt(t.a)}–${fmt(t.b)}", t.a, if (t.dur > 0) t.b else 0.0)
    }

    // ------------------------------------------------------------------ choices
    private val X264_PRESET = mapOf("fast" to "veryfast", "balanced" to "medium", "best" to "slow")
    private val VP9_SPEED = mapOf("fast" to "4", "balanced" to "2", "best" to "1")

    private fun containerFor(ext: String, want: String): String {
        if (want != "keep") return want
        if (ext in listOf("mkv", "mov", "webm")) return ext
        return "mp4"
    }

    private fun audioKbps(totalKbps: Double): Int = when {
        totalKbps > 2000 -> 160
        totalKbps > 700 -> 128
        totalKbps > 300 -> 96
        totalKbps > 140 -> 64
        else -> 40
    }

    private class Size(val side: Int, val fps: Double)

    /** Short side and frame rate that fit the bitrate (only when set to Auto). */
    private fun pickSize(vi: VInfo, s: Settings, vKbps: Double): Size {
        val w = if (vi.w > 0) vi.w else 1280
        val h = if (vi.h > 0) vi.h else 720
        val short = min(w, h).toDouble()
        val long = max(w, h).toDouble()
        val srcFps = min(vi.fps, 120.0)
        var fps = if (s.fps == "auto") srcFps else min(srcFps, s.fps.toDoubleOrNull() ?: srcFps)
        var side = if (s.resolution == "auto") short else min(short, s.resolution.toDoubleOrNull() ?: short)
        fun bpp(sd: Double, f: Double) = (vKbps * 1000) / (sd * (sd * long / short) * f)
        if (s.fps == "auto" && fps > 31 && bpp(side, fps) < 0.06) fps = 30.0
        if (s.resolution == "auto") {
            for (cand in listOf(short, 1080.0, 720.0, 540.0, 480.0, 360.0, 240.0)) {
                if (cand > short) continue
                side = cand
                if (bpp(cand, fps) >= 0.05) break
            }
        }
        return Size(if (side >= short) 0 else (side.toInt() and 1.inv()), if (abs(fps - srcFps) < 0.5) 0.0 else fps)
    }

    private fun videoFilters(vi: VInfo, sz: Size): List<String> {
        val f = mutableListOf<String>()
        if (sz.side > 0) f.add(if (vi.w >= vi.h) "scale=-2:${sz.side}" else "scale=${sz.side}:-2")
        if (sz.fps > 0) f.add("fps=${fmtNum(sz.fps)}")
        return f
    }

    /** H.264 needs an even width and height (screen recordings often are not): the odd line of pixels is cut off, nothing is resized. */
    private fun evenSides(vi: VInfo, side: Int, fmt: String): List<String> =
        if (fmt != "webm" && side <= 0 && (vi.w % 2 != 0 || vi.h % 2 != 0)) listOf("crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0") else emptyList()

    private fun fmtNum(d: Double): String = if (d == floor(d)) d.toInt().toString() else "%.3f".format(java.util.Locale.US, d)

    // ------------------------------------------------------------------ every audio track, subtitles and cover pictures are kept
    private val TEXT_SUBS = listOf("subrip", "srt", "ass", "ssa", "mov_text", "webvtt", "text")
    private class Extra(val args: List<String>, val note: String)

    /** Subtitle tracks the chosen container can hold: -map and -c:s for each, and how many had to be left out. */
    private fun subtitleArgs(info: Info, fmt: String): Extra {
        val args = mutableListOf<String>()
        var kept = 0
        var dropped = 0
        info.subs.forEachIndexed { i, codec ->
            val text = codec in TEXT_SUBS
            val c = when (fmt) {
                "mkv" -> if (codec == "mov_text") "srt" else "copy"
                "webm" -> if (text) "webvtt" else null
                else -> if (text) "mov_text" else null
            }
            if (c == null) { dropped++; return@forEachIndexed }
            args += listOf("-map", "0:s:$i", "-c:s:$kept", c)
            kept++
        }
        val note = if (dropped > 0) "$dropped picture subtitle track${if (dropped > 1) "s" else ""} left out (${fmt.uppercase()} can't hold ${if (dropped > 1) "them" else "it"}, MKV can)" else ""
        return Extra(args, note)
    }

    /** The cover picture of a song, when the output format can carry it. */
    private fun coverArgs(info: Info, fmt: String): Extra {
        if (info.cover.isEmpty() || info.video != null) return Extra(emptyList(), "")
        if ((fmt == "mp3" || fmt == "m4a") && (info.cover == "mjpeg" || info.cover == "png")) return Extra(listOf("-map", "0:v:0", "-c:v", "copy", "-disposition:v:0", "attached_pic"), "")
        return Extra(emptyList(), "Cover picture left out (${fmt.uppercase()} can't hold it)")
    }

    /** Opus refuses some surround layouts, for example the "5.1(side)" of most films: those tracks become stereo. */
    private val OPUS_LAYOUTS = listOf("mono", "stereo", "1 channels", "2 channels", "3.0", "quad", "5.0", "5.1", "6.1", "7.1")
    private fun stereoArgs(info: Info, tracks: Int): Extra {
        val args = mutableListOf<String>()
        info.layouts.take(tracks).forEachIndexed { i, l -> if (l !in OPUS_LAYOUTS) args += listOf("-ac:a:$i", "2") }
        return Extra(args, if (args.isNotEmpty()) "Surround sound saved as stereo" else "")
    }

    private fun tracksNote(info: Info) = if (info.audioCodecs.size > 1) "${info.audioCodecs.size} audio tracks kept" else ""

    // ------------------------------------------------------------------ compress a video to a size
    fun compressVideo(src: File, outIn: File, s: Settings, target: Double, ctx: Ctx): Result {
        val info = probe(src)
        val vi = info.video
        if (vi == null) {
            if (info.audio != null) return compressAudio(src, outIn, s, target, ctx, info)
            throw Fail("ffmpeg could not process the file: no video")
        }
        if (info.duration <= 0) throw Fail("couldn't read the length")
        val ext = src.extLower()
        val fmt = containerFor(ext, s.videoFormat)
        if (fmt == "mp3" || fmt == "m4a") return compressAudio(src, outIn.withExt(fmt), s.with("audioFormat" to fmt), target, ctx, info, "Audio only, extracted from the video")
        val out = outIn.withExt(fmt)
        val inp = input(src, s, info)
        val dur = inp.dur
        val totalKbps = target * 8 / dur / 1000
        var nA = max(1, info.audioCodecs.size)
        var aK = if (info.audio != null) max(32, (audioKbps(totalKbps) / Math.sqrt(nA.toDouble())).roundToInt()) else 0
        var vK = totalKbps * 0.955 - aK * (if (info.audio != null) nA else 0)
        val sub = subtitleArgs(info, fmt)
        // long recordings (a whole match) with a small goal: keep only the first audio track (game recorders put the
        // microphone on a second one), then accept a very low bitrate instead of refusing
        var oneTrack = false
        if (vK < 50 && info.audio != null && nA > 1) { oneTrack = true; nA = 1; aK = 32; vK = totalKbps * 0.955 - aK }
        if (vK < 30) {
            val minMB = Math.ceil(dur * (30 + (if (info.audio != null) 32 else 0)) * 1000 / 8 / 0.955 / 1048576).toInt()
            throw Fail("target too small: this video is ${(dur / 60).roundToInt()} min long, it needs at least $minMB MB")
        }
        val tiny = vK < 50
        val sz = pickSize(vi, s, vK)
        val vf = videoFilters(vi, sz) + evenSides(vi, sz.side, fmt)
        val webm = fmt == "webm"
        val st = if (webm && info.audio != null) stereoArgs(info, nA) else Extra(emptyList(), "")
        val speed = s.speed
        val passlog = File(ctx.tmp, "pass").absolutePath
        // 1.13.2: bits for each pixel of each frame, after any resize: from 0.06 up the phone's video chip does it in a
        // fraction of the time (same rule as the NVIDIA card on Windows); below that the size is tight and x264 does it better
        val vw = if (vi.w > 0) vi.w else 1280
        val vh = if (vi.h > 0) vi.h else 720
        val oShort = if (sz.side > 0) sz.side.toDouble() else min(vw, vh).toDouble()
        val oLong = oShort * max(vw, vh) / min(vw, vh)
        val oFps = if (sz.fps > 0) sz.fps else min(if (vi.fps > 0) vi.fps else 30.0, 120.0)
        var hw = (vK * 1000) / (oShort * oLong * oFps) >= 0.06 && !oneTrack && HwVideo.usable(speed, fmt, info)
        var measured = false
        var size = 0L
        var tries = 0
        val notes = mutableListOf<String>()
        if (sz.side > 0) notes.add("${sz.side}p")
        if (sz.fps > 0) notes.add("${sz.fps.roundToInt()} fps")
        while (true) {
            ctx.stage(if (tries > 0) "Fine-tuning size" else "Compressing")
            if (hw) {
                // one run on the chip; it tends to go a few % over, so it aims a little lower the first time
                val k = vK * (if (tries > 0) 1.0 else 0.95)
                try {
                    HwVideo.encode(HwVideo.Job(src, out, inp.start, inp.end, sz.side, sz.fps, k.roundToInt(), if (info.audio != null) aK else 0), ctx)
                    vK = k   // a retry starts from the bitrate really used
                } catch (e: Skip) {
                    throw e
                } catch (e: Exception) {
                    hw = false   // this file on the processor, as before
                    continue
                }
            } else {
                val vcodec = if (webm)
                    listOf("-c:v", "libvpx-vp9", "-b:v", "${vK.roundToInt()}k", "-row-mt", "1", "-deadline", "good", "-cpu-used", VP9_SPEED[speed] ?: "2", "-pix_fmt", "yuv420p")
                else
                    listOf("-c:v", "libx264", "-preset", X264_PRESET[speed] ?: "medium", "-b:v", "${vK.roundToInt()}k", "-maxrate", "${(vK * 1.6).roundToInt()}k", "-bufsize", "${(vK * 2.5).roundToInt()}k", "-pix_fmt", "yuv420p")
                val base = inp.args + listOf("-map", "0:V:0") + (if (vf.isNotEmpty()) listOf("-vf", vf.joinToString(",")) else emptyList()) + vcodec + listOf("-passlogfile", passlog)
                // 1.13.2: the first pass only measures the video (same picture, same filters), so a retry at another bitrate reuses it
                val first = !measured
                if (first) { Ff.run(base + listOf("-pass", "1", "-an", "-f", "null", "-"), ctx, dur, 0.0, 0.45); measured = true }
                val acodec = when {
                    info.audio == null -> listOf("-an")
                    webm -> listOf("-map", if (oneTrack) "0:a:0" else "0:a", "-c:a", "libopus", "-b:a", "${aK}k") + st.args
                    else -> listOf("-map", if (oneTrack) "0:a:0" else "0:a", "-c:a", "aac", "-b:a", "${aK}k")
                }
                val cont = if (fmt == "mp4" || fmt == "mov") listOf("-movflags", "+faststart") else emptyList()
                Ff.run(base + listOf("-pass", "2") + acodec + sub.args + listOf("-map_metadata", "0") + cont + listOf(out.absolutePath), ctx, dur, if (first) 0.45 else 0.0, 1.0)
            }
            size = out.length()
            if (size <= ctx.limit || tries >= 2) break
            vK = vK * (target / size) * 0.96 - (if (tries > 0) 10 else 0)
            if (vK < 40) break
            tries++
        }
        val note = if (size > ctx.limit) "Couldn't fully reach the target without ruining quality." else ""
        return Result(out, size, listOf(inp.note, if (notes.isNotEmpty()) "Resized to " + notes.joinToString(", ") else "",
            if (oneTrack) "Only the first audio track kept, to fit the size" else tracksNote(info), st.note,
            if (tiny) "Very low quality: the video is long for this size" else "", sub.note, note).filter { it.isNotEmpty() }.joinToString(". "))
    }

    // ------------------------------------------------------------------ convert a video (no size goal)
    private val MP4_V = listOf("h264", "hevc", "av1", "mpeg4")
    private val MP4_A = listOf("aac", "mp3", "ac3", "eac3", "alac", "opus")
    private val WEBM_V = listOf("vp8", "vp9", "av1")
    private val WEBM_A = listOf("opus", "vorbis")

    fun convertVideo(src: File, outIn: File, s: Settings, ctx: Ctx): Result {
        val info = probe(src)
        val ext = src.extLower()
        val inp = input(src, s, info)
        var fmt = s.videoFormat
        if (fmt == "keep" && inp.trimmed) fmt = containerFor(ext, "keep")
        if (!inp.trimmed && (fmt == "keep" || (fmt == ext && s.resolution == "auto" && s.fps == "auto") || (fmt == "mp4" && ext == "m4v" && s.resolution == "auto"))) throw Skip("same format")
        val vi = info.video
        if (vi == null) {
            if (info.audio == null) throw Fail("ffmpeg could not process the file: no streams")
            return convertAudio(src, outIn, s.with("audioFormat" to (if (fmt == "mp3" || fmt == "m4a") fmt else "m4a")), ctx, info, "No video inside, saved as M4A audio")
        }
        if (fmt == "mp3" || fmt == "m4a") {
            if (info.audio == null) throw Fail("no audio track")
            return convertAudio(src, outIn.withExt(fmt), s.with("audioFormat" to fmt), ctx, info, "Audio only, extracted from the video")
        }
        val out = outIn.withExt(fmt)
        val shortSide = min(vi.w, vi.h)
        var side = if (s.resolution == "auto") 0 else min(s.resolution.toIntOrNull() ?: 0, shortSide)
        if (side >= shortSide) side = 0
        var fps = if (s.fps == "auto") 0.0 else min(s.fps.toDoubleOrNull() ?: 0.0, vi.fps)
        if (fps > 0 && abs(fps - vi.fps) < 0.5) fps = 0.0
        val vf = videoFilters(vi, Size(side and 1.inv(), fps))
        val okV = if (fmt == "webm") WEBM_V else if (fmt == "mkv") null else MP4_V
        val okA = if (fmt == "webm") WEBM_A else if (fmt == "mkv") null else MP4_A
        val copyV = !inp.trimmed && vf.isEmpty() && (okV == null || vi.codec in okV)
        val au = info.audio
        val copyA = au == null || okA == null || info.audioCodecs.all { it in okA }
        val filters = if (copyV) vf else vf + evenSides(vi, side and 1.inv(), fmt)
        val st = if (fmt == "webm" && !copyA) stereoArgs(info, info.audioCodecs.size) else Extra(emptyList(), "")
        val sub = subtitleArgs(info, fmt)
        val speed = s.speed
        val v = when {
            copyV -> listOf("-c:v", "copy") + (if (vi.codec == "hevc" && fmt != "mkv") listOf("-tag:v", "hvc1") else emptyList())
            fmt == "webm" -> listOf("-c:v", "libvpx-vp9", "-crf", "32", "-b:v", "0", "-row-mt", "1", "-deadline", "good", "-cpu-used", VP9_SPEED[speed] ?: "2", "-pix_fmt", "yuv420p")
            else -> listOf("-c:v", "libx264", "-crf", if (speed == "best") "19" else "21", "-preset", X264_PRESET[speed] ?: "medium", "-pix_fmt", "yuv420p")
        }
        val a = when {
            au == null -> listOf("-an")
            copyA -> listOf("-c:a", "copy")
            fmt == "webm" -> listOf("-c:a", "libopus", "-b:a", "128k") + st.args
            else -> listOf("-c:a", "aac", "-b:a", "160k")
        }
        ctx.stage("Converting")
        // 1.13.2: a re-encode to H.264 MP4 on the phone's video chip, like the NVIDIA card on Windows; any error: x264 as before.
        // AAC sound is copied, any other becomes AAC 160k (what ffmpeg does below for sound MP4 can't hold)
        if (!copyV && HwVideo.usable(speed, fmt, info)) {
            try {
                HwVideo.encode(HwVideo.Job(src, out, inp.start, inp.end, side and 1.inv(), fps, chipKbps(vi, side, fps, speed, info),
                    if (au != null && au.codec != "aac") 160 else 0), ctx)
                return Result(out, out.length(), listOf(inp.note, tracksNote(info), sub.note).filter { it.isNotEmpty() }.joinToString(". "))
            } catch (e: Skip) {
                throw e
            } catch (_: Exception) {
                ctx.progress(0.0)
            }
        }
        Ff.run(inp.args + listOf("-map", "0:V:0") + (if (au != null) listOf("-map", "0:a") else emptyList()) + sub.args +
            (if (filters.isNotEmpty()) listOf("-vf", filters.joinToString(",")) else emptyList()) + v + a + listOf("-map_metadata", "0") +
            (if (fmt == "mp4" || fmt == "mov") listOf("-movflags", "+faststart") else emptyList()) + listOf(out.absolutePath), ctx, inp.dur)
        return Result(out, out.length(), listOf(inp.note, if (copyV) "Not re-encoded: no quality lost" else "", tracksNote(info), st.note, sub.note).filter { it.isNotEmpty() }.joinToString(". "))
    }

    /**
     * Bitrate for a re-encode on the video chip with no size goal. The chip has no constant-quality mode like x264's CRF,
     * and needs more bits for the same look: 0.12 bits per pixel per frame (0.09 for Fast), about what x264 CRF 21 gives
     * on phone videos, never more than the original file uses.
     */
    private fun chipKbps(vi: VInfo, side: Int, fps: Double, speed: String, info: Info): Int {
        val w = if (vi.w > 0) vi.w else 1280
        val h = if (vi.h > 0) vi.h else 720
        val short = if (side > 0) side.toDouble() else min(w, h).toDouble()
        val long = short * max(w, h) / min(w, h)
        val f = if (fps > 0) fps else min(if (vi.fps > 0) vi.fps else 30.0, 120.0)
        var k = short * long * f * (if (speed == "fast") 0.09 else 0.12) / 1000
        if (info.bitrate > 0) k = min(k, info.bitrate.toDouble())
        return max(300.0, k).roundToInt()
    }

    // ------------------------------------------------------------------ audio
    private fun audioCodec(fmt: String, k: Int): List<String> = when (fmt) {
        "mp3" -> listOf("-c:a", "libmp3lame", "-b:a", "${k}k", "-id3v2_version", "3")
        "m4a" -> listOf("-c:a", "aac", "-b:a", "${k}k", "-movflags", "+faststart")
        "ogg" -> listOf("-c:a", "libvorbis", "-b:a", "${k}k")
        else -> listOf("-c:a", "libopus", "-b:a", "${k}k")
    }

    private fun audioOut(ext: String, want: String): String {
        if (want != "keep") return want
        if (ext == "mp3" || ext == "ogg" || ext == "opus") return ext
        if (ext == "m4a" || ext == "aac" || ext == "m4b") return "m4a"
        return "mp3"
    }

    /** The bitrates an MP3 can have: LAME takes the nearest one, also a higher one, so the nearest lower one is asked for. */
    private val MP3_KBPS = listOf(24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320)

    fun compressAudio(src: File, outIn: File, s: Settings, target: Double, ctx: Ctx, infoIn: Info? = null, noteIn: String = ""): Result {
        val info = infoIn ?: probe(src)
        val au = info.audio ?: throw Fail("no audio track")
        if (info.duration <= 0) throw Fail("couldn't read the length of this audio")
        val ext = src.extLower()
        val fmt = audioOut(ext, s.audioFormat)
        val out = outIn.withExt(fmt)
        var note = noteIn
        if (note.isEmpty() && fmt != ext && !(fmt == "m4a" && (ext == "aac" || ext == "m4b"))) note = "Saved as ${fmt.uppercase()} (from ${ext.uppercase()})"
        val inp = input(src, s, info)
        val mono = s.audioMono && !au.mono
        var k = floor(target * 8 / inp.dur / 1000 * 0.97).toInt()
        val maxK = if (fmt == "opus") 256 else 320
        val minK = if (fmt == "opus") 12 else 24
        if (k < minK) throw Fail("target too small")
        k = min(k, if (mono) 192 else maxK)
        if (info.bitrate > 0 && k >= info.bitrate && fmt == ext && !inp.trimmed && !mono) throw Skip("already well compressed")
        val cov = if (info.video != null) Extra(emptyList(), "") else coverArgs(info, fmt)
        val st = if (fmt == "opus") stereoArgs(info, 1) else Extra(emptyList(), "")
        var tries = 0
        while (true) {
            if (fmt == "mp3") k = MP3_KBPS.last { b -> b <= k }
            val extra = mutableListOf<String>()
            if ((k < 48 && !au.mono) || s.audioMono) extra += listOf("-ac", "1") else extra += st.args
            if (k < 40 && fmt != "opus") extra += listOf("-ar", "22050")
            ctx.stage(if (tries > 0) "Fine-tuning size" else "Compressing")
            Ff.run(inp.args + listOf("-map", "0:a:0") + audioCodec(fmt, k) + extra + (if (cov.args.isNotEmpty()) cov.args else listOf("-vn")) + listOf("-map_metadata", "0", out.absolutePath), ctx, inp.dur)
            if (out.length() <= ctx.limit || tries >= 3) break
            // over the size (the cover picture counts too, and some encoders go a little over): the difference comes off the bitrate
            val next = min(k - 1, floor(k - (out.length() - target) * 8 / inp.dur / 1000).toInt())
            if (next < minK) break
            k = next
            tries++
        }
        val size = out.length()
        return Result(out, size, listOf(note, inp.note, if (mono) "Mono" else "", if (k < 48) "" else st.note, cov.note,
            if (size > ctx.limit) "Couldn't fully reach the target without ruining quality." else "").filter { it.isNotEmpty() }.joinToString(". "))
    }

    fun convertAudio(src: File, outIn: File, s: Settings, ctx: Ctx, infoIn: Info? = null, note: String = ""): Result {
        val info = infoIn ?: probe(src)
        val au = info.audio ?: throw Fail("no audio track")
        val ext = src.extLower()
        val inp = input(src, s, info)
        val mono = s.audioMono && !au.mono
        var fmt = s.audioFormat
        if (fmt == "keep" && (inp.trimmed || mono)) fmt = audioOut(ext, "keep")
        if (!inp.trimmed && !mono && (fmt == "keep" || fmt == ext || (fmt == "m4a" && ext == "aac" && info.video == null))) throw Skip("same format")
        val out = outIn.withExt(fmt)
        val codec = when (fmt) {
            "mp3" -> listOf("-c:a", "libmp3lame", "-q:a", "2", "-id3v2_version", "3")
            "m4a" -> if (au.codec == "aac" && !mono && !inp.trimmed) listOf("-c:a", "copy") else listOf("-c:a", "aac", "-b:a", if (mono) "96k" else "192k")
            "ogg" -> listOf("-c:a", "libvorbis", "-q:a", "6")
            else -> listOf("-c:a", "libopus", "-b:a", "128k")
        }
        val cov = if (info.video != null) Extra(emptyList(), "") else coverArgs(info, fmt)
        val st = if (fmt == "opus" && !mono) stereoArgs(info, 1) else Extra(emptyList(), "")
        ctx.stage("Converting")
        Ff.run(inp.args + listOf("-map", "0:a:0") + codec + (if (mono) listOf("-ac", "1") else st.args) + (if (cov.args.isNotEmpty()) cov.args else listOf("-vn")) + listOf("-map_metadata", "0") +
            (if (fmt == "m4a") listOf("-movflags", "+faststart") else emptyList()) + listOf(out.absolutePath), ctx, inp.dur)
        return Result(out, out.length(), listOf(note, inp.note, if (mono) "Mono" else "", st.note, cov.note).filter { it.isNotEmpty() }.joinToString(". "))
    }

    // ------------------------------------------------------------------ for the tick boxes and the before/after view
    fun inspect(file: File): org.json.JSONObject = try {
        val i = probe(file)
        org.json.JSONObject().put("duration", i.duration).put("w", i.video?.w ?: 0).put("h", i.video?.h ?: 0).put("fps", i.video?.fps ?: 0.0)
            .put("video", i.video != null).put("audio", i.audio != null).put("mono", i.audio?.mono == true).put("bitrate", i.bitrate)
    } catch (_: Exception) { org.json.JSONObject().put("unreadable", true) }

    /** One frame as JPEG at [at] seconds (for the before/after view). */
    fun frame(file: File, at: Double, outJpg: File, maxSide: Int = 1280): File {
        Ff.run(listOf("-ss", "%.2f".format(java.util.Locale.US, max(0.0, at)), "-i", file.absolutePath, "-frames:v", "1", "-vf", "scale='min($maxSide,iw)':-2", "-q:v", "3", outJpg.absolutePath))
        return outJpg
    }
}
