package com.workpasshub.android

import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.payroll.verifyPayrollSectionStamp
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertThrows
import org.junit.Test

class PayrollSectionStampTest {
    private fun response(text: String) = Json.parseToJsonElement(text).jsonObject

    @Test fun employeeBindingRequiresMatchingPublicationAndCalculation() {
        val valid = response("""{"sectionReadStamp":{"payrollId":"p","calculationId":"calc","publicationId":"pub","publicationContentVersion":2}}""")
        verifyPayrollSectionStamp(valid, "p", "calc", "pub", 2, null)
        assertThrows(ApiException::class.java) { verifyPayrollSectionStamp(valid, "p", "calc", "pub", 3, null) }
        assertThrows(ApiException::class.java) { verifyPayrollSectionStamp(valid, "p", "other", "pub", 2, null) }
        assertThrows(ApiException::class.java) { verifyPayrollSectionStamp(response("{}"), "p", "calc", "pub", 2, null) }
        assertThrows(ApiException::class.java) { verifyPayrollSectionStamp(valid, "p", "calc", null, 2, null) }
    }

    @Test fun managementBindingRequiresMatchingPayrollVersion() {
        val valid = response("""{"sectionReadStamp":{"payrollId":"p","calculationId":"calc","payrollVersion":5}}""")
        verifyPayrollSectionStamp(valid, "p", "calc", null, null, 5)
        assertThrows(ApiException::class.java) { verifyPayrollSectionStamp(valid, "p", "calc", null, null, 6) }
        assertThrows(ApiException::class.java) { verifyPayrollSectionStamp(valid, "other", "calc", null, null, 5) }
    }
}
