package com.workpasshub.android.ui.profile

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.workpasshub.android.data.profile.FamilyCorrectionDetail
import com.workpasshub.android.data.profile.FamilyItem

/** Unsubmitted personal details remain in memory and are erased on identity change. */
internal class FamilyEditDraft(val row: FamilyItem) {
    var name by mutableStateOf(row.name)
    var relation by mutableStateOf(row.relation)
    var birthDate by mutableStateOf(row.birthDate.orEmpty())
    var reason by mutableStateOf("")
    var confirmDiscard by mutableStateOf(false)
    fun changed() = name != row.name || relation != row.relation || birthDate != row.birthDate.orEmpty() || reason.isNotEmpty()
}
internal class FamilyCancelDraft(val detail: FamilyCorrectionDetail) {
    var reason by mutableStateOf("")
    var confirmDiscard by mutableStateOf(false)
}
