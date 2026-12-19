package com.workpasshub.android.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathBuilder
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.unit.dp

/** A small, consistent 24dp outline family; labels always carry the meaning too. */
internal object WorkspaceIcons {
    val Payroll = outline("Payroll") {
        moveTo(5f, 21f); lineTo(5f, 5f); quadTo(5f, 3f, 7f, 3f)
        lineTo(17f, 3f); quadTo(19f, 3f, 19f, 5f); lineTo(19f, 21f)
        lineTo(15.5f, 19f); lineTo(12f, 21f); lineTo(8.5f, 19f); close()
        moveTo(8.5f, 8f); lineTo(15.5f, 8f)
        moveTo(8.5f, 12f); lineTo(15.5f, 12f)
        moveTo(8.5f, 16f); lineTo(12f, 16f)
    }
    val Leave = outline("Leave") {
        moveTo(7f, 3f); lineTo(7f, 7f); moveTo(17f, 3f); lineTo(17f, 7f)
        moveTo(6f, 5f); lineTo(18f, 5f); quadTo(21f, 5f, 21f, 8f)
        lineTo(21f, 18f); quadTo(21f, 21f, 18f, 21f)
        lineTo(6f, 21f); quadTo(3f, 21f, 3f, 18f)
        lineTo(3f, 8f); quadTo(3f, 5f, 6f, 5f)
        moveTo(3f, 10f); lineTo(21f, 10f)
        moveTo(8f, 18f); curveTo(8f, 13f, 12f, 13f, 16f, 13f)
        curveTo(16f, 18f, 12f, 19f, 9f, 17f)
        moveTo(8f, 19f); lineTo(13f, 15f)
    }
    val Attendance = outline("Attendance") {
        moveTo(21f, 12f); curveTo(21f, 17f, 17f, 21f, 12f, 21f)
        curveTo(7f, 21f, 3f, 17f, 3f, 12f)
        curveTo(3f, 7f, 7f, 3f, 12f, 3f)
        curveTo(17f, 3f, 21f, 7f, 21f, 12f)
        moveTo(12f, 7f); lineTo(12f, 12f); lineTo(16f, 14f)
    }
    val Team = outline("Team") {
        moveTo(13f, 8f); curveTo(13f, 10.2f, 11.2f, 12f, 9f, 12f)
        curveTo(6.8f, 12f, 5f, 10.2f, 5f, 8f)
        curveTo(5f, 5.8f, 6.8f, 4f, 9f, 4f)
        curveTo(11.2f, 4f, 13f, 5.8f, 13f, 8f)
        moveTo(2f, 20f); lineTo(2f, 18f); curveTo(2f, 13f, 16f, 13f, 16f, 18f); lineTo(16f, 20f)
        moveTo(16f, 4f); curveTo(21f, 4f, 21f, 12f, 16f, 12f)
        moveTo(18f, 15f); curveTo(21f, 15f, 22f, 17f, 22f, 20f)
    }
    val Review = outline("Review") {
        moveTo(8f, 4f); lineTo(6f, 4f); quadTo(4f, 4f, 4f, 6f)
        lineTo(4f, 19f); quadTo(4f, 21f, 6f, 21f)
        lineTo(18f, 21f); quadTo(20f, 21f, 20f, 19f)
        lineTo(20f, 6f); quadTo(20f, 4f, 18f, 4f); lineTo(16f, 4f)
        moveTo(8f, 3f); lineTo(16f, 3f); lineTo(16f, 7f); lineTo(8f, 7f); close()
        moveTo(8f, 14f); lineTo(11f, 17f); lineTo(16f, 12f)
    }
    val Credits = outline("Credits") {
        moveTo(4f, 18f); curveTo(4f, 8f, 10f, 4f, 20f, 4f)
        curveTo(20f, 14f, 16f, 20f, 6f, 18f)
        moveTo(3f, 21f); lineTo(14f, 10f)
        moveTo(8f, 16f); lineTo(8f, 11f)
        moveTo(11f, 13f); lineTo(16f, 13f)
    }

    private fun outline(name: String, drawing: PathBuilder.() -> Unit) =
        ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
            path(fill = null, stroke = SolidColor(Color.Black), strokeLineWidth = 1.7f,
                strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round) { drawing() }
        }.build()
}
