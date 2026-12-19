package com.workpasshub.android.ui.profile

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.workpasshub.android.data.*
import com.workpasshub.android.data.profile.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import java.security.MessageDigest
import java.util.UUID

private val phonePattern = Regex("""[0-9+\-\s().]{6,30}""")

internal fun isValidPhoneInput(value: String): Boolean =
    value.isBlank() || (phonePattern.matches(value) && value.count { it in '0'..'9' } >= 6)

internal fun isPhoneField(key: String) = key == "phone" || key == "emergencyContactPhone"

internal fun validContactValue(key: String, value: String) =
    if (isPhoneField(key)) isValidPhoneInput(value) else value.trim().length <= 250

data class ContactIdentity(val server: String, val userId: String, val companyId: String, val personId: String, val membership: Membership, val permissions: List<String>)
data class ContactState(val identity: ContactIdentity, val profile: ContactProfile? = null, val items: List<ContactChange> = emptyList(),
    val cursor: ContactCursor? = null, val pending: PendingContactCommand? = null, val loading: Boolean = false, val error: String? = null,
    val storageBlocked: Boolean = false, val focusedId: String? = null)

class ContactController(private val scope: CoroutineScope, private val client: () -> WorkPassApi,
    private val bootstrap: () -> Bootstrap?, private val storage: PrivatePreferences, private val unauthorized: () -> Unit) {
    private val mutable = MutableStateFlow<ContactState?>(null)
    val state = mutable.asStateFlow()
    private val json = Json { ignoreUnknownKeys = true }
    internal var editDraft by mutableStateOf<ContactEditDraft?>(null)
        private set
    internal var cancelDraft by mutableStateOf<ContactCancelDraft?>(null)
        private set
    internal fun startEdit() {
        val s = mutable.value ?: return
        val profile = s.profile ?: return
        if (identity() != s.identity || s.loading || s.focusedId != null || s.pending != null || s.items.any { it.status == "pending" }) return
        editDraft = ContactEditDraft(profile)
    }
    internal fun closeEdit() { editDraft = null }
    internal fun startCancel(row: ContactChange) {
        val s = mutable.value ?: return
        if (identity() != s.identity || s.loading || s.pending != null || row.status != "pending" || row !in s.items) return
        cancelDraft = ContactCancelDraft(row)
    }
    internal fun closeCancel() { cancelDraft = null }
    private var generation = 0L
    private var job: Job? = null
    private fun identity(): ContactIdentity? {
        val b = bootstrap() ?: return null; val company = b.company ?: return null; val member = b.membership ?: return null
        val person = member.personId ?: return null
        if ("self.read" !in b.permissions) return null
        return ContactIdentity(client().server.toString(), b.user.id, company.id, person, member, b.permissions.sorted())
    }
    private fun key(id: ContactIdentity): String {
        val bytes = MessageDigest.getInstance("SHA-256").digest(listOf(id.server, id.userId, id.companyId, id.personId).joinToString("\u0000").toByteArray())
        return "contact-command:" + bytes.joinToString("") { "%02x".format(it.toInt() and 255) }
    }
    private fun valid(ticket: Long, id: ContactIdentity) = generation == ticket && mutable.value?.identity == id && identity() == id
    fun clear() { generation++; job?.cancel(); job = null; editDraft = null; cancelDraft = null; mutable.value = null }
    fun open(requestId: String? = null) {
        if (requestId != null && (requestId.isBlank() || requestId.length > 100)) return
        val id = identity() ?: return
        clear()
        val pending = try { storage.getStrict(key(id))?.let { json.decodeFromString<PendingContactCommand>(it) } }
            catch (_: Exception) { mutable.value = ContactState(id, error = "storage", storageBlocked = true, focusedId = requestId); return }
        mutable.value = ContactState(id, pending = pending, focusedId = requestId)
        refresh()
    }
    private fun fail(ticket: Long, id: ContactIdentity, e: Exception) {
        if (!valid(ticket, id)) return
        if (e is ApiException && e.status == 401) { clear(); unauthorized(); return }
        val s = mutable.value ?: return
        val denied = e is ApiException && e.status in listOf(403, 404)
        // A retained dialog must not outlive access to its sensitive profile or request.
        if (denied) { editDraft = null; cancelDraft = null }
        mutable.value = s.copy(profile = null, items = emptyList(), cursor = null, loading = false,
            error = if (denied) "unavailable" else "load")
    }
    fun refresh(more: Boolean = false) {
        val s = mutable.value ?: return
        if (s.loading || s.storageBlocked || identity() != s.identity || (more && s.cursor == null)) return
        val ticket = ++generation; val api = client(); val cursor = if (more) s.cursor else null
        mutable.value = s.copy(loading = true, error = null, profile = if (more) s.profile else null, items = if (more) s.items else emptyList(), cursor = null)
        job = scope.launch {
            try {
                val profile = if (more) s.profile ?: throw IllegalStateException() else api.ownContactProfile(s.identity.companyId)
                val page = api.ownContactChanges(s.identity.companyId, cursor?.createdAt, cursor?.id, s.focusedId)
                require(profile.companyId == s.identity.companyId && profile.personId == s.identity.personId && profile.personVersion > 0 && page.items.size <= 25 && page.items.all {
                    it.companyId == s.identity.companyId && it.personId == s.identity.personId && it.applicantId == s.identity.userId && it.version > 0 && it.status in setOf("pending", "approved", "rejected", "cancelled")
                })
                require(page.items.map { it.id }.toSet().size == page.items.size && (!more || page.items.none { row -> s.items.any { it.id == row.id } }))
                require(s.focusedId == null || (page.nextCursor == null && page.items.size <= 1 && page.items.all { it.id == s.focusedId }))
                require(page.nextCursor == null || (page.items.lastOrNull()?.let { it.id == page.nextCursor.id && it.createdAt == page.nextCursor.createdAt } == true))
                if (valid(ticket, s.identity)) mutable.value = mutable.value!!.copy(profile = profile, items = (if (more) s.items else emptyList()) + page.items, cursor = page.nextCursor, loading = false)
            } catch (e: CancellationException) { throw e } catch (e: Exception) { fail(ticket, s.identity, e) }
            finally { if (generation == ticket && mutable.value?.identity == s.identity && identity() != s.identity) clear() }
        }
    }
    fun showAll() {
        val s = mutable.value ?: return
        if (s.loading || s.storageBlocked || identity() != s.identity) return
        mutable.value = s.copy(focusedId = null, profile = null, items = emptyList(), cursor = null, error = null)
        refresh()
    }
    fun submit(changes: Map<String, String>, reason: String, expectedProfile: ContactProfile? = null): Boolean {
        val s = mutable.value ?: return false; val p = s.profile ?: return false
        if ((expectedProfile != null && p != expectedProfile) || s.loading || s.focusedId != null || s.pending != null || s.items.any { it.status == "pending" } || reason.trim().isEmpty() || reason.trim().length > 500 || changes.isEmpty()) return false
        val allowed = p.fields()
        if (changes.any { (k,v) -> k !in allowed || v.trim() == allowed[k] || !validContactValue(k, v) }) return false
        val data = buildJsonObject {
            put("expectedPersonId", p.personId); put("personVersion", p.personVersion); put("reason", reason.trim()); put("idempotencyKey", UUID.randomUUID().toString())
            put("changes", buildJsonObject { changes.forEach { (k,v) -> put(k, v.trim()) } })
        }
        return saveAndSend(PendingContactCommand("submit", data))
    }
    fun cancel(row: ContactChange, reason: String): Boolean {
        val s = mutable.value ?: return false
        if (s.loading || s.pending != null || row.status != "pending" || row !in s.items || reason.trim().isEmpty() || reason.trim().length > 500) return false
        return saveAndSend(PendingContactCommand("review", buildJsonObject { put("id", row.id); put("version", row.version); put("decision", "cancel"); put("reason", reason.trim()); put("idempotencyKey", UUID.randomUUID().toString()) }))
    }
    private fun saveAndSend(command: PendingContactCommand): Boolean {
        val s = mutable.value ?: return false
        if (identity() != s.identity) { clear(); return false }
        try { storage.putDurable(key(s.identity), json.encodeToString(command)) }
        catch (_: Exception) { mutable.value = s.copy(error = "storage"); return false }
        mutable.value = s.copy(pending = command, error = null); retry()
        return true
    }
    fun retry() {
        val s = mutable.value ?: return; val pending = s.pending ?: return
        if (s.loading || identity() != s.identity) return
        val ticket = ++generation; val api = client(); mutable.value = s.copy(loading = true, error = null)
        job = scope.launch {
            try {
                api.contactChangeCommand(s.identity.companyId, pending.action, pending.data)
                if (!valid(ticket, s.identity)) return@launch
                storage.putDurable(key(s.identity), null)
                mutable.value = mutable.value!!.copy(pending = null, loading = false)
                refresh()
            } catch (e: CancellationException) { throw e } catch (e: Exception) {
                if (!valid(ticket, s.identity)) return@launch
                if (e is ApiException && e.status == 401) { clear(); unauthorized(); return@launch }
                // Authorization can change before the receipt is checked: even a 409
                // does not prove that an earlier attempt did not commit.
                mutable.value = mutable.value!!.copy(loading = false, profile = null, items = emptyList(), cursor = null, error = "uncertain")
            } finally { if (generation == ticket && mutable.value?.identity == s.identity && identity() != s.identity) clear() }
        }
    }
    fun discardAfterReview() {
        val s = mutable.value ?: return
        if (s.loading || s.profile == null || s.pending == null || identity() != s.identity) return
        try { storage.putDurable(key(s.identity), null); mutable.value = s.copy(pending = null, error = null) }
        catch (_: Exception) { mutable.value = s.copy(error = "storage") }
    }
}
