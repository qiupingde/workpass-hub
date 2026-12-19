package com.workpasshub.android.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import com.workpasshub.android.R
import com.workpasshub.android.data.attendance.AttendanceEvent

internal fun hasAttendanceFaceEvidence(event: AttendanceEvent): Boolean =
    event.faceVerified || event.source == "face_verified" || event.source == "legacy_face"

@Composable
internal fun AttendanceFaceEvidenceCaution(events: List<AttendanceEvent>) {
    if (events.any(::hasAttendanceFaceEvidence)) {
        Box(Modifier.testTag("attendance-face-evidence-caution")) {
            Notice(stringResource(R.string.attendance_face_evidence_caution))
        }
    }
}
