package com.workpasshub.android

import com.workpasshub.android.i18n.inlineText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class InlineResourcesContractTest {
    @get:Rule val localizedResources = InlineXmlResourcesRule("en")

    @Test fun literalPercentApostropheAndLabelSpacingSurviveExtraction() {
        assertEquals("Accuracy radius (68% confidence): ", inlineText(R.string.inline_accuracy_radius_68_confidence_adf015e1))
        assertEquals("Read this person's source", inlineText(R.string.inline_read_this_person_s_source_169bf51d))
        assertEquals(" days", inlineText(R.string.inline_days_96db657a))
    }

    @Test fun countInterpolationUsesItsIndexedResourceArgument() {
        val value = inlineText(R.string.inline_this_unit_includes_1_s_people_and_is_all_o_59365895, 24)
        assertTrue(value.startsWith("This unit includes 24 people and is all-or-nothing."))
        assertTrue(value.endsWith("Creating drafts does not submit; submitting does not approve."))
    }
}

class InlineChineseResourcesContractTest {
    @get:Rule val localizedResources = InlineXmlResourcesRule("zh")

    @Test fun explicitChineseResourcePreservesUnitsAndLiteralPercent() {
        assertEquals(" 日", inlineText(R.string.inline_days_96db657a))
        assertEquals("精度半径（68% 置信范围）：", inlineText(R.string.inline_accuracy_radius_68_confidence_adf015e1))
    }

    @Test fun countInterpolationUsesTheChineseTemplate() {
        val value = inlineText(R.string.inline_this_unit_includes_1_s_people_and_is_all_o_59365895, 24)
        assertTrue(value.startsWith("该单元包含 24 人，全成全败。"))
        assertTrue(value.endsWith("生成草稿不代表提交，提交不代表批准。"))
    }
}
