package com.workpasshub.android.data

import java.io.File

/** CameraX may leave a private temporary capture if the process dies before its callback. */
internal object FaceCaptureFiles {
    private const val PREFIX = "face-capture-"
    private const val SUFFIX = ".jpg"

    fun create(cache: File): File = File.createTempFile(PREFIX, SUFFIX, cache)

    /** Called once when the app process starts, before a new capture can begin. */
    fun cleanAfterProcessRestart(cache: File) {
        val files = runCatching { cache.listFiles() }.getOrNull() ?: return
        files.forEach { file ->
            runCatching {
                if (file.name.startsWith(PREFIX) && file.name.endsWith(SUFFIX) && file.isFile) file.delete()
            }
        }
    }
}
