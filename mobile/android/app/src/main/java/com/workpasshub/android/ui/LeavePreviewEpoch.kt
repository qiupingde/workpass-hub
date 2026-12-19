package com.workpasshub.android.ui

import java.util.concurrent.atomic.AtomicLong

/** A result from an older preview must never replace a later preview or draft. */
internal class LeavePreviewEpoch {
    private val current = AtomicLong(0)
    fun advance(): Long = current.incrementAndGet()
    fun isCurrent(ticket: Long): Boolean = current.get() == ticket
}
