package com.workpasshub.android

import com.workpasshub.android.i18n.InlineStrings
import org.junit.rules.ExternalResource
import java.io.File
import java.util.Locale
import javax.xml.XMLConstants
import javax.xml.parsers.DocumentBuilderFactory

/** Reads the shipped translations, so pure JVM contract tests keep their real label assertions. */
class InlineXmlResourcesRule(private val language: String = "en") : ExternalResource() {
    private var previous: ((Int, Array<out Any?>) -> String)? = null
    private lateinit var previousLocale: Locale

    override fun before() {
        val locale = Locale.forLanguageTag(language)
        val folder = if (language == "en") "values" else "values-$language"
        val resource = listOf(
            File("src/main/res/$folder/inline.xml"),
            File("app/src/main/res/$folder/inline.xml"),
            File("mobile/android/app/src/main/res/$folder/inline.xml"),
        ).firstOrNull(File::isFile) ?: error("Missing explicit $language business resource file")
        val factory = DocumentBuilderFactory.newInstance().apply {
            setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true)
            setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
            setFeature("http://xml.org/sax/features/external-general-entities", false)
            setFeature("http://xml.org/sax/features/external-parameter-entities", false)
            isXIncludeAware = false
            isExpandEntityReferences = false
        }
        val nodes = factory.newDocumentBuilder().parse(resource).getElementsByTagName("string")
        val ids = R.string::class.java.fields.associate { it.name to it.getInt(null) }
        val labels = (0 until nodes.length).associate { index ->
            val node = nodes.item(index)
            val key = node.attributes.getNamedItem("name").nodeValue
            requireNotNull(ids[key]) { "Resource ID missing for $key" } to decodeAndroidString(node.textContent)
        }
        previousLocale = Locale.getDefault()
        Locale.setDefault(locale)
        previous = InlineStrings.replaceResolverForTests { id, arguments ->
            val value = requireNotNull(labels[id]) { "Missing translated business resource ID $id for $language" }
            if (arguments.isEmpty()) value else String.format(locale, value, *arguments)
        }
    }

    override fun after() {
        InlineStrings.replaceResolverForTests(previous)
        Locale.setDefault(previousLocale)
    }

    private fun decodeAndroidString(value: String): String {
        val input = value.removeSurrounding("\"")
        return buildString {
            var index = 0
            while (index < input.length) {
                val char = input[index++]
                if (char != '\\' || index == input.length) append(char)
                else when (val escaped = input[index++]) {
                    'n' -> append('\n')
                    'r' -> append('\r')
                    't' -> append('\t')
                    else -> append(escaped)
                }
            }
        }
    }
}
