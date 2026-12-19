package com.workpasshub.android.data.timebatch

import com.workpasshub.android.data.WorkPassApi
import kotlinx.serialization.json.*

suspend inline fun <reified T> WorkPassApi.batchRead(company: String, view: String, query: Map<String,String?> = emptyMap()): T = batchJson.decodeFromJsonElement(request("api/hr/time-batches", query=mapOf("companyId" to company,"view" to view)+query))
suspend fun WorkPassApi.batchCommand(company: String, action: String, data: JsonObject): JsonObject = request("api/hr/time-batches", buildJsonObject { put("companyId",company);put("action",action);put("data",data) }).jsonObject
