package com.workpasshub.android

import com.workpasshub.android.data.FaceCaptureFiles
import java.io.File
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class FaceCaptureFilesTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun startupRemovesOnlyOrphanedFaceCaptureFiles() {
        val cache = folder.newFolder("cache")
        val orphan = FaceCaptureFiles.create(cache).apply { writeText("synthetic") }
        val other = File(cache, "unrelated.jpg").apply { writeText("keep") }
        val otherSuffix = File(cache, "face-capture-not-a-jpeg.png").apply { writeText("keep") }
        val directory = File(cache, "face-capture-directory.jpg").apply { mkdir() }
        val nested = File(directory, "preserve.txt").apply { writeText("keep") }
        FaceCaptureFiles.cleanAfterProcessRestart(cache)
        assertFalse(orphan.exists())
        assertTrue(other.exists()); assertTrue(otherSuffix.exists()); assertTrue(nested.exists())
        FaceCaptureFiles.cleanAfterProcessRestart(cache)
        assertTrue(other.exists())
    }
}
