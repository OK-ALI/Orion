package expo.modules.orionappicon

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

private val classic = LauncherIcon.CLASSIC
private val nebula = LauncherIcon.NEBULA
private val orbit = LauncherIcon.ORBIT

private class Journal(var row: LauncherRecord = LauncherRecord()) : LauncherJournal {
  var failWrites = false
  var failConfirmation = false
  var writes = 0
  override fun read() = row
  override fun write(record: LauncherRecord) {
    check(!failWrites && !(failConfirmation && record.pending == null))
    writes++
    row = record
  }
}

private class Platform(override val apiLevel: Int = 33) : LauncherPlatform {
  var current = setOf(classic)
  var allowed = true
  var unreadable = false
  var accept = true
  var throwsAfterCommit = false
  var beforeWrite: () -> Unit = {}
  val batches = mutableListOf<List<LauncherChange>>()
  override fun inspect(): LauncherSnapshot {
    check(!unreadable)
    return LauncherSnapshot(current, allowed)
  }
  override fun updateAtomically(changes: List<LauncherChange>) {
    beforeWrite()
    check(allowed)
    batches += changes
    if (accept) current = changes.filter { it.enabled }.map { it.icon }.toSet()
    check(!throwsAfterCommit)
  }
}

private class Fixture(val platform: Platform = Platform(), val journal: Journal = Journal()) {
  val engine = LauncherIconEngine(platform, journal)
}

fun main() {
  var passed = 0
  fun case(name: String, action: () -> Unit) {
    action()
    println("PASS $name")
    passed++
  }

  case("Classic manifest state resolves without a PackageManager write") {
    val f = Fixture()
    check(f.engine.read() == LauncherResult("ready", classic, true))
    check(f.platform.batches.isEmpty() && f.journal.writes == 0)
  }
  case("API 24 through 32 reject all custom requests") {
    for (api in 24..32) {
      val f = Fixture(Platform(api))
      check(f.engine.apply("nebula") == LauncherResult("unsupported", classic, false))
      check(f.platform.batches.isEmpty() && f.journal.writes == 0)
    }
  }
  case("unknown identities cannot reach the platform or journal") {
    val f = Fixture()
    check(f.engine.apply("com.okali.orion.MainActivity").status == "invalidIdentity")
    check(f.platform.batches.isEmpty() && f.journal.writes == 0)
  }
  case("all six identities construct one complete atomic batch each") {
    val f = Fixture()
    for (icon in LauncherIcon.entries.drop(1) + classic) {
      f.platform.beforeWrite = {
        val pending = checkNotNull(f.journal.row.pending)
        check(pending.desired == icon && pending.prior == f.platform.current.single())
      }
      check(f.engine.apply(icon.id) == LauncherResult("applied", icon, true))
      val changes = f.platform.batches.last()
      check(changes.size == 6 && changes.map { it.icon }.toSet() == LauncherIcon.entries.toSet())
      check(changes.single { it.enabled }.icon == icon && f.journal.row == LauncherRecord(icon))
    }
    check(f.platform.batches.size == 6)
  }
  case("same icon apply is a no-op") {
    val f = Fixture()
    check(f.engine.apply("classic") == LauncherResult("unchanged", classic, true))
    check(f.platform.batches.isEmpty() && f.journal.writes == 0)
  }
  case("journal failure before switching prevents PackageManager mutation") {
    val f = Fixture()
    f.journal.failWrites = true
    check(f.engine.apply("nebula").status == "persistenceFailed")
    check(f.platform.batches.isEmpty() && f.platform.current == setOf(classic))
  }
  case("wrong PackageManager readback never reports success") {
    val f = Fixture()
    f.platform.accept = false
    check(f.engine.apply("nebula") == LauncherResult("verificationFailed", classic, false))
    check(f.journal.row.pending?.desired == nebula)
  }
  case("exception after a committed batch requires authoritative readback") {
    val f = Fixture()
    f.platform.throwsAfterCommit = true
    check(f.engine.apply("nebula") == LauncherResult("applied", nebula, true))
    check(f.platform.batches.size == 1 && f.journal.row.confirmed == nebula)
  }
  case("interrupted apply adopts prior, desired or another valid observed alias") {
    for (observed in listOf(classic, nebula, orbit)) {
      val f = Fixture(journal = Journal(LauncherRecord(classic, LauncherPending("interrupted", classic, nebula))))
      f.platform.current = setOf(observed)
      check(f.engine.reconcile() == LauncherResult("reconciled", observed, true))
      check(f.journal.row == LauncherRecord(observed) && f.platform.batches.isEmpty())
    }
  }
  case("failed confirmation after commit reconciles without another batch") {
    val f = Fixture()
    f.journal.failConfirmation = true
    check(f.engine.apply("nebula") == LauncherResult("persistenceFailed", nebula, false))
    f.journal.failConfirmation = false
    check(f.engine.reconcile() == LauncherResult("reconciled", nebula, true))
    check(f.platform.batches.size == 1)
  }
  case("invalid state repair uses prior confirmed alias or Classic") {
    for (prior in listOf(null, orbit)) {
      val f = Fixture(journal = Journal(LauncherRecord(prior)))
      f.platform.current = if (prior == null) emptySet() else setOf(classic, nebula)
      f.platform.beforeWrite = { check(f.journal.row.pending?.repairAttempted == true) }
      check(f.engine.apply("nebula").status == "recoveryRequired")
      check(f.engine.reconcile() == LauncherResult("repaired", prior ?: classic, true))
      check(f.platform.batches.size == 1)
    }
  }
  case("failed invalid-state repair is bounded across engine restarts") {
    val f = Fixture()
    f.platform.current = emptySet()
    f.platform.accept = false
    check(f.engine.reconcile().status == "verificationFailed")
    val recreated = LauncherIconEngine(f.platform, f.journal)
    check(recreated.reconcile().status == "recoveryBlocked")
    check(f.journal.row.pending?.repairAttempted == true && f.platform.batches.size == 1)
  }
  case("policy restriction or unavailable resolver prevents mutation") {
    val f = Fixture()
    f.platform.allowed = false
    check(f.engine.apply("nebula").status == "policyBlocked")
    check(f.engine.reconcile().status == "policyBlocked")
    f.platform.unreadable = true
    check(f.engine.reconcile().status == "unavailable")
    check(f.platform.batches.isEmpty() && f.journal.writes == 0)
  }
  case("simulated profiles have independent state and journals") {
    val first = Fixture()
    val second = Fixture()
    check(first.engine.apply("nebula").active == nebula)
    check(second.engine.read() == LauncherResult("ready", classic, true))
    check(second.platform.batches.isEmpty() && second.journal.row == LauncherRecord())
  }
  case("concurrent requests serialize throughout PackageManager writes") {
    val f = Fixture()
    val started = CountDownLatch(1)
    val release = CountDownLatch(1)
    val secondAttempt = CountDownLatch(1)
    val writes = AtomicInteger()
    var firstResult: LauncherResult? = null
    var secondResult: LauncherResult? = null
    f.platform.beforeWrite = {
      if (writes.incrementAndGet() == 1) {
        started.countDown()
        check(release.await(5, TimeUnit.SECONDS))
      }
    }
    val first = Thread { firstResult = f.engine.apply("nebula") }
    val second = Thread {
      secondAttempt.countDown()
      secondResult = f.engine.apply("orbit")
    }
    first.start()
    check(started.await(5, TimeUnit.SECONDS))
    second.start()
    check(secondAttempt.await(5, TimeUnit.SECONDS))
    release.countDown()
    first.join(5000)
    second.join(5000)
    check(!first.isAlive && !second.isAlive)
    check(firstResult?.active == nebula && secondResult?.active == orbit &&
      f.platform.batches.size == 2 && f.journal.row.confirmed == orbit)
  }
  println("Stage 3B JVM fixture: $passed checks passed")
}
