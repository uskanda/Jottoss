package app.quik.shared.xpost

import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals

class XSourcePostReaderTest {
    private val asked = mutableListOf<String>()
    private var settings = XSettings(enabled = true, source = XSource.SERVER)

    private fun answering(name: String) =
        XPostReader { id ->
            asked += name
            XReadResult.Read(XPost(id, emptyList(), emptyList()))
        }

    private val reader = XSourcePostReader(settings = { settings }, server = answering("server"), api = answering("api"))

    @Test
    fun theChosenSourceAloneIsAsked() =
        runTest {
            reader.read("1")
            settings = XSettings(enabled = true, bearerToken = "t", source = XSource.X_API)
            reader.read("2")

            assertEquals(listOf("server", "api"), asked)
        }
}
