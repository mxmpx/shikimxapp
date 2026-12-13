package shikimx

import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.koitharu.kotatsu.parsers.MangaLoaderContext
import org.koitharu.kotatsu.parsers.ParsersBundle
import org.koitharu.kotatsu.parsers.bitmap.Bitmap
import org.koitharu.kotatsu.parsers.bitmap.Rect
import org.koitharu.kotatsu.parsers.config.ConfigKey
import org.koitharu.kotatsu.parsers.config.MangaSourceConfig
import org.koitharu.kotatsu.parsers.core.ParsersBundleImpl
import org.koitharu.kotatsu.parsers.model.MangaSource
import org.koitharu.kotatsu.parsers.network.UserAgents
import org.koitharu.kotatsu.parsers.util.requireBody
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import javax.imageio.ImageIO

class InMemoryCookieJar : CookieJar {
    private val store = ConcurrentHashMap<String, MutableList<Cookie>>()

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        if (cookies.isEmpty()) return
        val host = url.host
        val list = store.computeIfAbsent(host) { mutableListOf() }
        synchronized(list) {
            for (c in cookies) {
                list.removeAll { it.name == c.name && it.path == c.path }
                if (c.expiresAt >= System.currentTimeMillis()) {
                    list.add(c)
                }
            }
        }
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        val now = System.currentTimeMillis()
        val out = mutableListOf<Cookie>()
        for ((host, list) in store) {
            if (url.host == host || url.host.endsWith(".$host")) {
                synchronized(list) {
                    list.removeAll { it.expiresAt < now }
                    out.addAll(list.filter { it.matches(url) })
                }
            }
        }
        return out
    }
}

class DefaultSourceConfig : MangaSourceConfig {
    override fun <T> get(key: ConfigKey<T>): T = key.defaultValue
}

class JvmBitmap(val image: BufferedImage) : Bitmap {
    override val width: Int get() = image.width
    override val height: Int get() = image.height

    override fun drawBitmap(sourceBitmap: Bitmap, src: Rect, dst: Rect) {
        val srcImg = (sourceBitmap as JvmBitmap).image
        val g = image.createGraphics()
        try {
            g.drawImage(
                srcImg,
                dst.left, dst.top, dst.right, dst.bottom,
                src.left, src.top, src.right, src.bottom,
                null
            )
        } finally {
            g.dispose()
        }
    }

    fun toPngBytes(): ByteArray {
        val baos = ByteArrayOutputStream()
        ImageIO.write(image, "png", baos)
        return baos.toByteArray()
    }
}

class DefaultHeadersInterceptor(private val ua: String) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val req = chain.request()
        val builder = req.newBuilder()
        if (req.header("User-Agent").isNullOrBlank()) {
            builder.header("User-Agent", ua)
        }
        return chain.proceed(builder.build())
    }
}

class BridgeLoaderContext : MangaLoaderContext() {
    override val cookieJar: CookieJar = InMemoryCookieJar()

    @OptIn(org.koitharu.kotatsu.parsers.DirectParsersAccess::class)
    override val parsers: ParsersBundle
        get() = ParsersBundleImpl

    override val httpClient: OkHttpClient = OkHttpClient.Builder()
        .cookieJar(cookieJar)
        .addInterceptor(DefaultHeadersInterceptor(getDefaultUserAgent()))
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    override fun getPreferredLocales(): List<Locale> = listOf(Locale.forLanguageTag("ru"), Locale.ENGLISH)

    @Deprecated("Provide a base url")
    override suspend fun evaluateJs(script: String): String? = null

    override suspend fun evaluateJs(baseUrl: String, script: String, timeout: Long): String? = null

    override fun getConfig(source: MangaSource): MangaSourceConfig = DefaultSourceConfig()

    override fun getDefaultUserAgent(): String = UserAgents.FIREFOX_DESKTOP

    override fun redrawImageResponse(response: Response, redraw: (Bitmap) -> Bitmap): Response {
        val srcImage = response.requireBody().byteStream().use { ImageIO.read(it) }
            ?: return response
        val resBitmap = redraw(JvmBitmap(srcImage)) as JvmBitmap
        val png = resBitmap.toPngBytes()
        return response.newBuilder()
            .body(png.toResponseBody("image/png".toMediaTypeOrNull()))
            .build()
    }

    override fun createBitmap(width: Int, height: Int): Bitmap {
        return JvmBitmap(BufferedImage(width.coerceAtLeast(1), height.coerceAtLeast(1), BufferedImage.TYPE_INT_RGB))
    }
}
