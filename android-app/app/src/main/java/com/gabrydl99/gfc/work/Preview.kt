package com.gabrydl99.gfc.work

import android.os.ParcelFileDescriptor
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FilterInputStream
import java.io.InputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** The before/after view: pictures of the original and of the result, shown by the page through
 *  https://appassets.androidplatform.net/local/<token> (only files handed out here can be opened that way). */
object Preview {
    private val shared = ConcurrentHashMap<String, File>()
    private val dir get() = File(Engine.app.cacheDir, "views").apply { mkdirs() }

    fun share(f: File): String {
        val t = UUID.randomUUID().toString().replace("-", "") + "." + f.extLower().ifEmpty { "bin" }
        shared[t] = f
        return "https://appassets.androidplatform.net/local/$t"
    }
    fun fileOf(token: String): File? = shared[token]

    /** The answer to the "Range" header a video or a sound sends to start and to jump. */
    class Part(val stream: InputStream, val contentRange: String)

    /** null = no usable range: the whole file is sent. [Part.stream] starts at the beginning of the file on purpose: the
     *  WebView itself skips to the first byte asked for (skipping here too would skip twice). It only stops at the last one. */
    fun part(f: File, range: String?): Part? {
        val (from, to) = Regex("^bytes=(\\d*)-(\\d*)$").find(range?.trim() ?: "")?.destructured ?: return null
        val size = f.length()
        if (size > Int.MAX_VALUE) return null   // the WebView counts in 32 bits: over 2 GB the file goes whole, as before
        val a = if (from.isEmpty()) maxOf(0L, size - (to.toLongOrNull() ?: return null)) else from.toLongOrNull() ?: return null
        val b = if (from.isEmpty() || to.isEmpty()) size - 1 else minOf(to.toLongOrNull() ?: return null, size - 1)
        if (a > b) return null
        return Part(upTo(FileInputStream(f), b + 1), "bytes $a-$b/$size")
    }

    /** The first [length] bytes of [s]. */
    private fun upTo(s: InputStream, length: Long): InputStream = object : FilterInputStream(s) {
        private var left = length
        override fun available(): Int = minOf(left, super.available().toLong()).toInt()
        override fun read(): Int = if (left <= 0) -1 else super.read().also { if (it >= 0) left-- }
        override fun read(b: ByteArray, off: Int, len: Int): Int =
            if (left <= 0) -1 else super.read(b, off, minOf(len.toLong(), left).toInt()).also { if (it > 0) left -= it }
        override fun skip(n: Long): Long = super.skip(minOf(n, left).coerceAtLeast(0)).also { left -= it }
    }

    private fun pfdOf(f: File) = ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY)

    /** 1.11: a small picture of a file still in the list (photo, first PDF page, a video frame); empty for the rest. */
    fun thumb(j: JSONObject): JSONObject {
        val item = Engine.item(j.optInt("id")) ?: return JSONObject()
        return try {
            val f = Engine.readable(item)
            val out = File(dir, "thumb-${item.id}-${System.currentTimeMillis()}." + (if (item.kind == "VIDEO") "jpg" else "png"))
            when (item.kind) {
                "IMAGE" -> { Images.previewPng(f, out, 200, Ctx(item, dir, false)); JSONObject().put("url", share(out)) }
                "PDF" -> { pfdOf(f).use { Pdf.renderPage(it, 0, 200, out) }; JSONObject().put("url", share(out)) }
                "VIDEO" -> {
                    val d = Media.inspect(f).optDouble("duration", 0.0).takeIf { !it.isNaN() && it > 0 } ?: 0.0
                    Media.frame(f, minOf(30.0, d * 0.1), out, 320)
                    JSONObject().put("url", share(out))
                }
                else -> JSONObject()
            }
        } catch (e: Throwable) { JSONObject() }
    }

    /** 1.11: what a thumbnail opens: a big picture, the video or audio to play, or the file for the phone's own app (PDF, Office). */
    fun look(j: JSONObject): JSONObject {
        val item = Engine.item(j.optInt("id")) ?: return JSONObject().put("type", "none")
        return try {
            val f = Engine.readable(item)
            when (item.kind) {
                "IMAGE" -> {
                    val out = File(dir, "look-${item.id}-${System.currentTimeMillis()}.png")
                    Images.previewPng(f, out, 2000, Ctx(item, dir, false))
                    JSONObject().put("type", "image").put("url", share(out))
                }
                "VIDEO" -> JSONObject().put("type", "video").put("url", share(f)).put("path", f.absolutePath)
                "AUDIO" -> JSONObject().put("type", "audio").put("url", share(f)).put("path", f.absolutePath)
                else -> JSONObject().put("type", "open").put("path", f.absolutePath)
            }
        } catch (e: Throwable) { JSONObject().put("type", "none").put("error", e.message ?: e.javaClass.simpleName) }
    }

    /** [it] is the page's file (id, kind, held/out); [page] is the PDF page to show. */
    fun make(j: JSONObject, page: Int): JSONObject {
        val item = Engine.item(j.optInt("id")) ?: return JSONObject().put("type", "none").put("error", "not in the list")
        val afterPath = j.optString("held").ifEmpty { j.optString("out") }
        val after = File(afterPath)
        if (afterPath.isEmpty() || !after.exists()) return JSONObject().put("type", "none").put("error", "the result isn't there anymore")
        val before = Engine.readable(item)
        val tag = "${item.id}-${System.currentTimeMillis()}"
        val ctx = Ctx(item, dir, false)
        return try {
            when (item.kind) {
                "IMAGE" -> {
                    val a = File(dir, "$tag-a.png"); val b = File(dir, "$tag-b.png")
                    val sa = Images.previewPng(before, a, 2000, ctx); val sb = Images.previewPng(after, b, 2000, ctx)
                    JSONObject().put("type", "image").put("before", share(a)).put("after", share(b)).put("info", JSONArray(listOf("${sa.first}×${sa.second}", "${sb.first}×${sb.second}")))
                }
                "PDF" -> {
                    val a = File(dir, "$tag-a.png"); val b = File(dir, "$tag-b.png")
                    val na = pfdOf(before).use { Pdf.renderPage(it, page, 1400, a) }
                    val nb = pfdOf(after).use { Pdf.renderPage(it, page, 1400, b) }
                    JSONObject().put("type", "pdf").put("before", share(a)).put("after", share(b)).put("pages", minOf(na, nb)).put("page", page)
                }
                "VIDEO" -> {
                    val ia = Media.inspect(before); val ib = Media.inspect(after)
                    val t0 = j.optJSONObject("trim")?.optDouble("trimStart", 0.0)?.takeIf { !it.isNaN() } ?: 0.0
                    val da = ib.optDouble("duration", 0.0).takeIf { it > 0 } ?: ia.optDouble("duration", 0.0)
                    val a = Media.frame(before, t0 + da * 0.35, File(dir, "$tag-a.jpg"))
                    val b = Media.frame(after, ib.optDouble("duration", 0.0) * 0.35, File(dir, "$tag-b.jpg"))
                    JSONObject().put("type", "video").put("before", share(a)).put("after", share(b))
                        .put("info", JSONArray(listOf("${ia.optInt("w")}×${ia.optInt("h")}", "${ib.optInt("w")}×${ib.optInt("h")}")))
                }
                "AUDIO" -> JSONObject().put("type", "audio").put("before", share(before)).put("after", share(after))
                else -> JSONObject().put("type", "none")
            }
        } catch (e: Throwable) { JSONObject().put("type", "none").put("error", e.message ?: e.javaClass.simpleName) }
    }
}
