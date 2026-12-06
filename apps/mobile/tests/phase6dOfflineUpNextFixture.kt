package com.okali.orion.playback

fun main() {
  fun presented(): OrionOfflineUpNextSession = OrionOfflineUpNextSession().apply {
    update(20_000, settled = true, advancing = true)
    markDrawn()
  }

  val clock = OrionOfflineUpNextSession()
  clock.update(20_001, true, true)
  check(clock.remainingSeconds == null)
  clock.update(20_000, true, true)
  check(clock.remainingSeconds == 20 && clock.claim(finished = true) == null)
  clock.markDrawn()
  clock.update(15_000, true, true)
  clock.update(10_000, true, false)
  check(clock.remainingSeconds == 15)
  clock.update(10_000, true, true)
  check(clock.remainingSeconds == 10)
  clock.update(4_999, true, true)
  check(clock.remainingSeconds == 5)
  val terminal = checkNotNull(clock.claim(finished = true))
  check(clock.remainingSeconds == 0 && clock.claim(finished = true) == null)
  check(clock.finish(terminal, true))
  check(!clock.finish(terminal, true))
  println("PASS media-position clock, pause/buffering freeze, speed-independent samples, terminal claim and duplicate finish")

  val replay = presented()
  val manual = checkNotNull(replay.claim(finished = false))
  check(replay.remainingSeconds == 20 && replay.finish(manual, true))
  val previousEpisode = presented()
  val ep6 = checkNotNull(previousEpisode.claim(finished = false))
  check(previousEpisode.finish(ep6, true))
  println("PASS fresh session accepts replay Episode 7 and a distinct Episode 6 session; Play Now has no clock mutation")

  val cancel = presented()
  val pending = checkNotNull(cancel.claim(finished = false))
  cancel.cancel()
  check(!cancel.finish(pending, true))
  cancel.update(19_000, true, true)
  check(cancel.remainingSeconds == null)
  check(presented().claim(finished = false) != null)
  println("PASS Cancel persists per launch and a replay starts independently")

  val background = presented()
  val oldAttempt = checkNotNull(background.claim(finished = false))
  background.hide()
  background.update(16_000, true, true)
  check(!background.finish(oldAttempt, true) && background.claim(finished = true) == null)
  background.markDrawn()
  val freshAttempt = checkNotNull(background.claim(finished = true))
  check(oldAttempt != freshAttempt && !background.finish(oldAttempt, true))
  check(background.finish(freshAttempt, true))
  println("PASS background invalidates callback and return requires a newly drawn prompt")

  val seek = presented()
  seek.update(5_000, settled = false, advancing = false)
  check(seek.remainingSeconds == null && seek.claim(finished = true) == null)
  seek.update(21_000, true, true)
  check(seek.remainingSeconds == null)
  seek.update(9_501, true, false)
  check(seek.remainingSeconds == 10 && seek.claim(finished = false) == null)
  seek.markDrawn()
  check(seek.claim(finished = false) != null)
  println("PASS backwards/forwards seek, paused settled entry, and no seek-preview handoff")

  val missing = presented()
  val verify = checkNotNull(missing.claim(finished = false))
  check(!missing.finish(verify, false) && missing.claim(finished = false) == null)
  println("PASS disappearing successor cannot authorize a launch")

  for ((orientation, rootWidth, insetWidth) in listOf(
    Triple("portrait", 360, 0), Triple("narrow portrait", 260, 0), Triple("intermediate portrait", 280, 0),
    Triple("landscape left cutout", 758, 42), Triple("landscape right cutout", 758, 42),
    Triple("compact landscape", 284, 32),
  )) {
    for ((fontScale, copyWidth) in listOf(100 to 128, 130 to 167)) {
      val contentWidth = minOf(300, rootWidth - insetWidth - 36) - 28
      val geometry = OrionOfflineUpNextLayout.measure(contentWidth, copyWidth, 12, 64, 88, 48, 8, true)
      check(geometry.actionsBesideEachOther && (contentWidth - 8) / 2 >= 48)
      val cancelWidth = contentWidth - 8 - geometry.playWidth
      check(geometry.playWidth >= 48 && cancelWidth >= 48)
      check(kotlin.math.abs(geometry.playWidth - 2 * cancelWidth) <= 2)
      check(geometry.artworkWidth in 1..minOf(contentWidth, 88))
      check(!geometry.artworkBesideCopy || copyWidth + 12 + geometry.artworkWidth <= contentWidth)
      check(geometry.artworkBesideCopy == (contentWidth >= copyWidth + 12 + 64))
      println("PASS layout model $orientation at $fontScale%: ${contentWidth}dp inner width, ${geometry.artworkWidth}dp artwork, beside=${geometry.artworkBesideCopy}")
    }
  }
  val bottomArtwork = OrionOfflineUpNextLayout.measure(100, 167, 12, 64, 88, 48, 8, true)
  check(!bottomArtwork.actionsBesideEachOther && !bottomArtwork.artworkBesideCopy && bottomArtwork.artworkWidth == 88)
  val noArtwork = OrionOfflineUpNextLayout.measure(272, 167, 12, 64, 88, 48, 8, false)
  check(noArtwork.actionsBesideEachOther && !noArtwork.artworkBesideCopy && noArtwork.artworkWidth == 0)
  check(bottomArtwork.playWidth == 100)
  println("PASS narrow layout stacks actions before touch targets shrink, and missing artwork reserves zero width")

  for ((contentWidth, expectedPlay, expectedCancel) in listOf(
    Triple(151, 151, 151), Triple(152, 96, 48), Triple(153, 96, 49),
  )) {
    val geometry = OrionOfflineUpNextLayout.measure(contentWidth, 167, 12, 64, 88, 48, 8, true)
    check(geometry.actionsBesideEachOther == (contentWidth >= 152))
    val cancelWidth = if (geometry.actionsBesideEachOther) contentWidth - 8 - geometry.playWidth else contentWidth
    check(geometry.playWidth == expectedPlay && cancelWidth == expectedCancel)
    check(geometry.playWidth >= 48 && cancelWidth >= 48)
    val mode = if (geometry.actionsBesideEachOther) "horizontal" else "stacked"
    println("PASS $contentWidth dp action boundary: $mode, Play Now ${geometry.playWidth} dp, Cancel $cancelWidth dp")
  }
}

