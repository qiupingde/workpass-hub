package com.workpasshub.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import kotlinx.serialization.json.*
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.LocalDate

internal fun claimMeters(text: String): Long? = runCatching {
    val raw = text.trim().replace(',', '.')
    require(raw.matches(Regex("[0-9]{1,5}(\\.[0-9]{1,3})?")))
    BigDecimal(raw).movePointRight(3).setScale(0, RoundingMode.UNNECESSARY).longValueExact().also { require(it in 1..10_000_000) }
}.getOrNull()

internal class ClaimMileageEditorState(val draft: JsonObject) {
    private val mileage = draft["mileage"] as? JsonObject ?: JsonObject(emptyMap())
    val distance = mutableStateOf(((mileage["meters"]?.jsonPrimitive?.longOrNull ?: 0L).toBigDecimal().movePointLeft(3)).stripTrailingZeros().toPlainString())
    val date = mutableStateOf(mileage["occurredOn"]?.jsonPrimitive?.contentOrNull.orEmpty())
    val route = mutableStateOf(mileage["route"]?.jsonPrimitive?.contentOrNull.orEmpty())
    val purpose = mutableStateOf(draft["purpose"]?.jsonPrimitive?.contentOrNull.orEmpty())
    val invalid = mutableStateOf(false)
}

@Composable internal fun ClaimMileageEditor(draft: JsonObject, disabled: Boolean, cancel: () -> Unit, save: (JsonObject) -> Unit, editorState: ClaimMileageEditorState? = null) {
    if (draft["mileage"] !is JsonObject) return
    val fallback = remember(draft) { ClaimMileageEditorState(draft) }
    val editor = editorState ?: fallback
    var distance by editor.distance
    var date by editor.date
    var route by editor.route
    var purpose by editor.purpose
    var invalid by editor.invalid
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(distance, { distance=it.take(20) }, label={Text(stringResource(R.string.claim_mileage_4))}, enabled=!disabled)
        OutlinedTextField(route, { route=it.take(300) }, label={Text(stringResource(R.string.claim_mileage_5))}, enabled=!disabled)
        OutlinedTextField(date, { date=it.take(10) }, label={Text(stringResource(R.string.claim_copy_9))}, enabled=!disabled)
        OutlinedTextField(purpose, { purpose=it.take(500) }, label={Text(stringResource(R.string.claim_copy_13))}, enabled=!disabled)
        if(invalid) Text(stringResource(R.string.claim_mileage_6), color=MaterialTheme.colorScheme.error)
        Row { Button(enabled=!disabled, onClick={
            val meters=claimMeters(distance)
            if(meters==null || route.isBlank() || purpose.isBlank() || !runCatching { LocalDate.parse(date).toString()==date }.getOrDefault(false)) invalid=true
            else save(JsonObject(editor.draft + ("purpose" to JsonPrimitive(purpose.trim())) + ("mileage" to buildJsonObject { put("meters",meters);put("occurredOn",date);put("route",route.trim()) })))
        }) { Text(stringResource(R.string.claim_edit_1)) }; TextButton(enabled=!disabled,onClick=cancel) {Text(stringResource(R.string.cancel))} }
    }
}
