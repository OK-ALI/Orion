package expo.modules.orionappicon

import java.util.UUID

internal enum class LauncherIcon(val id: String, val suffix: String) {
  CLASSIC("classic", "LauncherClassic"),
  NEBULA("nebula", "LauncherNebula"),
  MINIMAL("minimal", "LauncherMinimal"),
  LAYER("layer", "LauncherLayer"),
  ORBIT("orbit", "LauncherOrbit"),
  INFINITY("infinity", "LauncherInfinity");

  companion object {
    fun forId(id: String): LauncherIcon? = entries.firstOrNull { it.id == id }
  }
}

internal data class LauncherSnapshot(val active: Set<LauncherIcon>, val mutationAllowed: Boolean) {
  val single: LauncherIcon? get() = active.singleOrNull()
}

internal data class LauncherChange(val icon: LauncherIcon, val enabled: Boolean)
internal data class LauncherPending(
  val id: String,
  val prior: LauncherIcon?,
  val desired: LauncherIcon,
  val repairAttempted: Boolean = false,
)
internal data class LauncherRecord(val confirmed: LauncherIcon? = null, val pending: LauncherPending? = null)
internal data class LauncherResult(val status: String, val active: LauncherIcon?, val canSwitch: Boolean)

internal interface LauncherPlatform {
  val apiLevel: Int
  fun inspect(): LauncherSnapshot
  fun updateAtomically(changes: List<LauncherChange>)
}

internal interface LauncherJournal {
  fun read(): LauncherRecord
  fun write(record: LauncherRecord)
}

/** Sole transaction owner. Platform reads and writes are serialized with journal access. */
internal class LauncherIconEngine(
  private val platform: LauncherPlatform,
  private val journal: LauncherJournal,
) {
  private val supported get() = platform.apiLevel >= 33

  @Synchronized
  fun read(): LauncherResult {
    val snapshot = inspect() ?: return result("unavailable")
    return describe(snapshot)
  }

  @Synchronized
  fun apply(id: String): LauncherResult {
    val desired = LauncherIcon.forId(id) ?: return result("invalidIdentity")
    if (!supported) return read()
    val snapshot = inspect() ?: return result("unavailable")
    val active = snapshot.single
    if (!snapshot.mutationAllowed) return result("policyBlocked", active)
    if (active == null) return result("recoveryRequired")
    if (active == desired) return result("unchanged", active, true)
    val record = readRecord() ?: return result("persistenceFailed", active)
    if (record.pending != null) return result("recoveryRequired", active)
    val pending = LauncherPending(UUID.randomUUID().toString(), active, desired)
    if (!writeRecord(LauncherRecord(active, pending))) return result("persistenceFailed", active)
    return change(desired, "applied")
  }

  @Synchronized
  fun reconcile(): LauncherResult {
    val snapshot = inspect() ?: return result("unavailable")
    if (!supported || !snapshot.mutationAllowed) return describe(snapshot)
    val active = snapshot.single
    val record = readRecord() ?: return result("persistenceFailed", active)
    if (active != null) {
      if (record.confirmed == active && record.pending == null) return result("ready", active, true)
      if (!writeRecord(LauncherRecord(active))) return result("persistenceFailed", active)
      return result(if (record.pending == null) "ready" else "reconciled", active, true)
    }
    if (record.pending?.repairAttempted == true) return result("recoveryBlocked")
    val fallback = record.confirmed ?: LauncherIcon.CLASSIC
    val repair = LauncherPending(UUID.randomUUID().toString(), record.confirmed, fallback, repairAttempted = true)
    if (!writeRecord(LauncherRecord(record.confirmed, repair))) return result("persistenceFailed")
    return change(fallback, "repaired")
  }

  private fun change(desired: LauncherIcon, status: String): LauncherResult {
    try {
      platform.updateAtomically(LauncherIcon.entries.map { LauncherChange(it, it == desired) })
    } catch (_: Exception) {
      // A caller-side error does not establish whether PackageManager committed.
      // Always read the effective result. The pending journal survives an unverified response.
    }
    val after = inspect() ?: return result("verificationFailed")
    if (after.single != desired) return result("verificationFailed", after.single)
    if (!writeRecord(LauncherRecord(desired))) return result("persistenceFailed", desired)
    return result(status, desired, after.mutationAllowed)
  }

  private fun describe(snapshot: LauncherSnapshot): LauncherResult {
    val active = snapshot.single
    if (!supported) return result("unsupported", active)
    if (!snapshot.mutationAllowed) return result("policyBlocked", active)
    return if (active == null) result("recoveryRequired") else result("ready", active, true)
  }

  private fun inspect() = try { platform.inspect() } catch (_: Exception) { null }
  private fun readRecord() = try { journal.read() } catch (_: Exception) { null }
  private fun writeRecord(record: LauncherRecord): Boolean = try {
    journal.write(record)
    true
  } catch (_: Exception) {
    false
  }

  private fun result(status: String, active: LauncherIcon? = null, canSwitch: Boolean = false) =
    LauncherResult(status, active, canSwitch)
}
