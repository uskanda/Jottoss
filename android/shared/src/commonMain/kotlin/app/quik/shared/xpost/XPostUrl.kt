package app.quik.shared.xpost

/**
 * A post URL of X: the host is x.com or twitter.com (with or without www. or mobile.), the path is
 * /<name>/status/<digits>, /i/status/<digits> or /i/web/status/<digits> (x-post-media spec).
 */
private val POST_URL =
    Regex("""https?://(?:www\.|mobile\.)?(?:x|twitter)\.com/(?:[A-Za-z0-9_]{1,15}/status|i/web/status)/(\d{1,19})(?!\d)""")

/** The ids of the X posts a memo body links to, in order of appearance and without repeats. */
fun xPostIds(body: String): List<String> =
    POST_URL
        .findAll(body)
        .map { it.groupValues[1] }
        .distinct()
        .toList()
