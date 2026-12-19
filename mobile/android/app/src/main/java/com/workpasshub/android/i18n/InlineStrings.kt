package com.workpasshub.android.i18n

import android.content.Context
import android.content.res.Configuration
import android.content.res.Resources
import androidx.annotation.StringRes

/** Resource access for business labels also used outside composable functions. */
object InlineStrings {
    @Volatile private var resources: Resources? = null
    @Volatile private var testResolver: ((Int, Array<out Any?>) -> String)? = null

    /** Called with the localized Activity context before its UI is created or recreated. */
    fun initialize(context: Context) {
        // Copy the selected configuration without retaining an Activity or its view tree.
        resources = context.applicationContext
            .createConfigurationContext(Configuration(context.resources.configuration)).resources
    }

    internal fun text(@StringRes resource: Int, vararg arguments: Any?): String {
        testResolver?.let { return it(resource, arguments) }
        val current = checkNotNull(resources) { "Initialize localized resources before reading business labels" }
        return if (arguments.isEmpty()) current.getString(resource) else current.getString(resource, *arguments)
    }

    /** JVM contract tests install a reader of the actual XML resources and restore it afterwards. */
    internal fun replaceResolverForTests(resolver: ((Int, Array<out Any?>) -> String)?): ((Int, Array<out Any?>) -> String)? =
        synchronized(this) { testResolver.also { testResolver = resolver } }
}

internal fun inlineText(@StringRes resource: Int, vararg arguments: Any?): String =
    InlineStrings.text(resource, *arguments)
