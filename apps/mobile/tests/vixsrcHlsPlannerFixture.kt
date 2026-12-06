package com.okali.orion.playback

private const val root = "https://fixture.invalid/hls/master.m3u8"

private fun master(vararg lines: String) = (listOf("#EXTM3U") + lines).joinToString("\n")

fun main() {
  val encrypted = master(
    """#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="hi",NAME="default",URI="audio-high.m3u8",DEFAULT=YES""",
    """#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="lo",NAME="low",URI="audio-low.m3u8",DEFAULT=YES""",
    """#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1920x1080,AUDIO="hi" """.trim(),
    "video-high.m3u8",
    """#EXT-X-STREAM-INF:BANDWIDTH=300000,RESOLUTION=1280x720,AUDIO="lo" """.trim(),
    "video-low.m3u8",
  )
  val topology = checkNotNull(OrionDownloadFragmentPlanner.inspectHlsMaster(root, encrypted))
  val high = topology.choices.getValue("1080p")
  val low = topology.choices.getValue("720p")
  check(high.companion == OrionHlsCompanionRequirement.EXTERNAL && low.companion == OrionHlsCompanionRequirement.EXTERNAL)
  check(high.variant.height == 1080 && low.variant.height == 720)
  check(high.audioRendition?.audioGroup == "hi" && low.audioRendition?.audioGroup == "lo")
  check(high.audioRendition?.playlistUrl?.endsWith("audio-high.m3u8") == true)
  check(low.audioRendition?.playlistUrl?.endsWith("audio-low.m3u8") == true)
  check(OrionDownloadFragmentPlanner.selectHlsMaster(root, encrypted, "720p") == low.selection)
  val encryptedLeaf = master("""#EXT-X-KEY:METHOD=AES-128,URI="key.bin" """.trim(), "#EXTINF:8,", "part.ts", "#EXT-X-ENDLIST")
  check(OrionDownloadFragmentPlanner.parseHlsMedia(root, encryptedLeaf, "video", allowAes128 = true).keyUrls.size == 1)
  println("PASS encrypted separate-audio topology and exact requested variant")

  val shared = encrypted.replace("audio-low.m3u8", "audio-high.m3u8")
  val sharedTopology = checkNotNull(OrionDownloadFragmentPlanner.inspectHlsMaster(root, shared))
  check(sharedTopology.audioRenditions.size == 2)
  check(sharedTopology.audioRenditions.map { it.playlistUrl }.distinct().size == 1)
  check(sharedTopology.audioRenditions.map { it.declaration }.distinct().size == 2)
  check(sharedTopology.choices.getValue("1080p").companion == OrionHlsCompanionRequirement.EXTERNAL)
  check(sharedTopology.choices.getValue("720p").companion == OrionHlsCompanionRequirement.INCOMPLETE)
  println("PASS distinct audio-group declarations for a shared URI and gateway ambiguity")

  val duplicateVideo = encrypted.replace("video-low.m3u8", "video-high.m3u8")
  val duplicateTopology = checkNotNull(OrionDownloadFragmentPlanner.inspectHlsMaster(root, duplicateVideo))
  check(duplicateTopology.choices.getValue("720p").companion == OrionHlsCompanionRequirement.INCOMPLETE)
  println("PASS shared video URI cannot substitute a different group or resolution")

  val missing = encrypted.replace("""AUDIO="lo" """.trim(), """AUDIO="unlisted" """.trim())
  val missingTopology = checkNotNull(OrionDownloadFragmentPlanner.inspectHlsMaster(root, missing))
  check(missingTopology.choices.getValue("720p").companion == OrionHlsCompanionRequirement.INCOMPLETE)
  check(missingTopology.choices.getValue("720p").selection.audioPlaylistUrl == null)
  println("PASS missing audio-group declaration is incomplete")

  val inBand = encrypted.replace(""",URI="audio-low.m3u8" """.trim(), "")
  val inBandTopology = checkNotNull(OrionDownloadFragmentPlanner.inspectHlsMaster(root, inBand))
  check(inBandTopology.choices.getValue("720p").companion == OrionHlsCompanionRequirement.NONE)
  check(inBandTopology.inBandAudioGroups.contains("lo"))
  println("PASS in-band audio declaration does not require a separate playlist")

  for (code in listOf("hls-audio-track-missing", "hls-primary-media-audio-only", "hls-audio-rendition-invalid")) {
    check(hlsCandidateEventReasonCode(code, hasMasterTopology = true) == "hls-audio-relationship-unavailable")
    check(hlsCandidateEventReasonCode(code, hasMasterTopology = false) == code)
  }
  check(hlsCandidateEventReasonCode("storage-insufficient", hasMasterTopology = true) == "storage-insufficient")
  check(hlsCandidateEventReasonCode(null, hasMasterTopology = true) == null)
  println("PASS Case B broker classifies master failures separately from legacy Direct suppression")
  verifyVixSrcAdmission()
}

private fun verifyVixSrcAdmission() {
  val broker = OrionDownloadRequestContextBroker
  val contextsField = broker.javaClass.getDeclaredField("contexts").apply { isAccessible = true }
  @Suppress("UNCHECKED_CAST")
  val contexts = contextsField.get(broker) as MutableMap<String, CapturedContext>
  val capture = OrionDownloadCaptureSession("vixsrc", "local-fixture", true, true)
  val foreign = OrionDownloadCaptureSession("vixsrc", "foreign-fixture", true, true)
  val legacy = OrionDownloadCaptureSession("vidlink", "legacy-fixture", true, true)
  val video = mapOf(
    "playlistId" to "video", "variantId" to "variant", "height" to 720,
    "audioGroupId" to "group", "requiresAudioCompanion" to true,
  )
  val rendition = mapOf("playlistId" to "audio", "renditionId" to "rendition", "audioGroupId" to "group")
  fun masterEvidence(availability: String = "reachable", variants: List<Map<String, Any>> = listOf(video)): Map<String, Any> {
    val selected = video + mapOf(
      "audio" to "unknown", "audioCompanion" to availability,
      "audioRenditionId" to "audio", "audioDeclarationId" to "rendition",
    )
    return mapOf(
      "kind" to "master", "variants" to variants, "audioRenditions" to listOf(rendition),
      "qualities" to mapOf("720p" to selected, "best" to selected, "1080p" to selected),
    )
  }
  fun context(
    id: String, evidence: Map<String, Any>? = null, session: OrionDownloadCaptureSession = capture,
    kind: String = "hls", state: String = "ready",
  ): CapturedContext = CapturedContext(
    candidateId = id, requestContextId = "context-$id", sourceId = session.sourceId, sessionId = session.sessionId,
    providerClass = null, rawUrl = root, requestHeaders = emptyMap(), cookieHeader = null,
    observedManifestKind = kind, expiry = "stable", expiresAt = null, capturedAt = System.currentTimeMillis(),
    allowedOrigins = emptySet(), preflightState = state, resolvedKind = kind, protection = "clear",
    requestContextReady = state == "ready", hlsAdmissionEvidence = evidence, downloadAllowed = true, captureSession = session,
  ).also { synchronized(broker) { contexts[id] = it } }

  fun reject(candidate: CapturedContext, quality: String) {
    check(broker.bindRequestContext(candidate.candidateId, "fixture-job-${candidate.candidateId}", quality) == null)
    check(candidate.boundJobId == null)
  }
  fun accept(candidate: CapturedContext, quality: String) {
    val job = "fixture-job-${candidate.candidateId}"
    val bound = checkNotNull(broker.bindRequestContext(candidate.candidateId, job, quality))
    check(bound.requestContextId == candidate.requestContextId)
    check(candidate.boundJobId == job)
  }
  fun media(audio: String) = mapOf("kind" to "media", "playlistId" to "video", "audio" to audio)

  try {
    reject(context("unknown", media("unknown")), "best")
    reject(context("audio-only", media("audio-only")), "720p")
    reject(context("video-only", media("missing")), "720p")
    println("PASS native admission rejects undiscovered UNKNOWN and confirmed single-track standalones")

    val ready = context("ready-master", masterEvidence())
    reject(ready, "1080p")
    reject(ready, "")
    accept(ready, "best")
    accept(ready, "720p")
    reject(context("missing-companion", masterEvidence("unavailable")), "720p")
    reject(context("wrong-group", masterEvidence() + mapOf("audioRenditions" to listOf(rendition + ("audioGroupId" to "other")))), "720p")
    println("PASS native master admission requires a reachable exact declaration and exact quality; Best keeps its variant and ID")

    reject(context("muxed-mismatch", media("multiplexed")), "1080p")
    accept(context("muxed-exact", media("multiplexed")), "720p")
    accept(context("muxed-best", media("multiplexed")), "best")
    context("foreign", masterEvidence(variants = listOf(video + ("height" to 480))), session = foreign, state = "checking")
    accept(context("same-capture", media("multiplexed")), "720p")
    println("PASS multiplexed standalone needs established quality; different capture cannot contribute or conflict")

    val incompatible = context("stale-muxed", media("multiplexed"))
    val checking = context("checking-master", state = "checking")
    val started = java.util.concurrent.CountDownLatch(1)
    val result = java.util.concurrent.FutureTask {
      started.countDown()
      broker.bindRequestContext(incompatible.candidateId, "fixture-stale", "720p")
    }
    val worker = Thread(result, "fixture-admission")
    synchronized(broker) {
      worker.start()
      check(started.await(5, java.util.concurrent.TimeUnit.SECONDS))
      val deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(5)
      while (worker.state != Thread.State.BLOCKED && System.nanoTime() < deadline) Thread.yield()
      check(worker.state == Thread.State.BLOCKED)
      checking.hlsAdmissionEvidence = masterEvidence(variants = listOf(video + ("height" to 480)))
      check(!result.isDone)
    }
    check(result.get(5, java.util.concurrent.TimeUnit.SECONDS) == null)
    check(incompatible.boundJobId == null)
    reject(context("conflicting-best", media("multiplexed")), "best")
    check(ready.boundJobId == "fixture-job-ready-master")
    println("PASS late topology published under the broker lock is applied before binding; existing identity stays bound")

    accept(context("direct", kind = "direct"), "1080p")
    accept(context("dash", kind = "dash"), "720p")
    accept(context("legacy", media("unknown"), session = legacy), "best")
    println("PASS Direct, DASH and non-VixSrc legacy HLS retain native admission")
  } finally {
    synchronized(broker) { contexts.clear() }
  }
}
