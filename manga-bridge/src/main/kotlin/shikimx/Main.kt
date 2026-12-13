package shikimx

import io.javalin.Javalin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Request
import org.koitharu.kotatsu.parsers.MangaParser
import org.koitharu.kotatsu.parsers.model.ContentType
import org.koitharu.kotatsu.parsers.model.Manga
import org.koitharu.kotatsu.parsers.model.MangaChapter
import org.koitharu.kotatsu.parsers.model.MangaListFilter
import org.koitharu.kotatsu.parsers.model.MangaPage
import org.koitharu.kotatsu.parsers.model.ParserMangaSource
import org.koitharu.kotatsu.parsers.model.SortOrder
import java.net.URI
import java.util.concurrent.ConcurrentHashMap

fun main() {
    val port = System.getenv("MANGA_BRIDGE_PORT")?.toIntOrNull() ?: 8091
    val host = System.getenv("MANGA_BRIDGE_HOST") ?: "127.0.0.1"
    val loaderContext = BridgeLoaderContext()
    val parserCache = ConcurrentHashMap<String, MangaParser>()

    fun getParser(sourceName: String): Pair<ParserMangaSource, MangaParser>? {
        val src = loaderContext.parsers.findSource(sourceName) ?: return null
        val parser = parserCache.computeIfAbsent(src.name) {
            loaderContext.newParserInstance(src)
        }
        return src to parser
    }

    val allSources = loaderContext.parsers.sources.filter { !it.isBroken }
    val ruCount = allSources.count { it.locale.equals("ru", ignoreCase = true) || it.locale.isBlank() }

    val app = Javalin.create { cfg ->
        cfg.showJavalinBanner = false
    }

    app.get("/health") { ctx ->
        ctx.json(
            mapOf(
                "ok" to true,
                "sources_total" to allSources.size,
                "sources_ru" to ruCount,
                "revision" to loaderContext.parsers.revision,
            )
        )
    }

    app.get("/sources") { ctx ->
        val rawLang = ctx.queryParam("lang")?.trim()?.lowercase().orEmpty()
        val lang = if (rawLang.isEmpty()) "all" else rawLang
        val includeNsfw = ctx.queryParam("nsfw") == "1" || ctx.queryParam("nsfw") == "true"
        val filtered = allSources.filter { src ->
            if (!includeNsfw && src.contentType == ContentType.HENTAI) return@filter false
            when (lang) {
                "all" -> true
                "ru" -> src.locale.equals("ru", ignoreCase = true) || src.locale.isBlank()
                else -> src.locale.equals(lang, ignoreCase = true) || src.locale.isBlank()
            }
        }.sortedWith(
            compareBy<ParserMangaSource>(
                {
                    when (it.name) {
                        "SENKURO" -> 0
                        "DESUME" -> 1
                        "MANGABALL_RU" -> 2
                        "MANGABUFF" -> 3
                        "READMANGA_RU" -> 4
                        "REMANGA" -> 5
                        "MANGALIB" -> 6
                        "MANGADEX" -> 7
                        "MANGACHAN" -> 8
                        else -> if (it.locale.equals("ru", ignoreCase = true)) 15 else 25
                    }
                },
                { it.title.lowercase() }
            )
        )
        ctx.json(
            mapOf(
                "total" to filtered.size,
                "sources" to filtered.map { s ->
                    mapOf(
                        "name" to s.name,
                        "title" to s.title,
                        "locale" to s.locale,
                        "contentType" to s.contentType.name,
                        "nsfw" to (s.contentType == ContentType.HENTAI),
                    )
                }
            )
        )
    }

    fun normalizeTitle(s: String): String =
        s.lowercase()
            .replace(Regex("[^\\p{L}\\p{N}]+"), " ")
            .trim()

    fun scoreMatch(title: String, altTitles: Collection<String>, queries: List<String>): Int {
        val candidates = (listOf(title) + altTitles).map(::normalizeTitle).filter { it.isNotEmpty() }
        if (candidates.isEmpty()) return 0
        var best = 0
        for (q in queries) {
            val nq = normalizeTitle(q)
            if (nq.isEmpty()) continue
            for ((idx, cand) in candidates.withIndex()) {
                val primaryBonus = if (idx == 0) 5 else 0
                val score = when {
                    cand == nq -> 100 + primaryBonus
                    cand.startsWith("$nq ") || cand.startsWith("$nq:") -> 72 + primaryBonus - minOf(20, cand.length - nq.length)
                    cand.contains(" $nq ") || cand.endsWith(" $nq") -> 45 + primaryBonus - minOf(20, cand.length - nq.length)
                    cand.contains(nq) -> 28 + primaryBonus - minOf(15, cand.length - nq.length)
                    else -> 5
                }
                if (score > best) best = score
            }
        }
        return best
    }

    app.get("/search") { ctx ->
        val query = ctx.queryParam("q")?.trim().orEmpty()
        val altQuery = ctx.queryParam("alt")?.trim().orEmpty()
        val sourceName = ctx.queryParam("source")?.trim().orEmpty()
        val lang = ctx.queryParam("lang")?.trim()?.lowercase().orEmpty().ifEmpty { "ru" }
        val limit = (ctx.queryParam("limit")?.toIntOrNull() ?: 20).coerceIn(1, 50)
        if (query.isEmpty() && altQuery.isEmpty()) {
            ctx.status(400).json(mapOf("error" to "Missing q"))
            return@get
        }

        val allQueries = listOf(query, altQuery).filter { it.isNotBlank() }.distinct()
        val primaryQuery = query.ifBlank { altQuery }
        val latinQuery = allQueries.firstOrNull { it.any { ch -> ch in 'a'..'z' || ch in 'A'..'Z' } } ?: primaryQuery

        val isAuto = sourceName.isEmpty() || sourceName == "AUTO"
        val targetSources: List<String> = if (!isAuto) {
            listOf(sourceName)
        } else if (lang == "en") {
            val preferred = listOf("MANGADEX", "MANGABALL", "MANGAFIRE", "MANGAKAKALOT", "WEBCENTRAL", "BATO")
                .filter { loaderContext.parsers.findSource(it) != null }
            if (preferred.size >= 4) preferred else (preferred + allSources.filter { it.locale.equals("en", true) && it.contentType != ContentType.HENTAI }.map { it.name }).distinct().take(6)
        } else {
            listOf("SENKURO", "MANGABALL_RU", "DESUME", "MANGABUFF", "READMANGA_RU", "REMANGA", "MANGADEX")
                .filter { loaderContext.parsers.findSource(it) != null }
        }

        val perSource = runBlocking(Dispatchers.IO) {
            targetSources.map { sName ->
                async {
                    withTimeoutOrNull(9000L) {
                        try {
                            val (src, parser) = getParser(sName) ?: return@withTimeoutOrNull emptyList()
                            val order = parser.availableSortOrders.firstOrNull { it == SortOrder.RELEVANCE }
                                ?: parser.availableSortOrders.firstOrNull { it == SortOrder.POPULARITY }
                                ?: parser.availableSortOrders.first()
                            val preferLatin = src.locale.equals("en", true) || src.locale.isBlank() || src.name.startsWith("MANGABALL")
                            val firstQ = if (preferLatin) latinQuery else primaryQuery
                            val fallbackQ = if (firstQ == primaryQuery) altQuery else primaryQuery

                            var list = parser.getList(0, order, MangaListFilter(query = firstQ))
                            if (list.isEmpty() && fallbackQ.isNotBlank() && fallbackQ != firstQ) {
                                list = parser.getList(0, order, MangaListFilter(query = fallbackQ))
                            }
                            list.take(20).map { m ->
                                val score = scoreMatch(m.title, m.altTitles, allQueries)
                                score to mapOf(
                                    "id" to m.id,
                                    "title" to m.title,
                                    "altTitle" to (m.altTitles.firstOrNull() ?: ""),
                                    "url" to m.url,
                                    "publicUrl" to m.publicUrl,
                                    "coverUrl" to (m.coverUrl ?: ""),
                                    "rating" to m.rating,
                                    "source" to src.name,
                                    "sourceTitle" to src.title,
                                    "locale" to src.locale,
                                    "matchScore" to score,
                                )
                            }.sortedByDescending { it.first }
                                .let { sorted -> if (isAuto) sorted.take(3) else sorted }
                        } catch (_: Throwable) {
                            emptyList()
                        }
                    } ?: emptyList()
                }
            }.awaitAll().flatten()
        }

        val ranked = perSource
            .sortedByDescending { it.first }
            .map { it.second }
            .take(limit)

        ctx.json(mapOf("items" to ranked, "count" to ranked.size))
    }

    app.get("/chapters") { ctx ->
        val sourceName = ctx.queryParam("source")?.trim().orEmpty()
        val url = ctx.queryParam("url")?.trim().orEmpty()
        val publicUrl = ctx.queryParam("publicUrl")?.trim().orEmpty().ifEmpty { url }
        val title = ctx.queryParam("title")?.trim().orEmpty()
        val mangaId = ctx.queryParam("id")?.toLongOrNull() ?: url.hashCode().toLong()

        val pair = getParser(sourceName)
        if (pair == null || url.isEmpty()) {
            ctx.status(400).json(mapOf("error" to "Invalid source or url"))
            return@get
        }
        val (src, parser) = pair

        try {
            val stub = Manga(
                id = mangaId,
                title = title,
                altTitles = emptySet(),
                url = url,
                publicUrl = publicUrl,
                rating = -1f,
                contentRating = null,
                coverUrl = null,
                tags = emptySet(),
                state = null,
                authors = emptySet(),
                source = src,
            )
            val details = runBlocking(Dispatchers.IO) {
                withTimeoutOrNull(14000L) { parser.getDetails(stub) }
            }
            if (details == null) {
                ctx.status(504).json(mapOf("error" to "Timeout loading chapters"))
                return@get
            }
            val chapters = (details.chapters ?: emptyList()).mapIndexed { idx, ch ->
                mapOf(
                    "id" to ch.id,
                    "index" to idx,
                    "number" to ch.number,
                    "volume" to ch.volume,
                    "title" to (ch.title ?: ""),
                    "url" to ch.url,
                    "scanlator" to (ch.scanlator ?: ""),
                    "branch" to (ch.branch ?: ""),
                    "uploadDate" to ch.uploadDate,
                )
            }
            ctx.json(
                mapOf(
                    "source" to src.name,
                    "sourceTitle" to src.title,
                    "title" to details.title,
                    "publicUrl" to details.publicUrl,
                    "chapters" to chapters,
                )
            )
        } catch (e: Throwable) {
            ctx.status(502).json(mapOf("error" to (e.message ?: e.javaClass.simpleName)))
        }
    }

    app.get("/pages") { ctx ->
        val sourceName = ctx.queryParam("source")?.trim().orEmpty()
        val chapterUrl = ctx.queryParam("url")?.trim().orEmpty()
        val chapterId = ctx.queryParam("id")?.toLongOrNull() ?: chapterUrl.hashCode().toLong()
        val chapterNum = ctx.queryParam("number")?.toFloatOrNull() ?: 0f

        val pair = getParser(sourceName)
        if (pair == null || chapterUrl.isEmpty()) {
            ctx.status(400).json(mapOf("error" to "Invalid source or chapter url"))
            return@get
        }
        val (src, parser) = pair

        try {
            val stubCh = MangaChapter(
                id = chapterId,
                title = null,
                number = chapterNum,
                volume = 0,
                url = chapterUrl,
                scanlator = null,
                uploadDate = 0L,
                branch = null,
                source = src,
            )
            val pages = runBlocking(Dispatchers.IO) {
                withTimeoutOrNull(14000L) {
                    val rawPages = parser.getPages(stubCh)
                    rawPages.mapIndexed { idx, page ->
                        val resolvedUrl = try {
                            parser.getPageUrl(page)
                        } catch (_: Throwable) {
                            page.url
                        }
                        mapOf(
                            "index" to idx,
                            "url" to resolvedUrl,
                            "source" to src.name,
                        )
                    }
                }
            }
            if (pages == null) {
                ctx.status(504).json(mapOf("error" to "Timeout loading pages"))
                return@get
            }
            ctx.json(mapOf("pages" to pages, "count" to pages.size))
        } catch (e: Throwable) {
            ctx.status(502).json(mapOf("error" to (e.message ?: e.javaClass.simpleName)))
        }
    }

    app.get("/image") { ctx ->
        val sourceName = ctx.queryParam("source")?.trim().orEmpty()
        val rawUrl = ctx.queryParam("url")?.trim().orEmpty()
        if (rawUrl.isEmpty() || !(rawUrl.startsWith("http://") || rawUrl.startsWith("https://"))) {
            ctx.status(400).result("Invalid url")
            return@get
        }

        val pair = getParser(sourceName)
        val parser = pair?.second

        try {
            val client = if (parser != null) {
                loaderContext.httpClient.newBuilder()
                    .addInterceptor(parser)
                    .build()
            } else {
                loaderContext.httpClient
            }

            val reqBuilder = Request.Builder().url(rawUrl)
            if (parser != null) {
                try {
                    val hdrs = parser.getRequestHeaders()
                    for (i in 0 until hdrs.size) {
                        reqBuilder.header(hdrs.name(i), hdrs.value(i))
                    }
                } catch (_: Throwable) {
                    // ignore
                }
                if (reqBuilder.build().header("Referer").isNullOrBlank()) {
                    reqBuilder.header("Referer", "https://${parser.domain}/")
                }
            } else {
                val uri = URI(rawUrl)
                reqBuilder.header("Referer", "${uri.scheme}://${uri.host}/")
            }

            client.newCall(reqBuilder.build()).execute().use { resp ->
                if (!resp.isSuccessful) {
                    ctx.status(resp.code).result("Upstream ${resp.code}")
                    return@get
                }
                val body = resp.body?.bytes()
                if (body == null || body.isEmpty()) {
                    ctx.status(502).result("Empty image")
                    return@get
                }
                val ct = resp.header("Content-Type") ?: "image/jpeg"
                ctx.header("Cache-Control", "public, max-age=86400")
                ctx.contentType(ct).result(body)
            }
        } catch (e: Throwable) {
            ctx.status(502).result(e.message ?: "Image fetch error")
        }
    }

    app.start(host, port)
    println("ShikiMX Manga Bridge listening on http://$host:$port ($ruCount RU/multi sources, ${allSources.size} total)")
}
