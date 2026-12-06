package com.okali.orion.playback

import android.net.Uri
import android.os.StatFs
import android.os.SystemClock
import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.net.HttpURLConnection
import java.net.Inet6Address
import java.net.InetAddress
import java.net.URL
import java.security.MessageDigest
import java.util.LinkedHashMap
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.min

/**
 * In-memory, native-only download request-context broker.
 *
 * Raw URLs, request headers, cookies and authorization material never cross the
 * React bridge and are never persisted. JavaScript can only bind an opaque,
 * preflighted candidate to a job id. Future native transfer code must resolve
 * requests through [resolveForJob], which accepts only the selected root or
 * descendants discovered from an authorized manifest.
 */
internal object OrionDownloadRequestContextBroker {
  private const val EVENT_NAME = "OrionDownloadCandidate"
  private const val DIAGNOSTIC_TAG = "OrionP102Candidate"
  private const val DEFAULT_CONTEXT_TTL_MS = 30L * 60L * 1000L
  private const val CONNECT_TIMEOUT_MS = 6_000
  private const val READ_TIMEOUT_MS = 6_000
  private const val MAX_MANIFEST_BYTES = 256 * 1024
  private const val MAX_HLS_INIT_PROBE_BYTES = 64 * 1024
  private const val MAX_PREFLIGHT_DESCENDANTS = 512
  private const val MAX_HLS_PLAYLIST_DESCENT = 4
  private const val MAX_JOB_AUTHORIZED_URLS = 20_000
  private const val MAX_CONTEXTS = 24
  private const val MAX_OPAQUE_PROBES_PER_SESSION = 36
  private const val MAX_OBSERVED_REQUESTS_PER_SESSION = 256

  private val executor = Executors.newFixedThreadPool(2)
  private val contexts = LinkedHashMap<String, CapturedContext>()
  private val candidateByFingerprint = mutableMapOf<String, String>()
  private val physicalTraceKeys = linkedSetOf<String>()
  private val opaqueProbeCounts = mutableMapOf<String, Int>()
  private val observedRequestMaterial = mutableMapOf<String, LinkedHashMap<String, CapturedRequestMaterial>>()
  private val captureSessions = mutableMapOf<String, OrionDownloadCaptureSession>()

  /** Called only by Orion's native WebView session prop, never by provider messages. */
  @Synchronized
  internal fun setCaptureSession(sourceId: String, sessionId: String, captureEnabled: Boolean, downloadAllowed: Any?) {
    val previous = captureSessions[sessionId]
    val allowed = downloadAllowed == true
    if (previous != null && previous.sourceId == sourceId && previous.active &&
      previous.captureEnabled == captureEnabled && previous.downloadAllowed == allowed) return
    previous?.revoked = true
    if (sourceId.isBlank() || sessionId.isBlank() || !captureEnabled) {
      captureSessions.remove(sessionId)
      return
    }
    captureSessions[sessionId] = OrionDownloadCaptureSession(sourceId, sessionId, captureEnabled, allowed)
  }

  @Synchronized
  internal fun stopCaptureSession(sessionId: String, revoke: Boolean = false) {
    captureSessions.remove(sessionId)?.let { it.active = false; if (revoke) it.revoked = true }
  }

  fun observeRequest(
    reactContext: ReactContext,
    request: WebResourceRequest,
    sourceId: String,
    sessionId: String,
    providerClass: String?,
    downloadCaptureEnabled: Boolean,
    allowedMediaOrigins: List<String>,
    observationChannel: String = "webview",
  ) {
    tracePhysicalOnce(
      key = "$sessionId:$observationChannel:${if (request.isForMainFrame) "main" else "subresource"}",
      message = buildString {
        append("stage=observer")
        append(" channel=").append(observationChannel.take(24))
        append(" source=").append(sourceId.take(40))
        append(" capture=").append(downloadCaptureEnabled)
        append(" frame=").append(if (request.isForMainFrame) "main" else "subresource")
        append(" method=").append(request.method?.uppercase(Locale.US)?.take(12) ?: "unknown")
      },
    )
    if (!downloadCaptureEnabled || request.isForMainFrame) return
    val captureSession = synchronized(this) { captureSessions[sessionId] }
      ?.takeIf { it.canObserve(sourceId, sessionId) } ?: return
    val uri = request.url ?: return
    val scheme = uri.scheme?.lowercase(Locale.US)
    if (scheme != "http" && scheme != "https") {
      tracePhysicalOnce(
        key = "$sessionId:scheme-rejected",
        message = "stage=scheme-rejected source=${sourceId.take(40)}",
      )
      return
    }
    val method = request.method?.uppercase(Locale.US).orEmpty()
    if (method.isNotEmpty() && method != "GET") {
      tracePhysicalOnce(
        key = "$sessionId:method-rejected",
        message = "stage=method-rejected source=${sourceId.take(40)} method=${method.take(12)}",
      )
      return
    }
    var opaqueProbe = false
    val rawUrl = uri.toString()
    rememberObservedRequest(sessionId, rawUrl, request.requestHeaders)

    val manifestKind = classifyObservedRoot(uri, request.requestHeaders) ?: run {
      if (!shouldProbeOpaqueRoot(uri, request.requestHeaders, allowedMediaOrigins, sessionId)) {
        tracePhysicalOnce(
          key = "$sessionId:shape-rejected",
          message = "stage=shape-rejected source=${sourceId.take(40)}",
        )
        return
      }
      opaqueProbe = true
      "extensionless"
    }
    tracePhysicalOnce(
      key = "$sessionId:classified:$manifestKind",
      message = "stage=classified source=${sourceId.take(40)} kind=$manifestKind",
    )

    val fingerprint = sha256("$sessionId\n$sourceId\n$rawUrl")
    val candidateId: String
    val context: CapturedContext
    synchronized(this) {
      if (!captureSession.canObserve(sourceId, sessionId) || captureSessions[sessionId] !== captureSession) return
      cleanupExpiredLocked(System.currentTimeMillis())
      val existingId = candidateByFingerprint[fingerprint]
      if (existingId != null && contexts.containsKey(existingId)) return
      if (opaqueProbe) {
        val used = opaqueProbeCounts[sessionId] ?: 0
        if (used >= MAX_OPAQUE_PROBES_PER_SESSION) return
        opaqueProbeCounts[sessionId] = used + 1
        tracePhysicalOnce(
          key = "$sessionId:opaque-probe",
          message = "stage=opaque-probe budget=$MAX_OPAQUE_PROBES_PER_SESSION",
        )
      }
      candidateId = "mob-${fingerprint.take(24)}"
      val requestContextId = UUID.randomUUID().toString()
      val capturedAt = System.currentTimeMillis()
      val expiry = classifyExpiry(uri, request.requestHeaders, capturedAt)
      context = CapturedContext(
        candidateId = candidateId,
        requestContextId = requestContextId,
        sourceId = sourceId,
        sessionId = sessionId,
        providerClass = providerClass?.take(40),
        rawUrl = rawUrl,
        requestHeaders = request.requestHeaders.toMap(),
        cookieHeader = captureCookie(rawUrl, request.requestHeaders),
        observedManifestKind = manifestKind,
        expiry = expiry.kind,
        expiresAt = expiry.expiresAt,
        capturedAt = capturedAt,
        allowedOrigins = buildAllowedOrigins(rawUrl, allowedMediaOrigins),
        opaqueProbe = opaqueProbe,
        downloadAllowed = captureSession.downloadAllowed,
        captureSession = captureSession,
      )
      contexts[candidateId] = context
      candidateByFingerprint[fingerprint] = candidateId
      trimLocked()
    }

    finishAndEmit(
      reactContext,
      context,
      state = "checking",
      reachability = "unknown",
      resolvedKind = resolvedKindForObserved(context.observedManifestKind),
      protection = "unknown",
      requiredBytes = null,
      reasonCode = null,
      reason = null,
      freeBytes = null,
    )
    executor.execute { preflightAndEmit(reactContext, context) }
  }

  fun bindRequestContext(candidateId: String, jobId: String, newJobQuality: String? = null): BoundContextResult? {
    val cleanJobId = jobId.trim().takeIf { it.matches(Regex("^[A-Za-z0-9._:-]{1,120}$")) } ?: return null
    synchronized(this) {
      cleanupExpiredLocked(System.currentTimeMillis())
      val context = contexts[candidateId] ?: return null
      if (!context.canDownload()) return null
      if (context.preflightState != "ready" || !context.requestContextReady) return null
      if (context.boundJobId != null && context.boundJobId != cleanJobId) return null
      // sourceId is the registered Orion descriptor ID carried by native capture.
      // Preflight publishes topology under this same lock.
      if (newJobQuality != null && context.resolvedKind == "hls" && context.sourceId == "vixsrc" &&
        !admitsVixSrcHls(context, newJobQuality)
      ) return null
      if (context.boundJobId == null && context.resolvedKind == "hls" &&
        cleanJobId.matches(Regex("mobdl-[a-z0-9]+-[a-z0-9]+"))
      ) {
        Log.i(DIAGNOSTIC_TAG, "stage=hls-candidate-bound jobId=$cleanJobId candidateId=${context.candidateId} source=${context.sourceId}")
      }
      context.boundJobId = cleanJobId
      return BoundContextResult(context.requestContextId, context.expiresAt)
    }
  }

  // Called only while holding the broker lock. Both validation and binding see one topology state.
  private fun admitsVixSrcHls(context: CapturedContext, quality: String): Boolean {
    val requestedHeight = when (quality) {
      "best" -> null
      "480p" -> 480
      "720p" -> 720
      "1080p" -> 1080
      else -> return false
    }
    val evidence = context.hlsAdmissionEvidence ?: return false
    val masters = contexts.values.asSequence()
      .filter { it.captureSession === context.captureSession && it.sessionId == context.sessionId && it.sourceId == context.sourceId }
      .mapNotNull { it.hlsAdmissionEvidence }
      .filter { it["kind"] == "master" }
      .toList()

    val playlistIds = when (evidence["kind"]) {
      "master" -> {
        val choices = evidence["qualities"] as? Map<*, *> ?: return false
        val path = choices[quality] as? Map<*, *> ?: return false
        if (path["audio"] in setOf("missing", "audio-only") || path["audioCompanion"] != "reachable") return false
        val playlistId = path["playlistId"] as? String ?: return false
        val variantId = path["variantId"] as? String ?: return false
        val groupId = path["audioGroupId"] as? String ?: return false
        val renditionId = path["audioDeclarationId"] as? String ?: return false
        val audioPlaylistId = path["audioRenditionId"] as? String ?: return false
        if (hlsRows(evidence, "variants").none {
          it["variantId"] == variantId && it["playlistId"] == playlistId && it["audioGroupId"] == groupId &&
            it["requiresAudioCompanion"] == true && it["height"] == path["height"]
        }) return false
        if (hlsRows(evidence, "audioRenditions").none {
          it["renditionId"] == renditionId && it["playlistId"] == audioPlaylistId && it["audioGroupId"] == groupId
        }) return false
        setOf(playlistId)
      }
      "media" -> {
        if (evidence["audio"] != "multiplexed") return false
        val ids = setOfNotNull(evidence["playlistId"] as? String, evidence["capturedPlaylistId"] as? String)
        if (masters.any { master -> hlsRows(master, "audioRenditions").any { it["playlistId"] in ids } }) return false
        ids
      }
      else -> return false
    }
    val heights = masters.flatMap { master ->
      hlsRows(master, "variants").filter { it["playlistId"] in playlistIds }.map { it["height"] as? Number }
    }.distinct()
    val height = heights.singleOrNull()?.toDouble() ?: return false
    return height > 0 && (requestedHeight == null || height == requestedHeight.toDouble())
  }

  private fun hlsRows(evidence: Map<*, *>, key: String): List<Map<*, *>> =
    (evidence[key] as? List<*>)?.filterIsInstance<Map<*, *>>().orEmpty()

  fun bindFreshRequestContext(candidateId: String, sessionId: String, jobId: String): BoundContextResult? {
    synchronized(this) {
      if (contexts[candidateId]?.sessionId != sessionId || sessionId.isBlank()) return null
      return bindRequestContext(candidateId, jobId)
    }
  }

  fun releaseSession(sessionId: String) {
    synchronized(this) {
      stopCaptureSession(sessionId)
      opaqueProbeCounts.remove(sessionId)
      val observed = observedRequestMaterial.remove(sessionId)
      // The player may close immediately after startJob binds a candidate.
      // Freeze only this session's bounded, exact observations for bound jobs.
      // A late WebView callback must not add trust after session release.
      val snapshot = observed?.mapValues { (_, material) ->
        CapturedRequestMaterial(material.headers.toMap(), material.cookieHeader)
      } ?: emptyMap()
      contexts.values.filter { it.sessionId == sessionId && it.boundJobId != null }
        .forEach {
          it.boundObservedRequestMaterial = snapshot
          it.sessionReleased = true
        }
      val remove = contexts.values
        .filter { it.sessionId == sessionId && it.boundJobId == null }
        .map { it.candidateId }
      remove.forEach(::removeLocked)
    }
  }

  fun releaseJob(jobId: String) {
    synchronized(this) {
      val remove = contexts.values.filter { it.boundJobId == jobId }.map { it.candidateId }
      remove.forEach(::removeLocked)
    }
  }

  fun releaseCandidateForJob(candidateId: String, jobId: String) {
    synchronized(this) {
      if (contexts[candidateId]?.boundJobId == jobId) removeLocked(candidateId)
    }
  }

  /** Native-only root handoff for P10.3. Raw request material never crosses React. */
  internal fun resolveRootForJob(
    jobId: String,
    requestContextId: String,
    candidateId: String,
  ): AuthorizedTransferSeed? {
    synchronized(this) {
      cleanupExpiredLocked(System.currentTimeMillis())
      val context = contexts[candidateId] ?: return null
      if (!context.canDownload()) return null
      if (context.boundJobId != jobId || context.requestContextId != requestContextId) return null
      if (context.preflightState != "ready" || !context.requestContextReady) return null
      val normalized = normalizeHttpUrl(context.rawUrl) ?: return null
      if (!isSafePublicHttpUrl(normalized)) return null
      if (!context.authorizedUrls.contains(normalized)) return null
      renewActiveLeaseLocked(context, jobId, candidateId, requestContextId)
      return AuthorizedTransferSeed(
        sourceId = context.sourceId,
        resolvedKind = context.resolvedKind,
        resumable = context.resumable,
        requiredBytes = context.requiredBytes,
        request = authorizedRequestFor(context, normalized),
      )
    }
  }

  /** Native-only authorization gate for P10.3 transfer execution. */
  internal fun resolveForJob(
    jobId: String,
    requestContextId: String,
    candidateId: String,
    rawUrl: String,
  ): AuthorizedRequest? {
    synchronized(this) {
      cleanupExpiredLocked(System.currentTimeMillis())
      val context = contexts[candidateId] ?: return null
      if (!context.canDownload()) return null
      if (context.boundJobId != jobId || context.requestContextId != requestContextId) return null
      val normalized = normalizeHttpUrl(rawUrl) ?: return null
      if (!isSafePublicHttpUrl(normalized)) return null
      if (!context.authorizedUrls.contains(normalized)) return null
      renewActiveLeaseLocked(context, jobId, candidateId, requestContextId)
      return authorizedRequestFor(context, normalized)
    }
  }

  /**
   * Native transfer code may extend the exact allowlist only from an already
   * authorized manifest and only to a destination explicitly discovered by
   * that manifest. Cross-origin descendants must also belong to a provider-
   * approved or session-observed origin; public DNS alone grants no trust.
   * Credentials are scoped to the exact observed child request.
   */
  internal fun authorizeDiscoveredDescendant(
    jobId: String,
    requestContextId: String,
    candidateId: String,
    parentUrl: String,
    childUrl: String,
  ): Boolean {
    synchronized(this) {
      cleanupExpiredLocked(System.currentTimeMillis())
      val context = contexts[candidateId] ?: return false
      if (!context.canDownload()) return false
      if (context.boundJobId != jobId || context.requestContextId != requestContextId) return false
      val parent = normalizeHttpUrl(parentUrl) ?: return false
      if (!context.authorizedUrls.contains(parent)) return false
      val child = resolveHttpUrl(parent, childUrl) ?: return false
      if (!descendantAllowed(context, child)) return false
      if (context.authorizedUrls.size >= MAX_JOB_AUTHORIZED_URLS) return false
      context.authorizedUrls.add(child)
      return true
    }
  }

  /** Redirects have no manifest-reference proof: require an approved origin or exact observation. */
  internal fun authorizeRedirectForJob(
    jobId: String,
    requestContextId: String,
    candidateId: String,
    parentUrl: String,
    redirectUrl: String,
  ): Boolean {
    synchronized(this) {
      cleanupExpiredLocked(System.currentTimeMillis())
      val context = contexts[candidateId] ?: return false
      if (!context.canDownload()) return false
      if (context.boundJobId != jobId || context.requestContextId != requestContextId) return false
      val parent = normalizeHttpUrl(parentUrl) ?: return false
      if (!context.authorizedUrls.contains(parent)) return false
      val destination = resolveHttpUrl(parent, redirectUrl) ?: return false
      if (!redirectAllowed(context, destination)) return false
      if (context.authorizedUrls.size >= MAX_JOB_AUTHORIZED_URLS) return false
      context.authorizedUrls.add(destination)
      return true
    }
  }

  private fun preflightAndEmit(reactContext: ReactContext, context: CapturedContext) {
    val now = System.currentTimeMillis()
    if (context.expiry == "expired" || (context.expiresAt != null && context.expiresAt!! <= now)) {
      finishAndEmit(
        reactContext,
        context,
        state = "expired",
        reachability = "unknown",
        resolvedKind = resolvedKindForObserved(context.observedManifestKind),
        protection = "unknown",
        requiredBytes = null,
        reasonCode = "candidate-expired",
        reason = "The captured media request has expired. Play the title again to refresh it.",
      )
      return
    }

    var pendingHlsTopology: HlsEvidenceFactory? = null
    try {
      val result = performPreflight(context) { topology ->
        pendingHlsTopology = topology
        finishAndEmit(
          reactContext, context, state = "checking", reachability = "reachable", resolvedKind = "hls",
          protection = "unknown", requiredBytes = null, reasonCode = null, reason = null,
          freeBytes = null, hlsEvidence = topology(),
        )
      }
      if (context.opaqueProbe && result.resolvedKind !in setOf("hls", "dash") && pendingHlsTopology == null) {
        synchronized(this) { removeLocked(context.candidateId) }
        tracePhysicalOnce(
          key = "${context.sessionId}:opaque-rejected",
          message = "stage=opaque-rejected source=${context.sourceId.take(40)}",
        )
        return
      }
      val freeBytes = orionLibraryFreeBytes(reactContext)
      var state = result.state
      // Keep relationship diagnostics on the HLS candidate. The raw probe outcome is logged separately.
      var reasonCode = hlsCandidateEventReasonCode(result.reasonCode, hasMasterTopology = pendingHlsTopology != null)
      var reason = result.reason
      if (state == "ready" && result.requiredBytes != null && freeBytes != null && result.requiredBytes > freeBytes) {
        state = "action-required"
        reasonCode = "storage-insufficient"
        reason = "Orion Library does not currently have enough free space for this media."
      }
      finishAndEmit(
        reactContext,
        context,
        state = state,
        reachability = result.reachability,
        resolvedKind = result.resolvedKind,
        protection = result.protection,
        requiredBytes = result.requiredBytes,
        reasonCode = reasonCode,
        reason = reason,
        resumable = result.resumable,
        descendants = result.descendants,
        freeBytes = freeBytes,
        hlsEvidence = result.hlsEvidence ?: pendingHlsTopology?.invoke(),
      )
    } catch (error: Throwable) {
      tracePhysicalOnce(
        key = "${context.sessionId}:preflight-exception:${context.candidateId}",
        message = "stage=preflight-exception source=${context.sourceId.take(40)} error=${error.javaClass.simpleName.take(48)}",
      )
      finishAndEmit(
        reactContext,
        context,
        state = "unreachable",
        reachability = "unreachable",
        resolvedKind = resolvedKindForObserved(context.observedManifestKind),
        protection = "unknown",
        requiredBytes = null,
        reasonCode = "preflight-unreachable",
        reason = "Orion could not verify this media request. Try playback again or choose another source.",
        hlsEvidence = pendingHlsTopology?.invoke(),
      )
    }
  }

  private fun performPreflight(context: CapturedContext, onHlsTopology: (HlsEvidenceFactory) -> Unit): PreflightResult {
    if (!isSafePublicHttpUrl(context.rawUrl)) {
      return PreflightResult.actionRequired("media-origin-not-public", "The media destination is outside Orion's public-network boundary.")
    }
    val connection = openConnection(context, context.rawUrl)
    try {
      val status = connection.responseCode
      if (status in 300..399) {
        val location = connection.getHeaderField("Location")
        val redirect = location?.let { resolveHttpUrl(context.rawUrl, it) }
        if (redirect == null || !redirectAllowed(context, redirect)) {
          return PreflightResult.actionRequired("redirect-not-authorized", "The media request redirects outside its approved source boundary.")
        }
        connection.disconnect()
        return performPreflightAt(context, redirect, onHlsTopology)
      }
      return inspectResponse(context, connection, status, context.rawUrl, onHlsTopology)
    } finally {
      try { connection.disconnect() } catch (_: Throwable) {}
    }
  }

  private fun performPreflightAt(
    context: CapturedContext,
    safeRedirectUrl: String,
    onHlsTopology: (HlsEvidenceFactory) -> Unit,
  ): PreflightResult {
    val connection = openConnection(context, safeRedirectUrl)
    return try {
      inspectResponse(context, connection, connection.responseCode, safeRedirectUrl, onHlsTopology)
    } finally {
      try { connection.disconnect() } catch (_: Throwable) {}
    }
  }

  private fun inspectResponse(
    context: CapturedContext,
    connection: HttpURLConnection,
    status: Int,
    effectiveUrl: String,
    onHlsTopology: (HlsEvidenceFactory) -> Unit,
  ): PreflightResult {
    if (status == HttpURLConnection.HTTP_UNAUTHORIZED || status == HttpURLConnection.HTTP_FORBIDDEN) {
      return if (context.expiry == "time-bounded" || context.expiry == "session") {
        PreflightResult.expired("request-context-rejected", "The provider rejected the captured session. Play the title again to refresh it.")
      } else {
        PreflightResult.actionRequired("request-context-rejected", "The provider requires refreshed playback authorization.")
      }
    }
    if (status !in 200..299) {
      return PreflightResult.unreachable("http-unavailable", "The selected media request is not currently reachable.")
    }

    val contentType = connection.contentType?.substringBefore(';')?.trim()?.lowercase(Locale.US).orEmpty()
    var resolvedKind = resolveKind(context.observedManifestKind, contentType, null)
    var body: String? = null
    var sampledBytes: ByteArray? = null
    if (resolvedKind == "hls" || resolvedKind == "dash" || context.observedManifestKind == "extensionless") {
      sampledBytes = readBoundedBytes(connection, MAX_MANIFEST_BYTES)
      body = sampledBytes.toString(Charsets.UTF_8)
      resolvedKind = resolveKind(context.observedManifestKind, contentType, body)
    }

    tracePhysicalOnce(
      key = "${context.sessionId}:preflight-response:${context.candidateId}",
      message = buildString {
        append("stage=preflight-response")
        append(" source=").append(context.sourceId.take(40))
        append(" candidate=").append(context.candidateId.removePrefix("mob-").take(10))
        append(" status=").append(statusClass(status))
        append(" observed=").append(context.observedManifestKind)
        append(" content=").append(contentClass(contentType))
        append(" sample=").append(sampleClass(sampledBytes))
        append(" bytes=").append(byteBucket(sampledBytes?.size ?: 0))
        append(" resolved=").append(resolvedKind)
      },
    )

    if (resolvedKind == "unknown") {
      return PreflightResult.unsupported("unsupported-media-shape", "This source did not expose a supported direct, HLS, or DASH media shape.")
    }
    if (resolvedKind == "hls" && body?.let(OrionDownloadFragmentPlanner::isHlsPlaylistBody) != true) {
      val directFallback =
        if (context.observedManifestKind == "extensionless" && sampledBytes != null) {
          probeDirectSample(effectiveUrl, contentType, sampledBytes)
        } else {
          null
        }
      if (directFallback != null && directFallback.code == null) {
        resolvedKind = "direct"
        body = null
        tracePhysicalOnce(
          key = "${context.sessionId}:manifest-direct-fallback",
          message = "stage=manifest-direct-fallback source=${context.sourceId.take(40)} resolved=direct",
        )
      } else {
        return PreflightResult.unsupported("invalid-hls-manifest", "The captured HLS response is not a valid playlist.")
      }
    }
    if (resolvedKind == "dash" && body?.contains(Regex("<MPD(?:\\s|>)", RegexOption.IGNORE_CASE)) != true) {
      return PreflightResult.unsupported("invalid-dash-manifest", "The captured DASH response is not a valid manifest.")
    }

    val hlsMaster = if (resolvedKind == "hls") {
      OrionDownloadFragmentPlanner.inspectHlsMaster(effectiveUrl, body.orEmpty())
    } else null
    if (hlsMaster != null && context.canDownload()) {
      onHlsTopology { hlsMasterEvidence(context, effectiveUrl, hlsMaster, emptyMap()) }
    }

    val protection = detectProtection(resolvedKind, body)
    if (protection == "protected") {
      return PreflightResult.protected(resolvedKind, "protected-media", "This source uses protected media that Orion cannot download.")
    }

    val discovery = when (resolvedKind) {
      "hls" -> discoverHlsDescendants(effectiveUrl, body.orEmpty(), context)
      "dash" -> discoverDashDescendants(effectiveUrl, body.orEmpty(), context)
      else -> DescendantDiscovery(emptySet(), 0)
    }
    if (discovery.deniedCount > 0) {
      return PreflightResult(
        state = "action-required",
        reachability = "reachable",
        resolvedKind = resolvedKind,
        protection = if (protection == "unknown") "unknown" else "clear",
        requiredBytes = null,
        resumable = false,
        descendants = emptySet(),
        reasonCode = "descendant-origin-not-approved",
        reason = "The manifest references media outside this source's approved request boundary.",
      )
    }
    val mediaProbe = when {
      resolvedKind == "direct" && sampledBytes != null -> probeDirectSample(effectiveUrl, contentType, sampledBytes)
      resolvedKind == "hls" -> probeFirstHlsMedia(context, effectiveUrl, body.orEmpty(), hlsMaster)
      else -> probeFirstMedia(context, resolvedKind, effectiveUrl, body.orEmpty(), connection)
    }
    tracePhysicalOnce(
      key = "${context.sessionId}:media-probe:${context.candidateId}",
      message = buildString {
        append("stage=media-probe")
        append(" source=").append(context.sourceId.take(40))
        append(" candidate=").append(context.candidateId.removePrefix("mob-").take(10))
        append(" kind=").append(resolvedKind)
        append(" outcome=").append(mediaProbe.code?.take(48) ?: "ok")
        append(" urls=").append(mediaProbe.urls.size)
      },
    )
    if (mediaProbe.code != null) {
      if (mediaProbe.code in setOf(
          "unsupported-direct-container",
          "invalid-media",
          "hls-audio-track-missing",
          "hls-primary-media-audio-only",
          "hls-audio-rendition-invalid",
        )
      ) {
        return PreflightResult.unsupported(mediaProbe.code, mediaProbe.reason ?: "This media response is not supported for safe offline playback.")
          .copy(hlsEvidence = mediaProbe.hlsEvidence)
      }
      return PreflightResult(
        state = if (mediaProbe.code == "request-context-rejected") "expired" else "unreachable",
        reachability = "unreachable",
        resolvedKind = resolvedKind,
        protection = if (protection == "unknown") "unknown" else "clear",
        requiredBytes = null,
        resumable = false,
        descendants = emptySet(),
        reasonCode = mediaProbe.code,
        reason = mediaProbe.reason,
        hlsEvidence = mediaProbe.hlsEvidence,
      )
    }
    val descendants = discovery.allowed + mediaProbe.urls
    val requiredBytes = if (resolvedKind == "direct") contentLength(connection) else null
    val resumable = resolvedKind == "hls" || resolvedKind == "dash" ||
      connection.getHeaderField("Accept-Ranges")?.contains("bytes", ignoreCase = true) == true

    return PreflightResult(
      state = "ready",
      reachability = "reachable",
      resolvedKind = resolvedKind,
      protection = if (protection == "unknown") "unknown" else "clear",
      requiredBytes = requiredBytes,
      resumable = resumable,
      descendants = descendants,
      reasonCode = null,
      reason = null,
      hlsEvidence = mediaProbe.hlsEvidence,
    )
  }

  private enum class HlsAudio(val value: String) {
    SEPARATE_PROBED("separate-probed"),
    MULTIPLEXED("multiplexed"),
    AUDIO_ONLY("audio-only"),
    UNKNOWN("unknown"),
    MISSING("missing"),
  }

  private data class MediaProbe(
    val urls: Set<String> = emptySet(),
    val code: String? = null,
    val reason: String? = null,
    val audio: HlsAudio = HlsAudio.UNKNOWN,
    val audioCompanionReachable: Boolean = false,
    val hlsEvidence: WritableMap? = null,
  )

  private fun probeDirectSample(rawUrl: String, contentType: String, bytes: ByteArray): MediaProbe {
    if (bytes.isEmpty()) return MediaProbe(code = "empty-media", reason = "The source returned no media bytes.")
    val prefix = bytes.copyOfRange(0, min(bytes.size, 256)).toString(Charsets.UTF_8).trimStart()
    if (contentType.contains("text/html") || contentType.contains("application/json") || prefix.startsWith("<html", true) || prefix.startsWith("{") || prefix.startsWith("[")) {
      return MediaProbe(code = "invalid-media", reason = "The source returned a page or data response instead of direct video media.")
    }
    val path = try { URL(rawUrl).path.lowercase(Locale.US) } catch (_: Throwable) { "" }
    val declaredMp4 = contentType in setOf("video/mp4", "video/x-m4v") || path.endsWith(".mp4") || path.endsWith(".m4v")
    val isoBmff = bytes.size >= 12 && bytes[4] == 'f'.code.toByte() && bytes[5] == 't'.code.toByte() && bytes[6] == 'y'.code.toByte() && bytes[7] == 'p'.code.toByte()
    if (!declaredMp4 && !isoBmff) {
      return MediaProbe(code = "unsupported-direct-container", reason = "This source exposed direct media, but not an MP4-compatible stream Orion can finalize safely.")
    }
    return MediaProbe()
  }

  private fun probeFirstMedia(
    context: CapturedContext,
    kind: String,
    rootUrl: String,
    manifest: String,
    directConnection: HttpURLConnection,
  ): MediaProbe {
    if (kind == "direct") {
      val type = directConnection.contentType?.substringBefore(';')?.trim()?.lowercase(Locale.US).orEmpty()
      return probeDirectSample(rootUrl, type, readBoundedBytes(directConnection, 4096))
    }

    val urls = linkedSetOf<String>()
    val plan = OrionDownloadFragmentPlanner.parseDash(rootUrl, manifest, "best")
    val mediaFragments = plan.fragments.filterNot { it.role.endsWith("-init") }
    if (plan.issueCode != null || mediaFragments.isEmpty()) {
      return MediaProbe(code = plan.issueCode ?: "media-child-missing", reason = "This source did not expose downloadable media fragments.")
    }
    val samples = linkedSetOf<OrionFragmentRequest>()
    samples.add(mediaFragments.first())
    if (mediaFragments.size > 1) samples.add(mediaFragments[mediaFragments.size / 2])
    for (sample in samples) {
      if (!descendantAllowed(context, sample.url)) {
        return MediaProbe(code = "descendant-origin-not-approved", reason = "The media request left the approved source boundary.")
      }
      urls.add(sample.url)
      // Playback requests HLS/DASH fragments with a normal GET. A synthetic
      // byte range can be rejected by a healthy media CDN, so bound only the
      // response body while retaining media-shape validation.
      val media = probeChild(context, sample.url, 4096, false, mediaBytes = true)
      if (media.code != null) return MediaProbe(code = media.code, reason = media.reason)
    }
    return MediaProbe(urls)
  }

  private data class HlsInitCompositionProbe(
    val composition: OrionHlsAvComposition.Result? = null,
    val completeTrackInventory: Boolean = false,
    val code: String? = null,
    val reason: String? = null,
  )

  private fun probeHlsInitComposition(
    context: CapturedContext,
    plan: OrionHlsMediaPlan,
    urls: MutableSet<String>,
    budget: HlsQualityProbeBudget?,
  ): HlsInitCompositionProbe {
    val init = plan.fragments.firstOrNull { it.role.endsWith("-init") }
      ?: return HlsInitCompositionProbe()
    if (!descendantAllowed(context, init.url)) {
      return HlsInitCompositionProbe(
        code = "descendant-origin-not-approved",
        reason = "The HLS initialization request left the approved source boundary.",
      )
    }
    urls.add(init.url)
    val probe = probeChild(context, init.url, MAX_HLS_INIT_PROBE_BYTES, false, mediaBytes = true, budget = budget)
      .let(::tolerateStrongAvMimeMismatch)
    if (probe.code != null) {
      return HlsInitCompositionProbe(code = probe.code, reason = probe.reason)
    }
    return HlsInitCompositionProbe(
      composition = OrionHlsAvComposition.inspectIsoBmffInit(probe.bytes),
      completeTrackInventory = hasCompleteMovieBox(probe.bytes),
    )
  }

  // A partial moov box cannot prove an absent track.
  private fun hasCompleteMovieBox(bytes: ByteArray): Boolean {
    var offset = 0
    while (offset <= bytes.size - 8) {
      val size = (0..3).fold(0L) { value, index ->
        (value shl 8) or (bytes[offset + index].toLong() and 0xffL)
      }
      if (size < 8 || size > bytes.size - offset) return false
      if (String(bytes, offset + 4, 4, Charsets.US_ASCII) == "moov") return true
      offset += size.toInt()
    }
    return false
  }

  private fun probeHlsAudioRendition(
    context: CapturedContext,
    audioUrl: String,
    budget: HlsQualityProbeBudget?,
  ): MediaProbe {
    val urls = linkedSetOf<String>()
    if (!descendantAllowed(context, audioUrl)) {
      return MediaProbe(
        code = "descendant-origin-not-approved",
        reason = "The HLS audio playlist left the approved source boundary.",
      )
    }
    urls.add(audioUrl)
    val playlist = probeChild(context, audioUrl, MAX_MANIFEST_BYTES, false, budget = budget)
    if (playlist.code != null) return MediaProbe(code = playlist.code, reason = playlist.reason)
    val body = playlist.bytes.toString(Charsets.UTF_8)
    if (!OrionDownloadFragmentPlanner.isHlsPlaylistBody(body) ||
      OrionDownloadFragmentPlanner.selectHlsMaster(audioUrl, body, "best") != null
    ) {
      return MediaProbe(
        code = "hls-audio-rendition-invalid",
        reason = "The selected HLS audio rendition was not a downloadable media playlist.",
      )
    }

    val plan = OrionDownloadFragmentPlanner.parseHlsMedia(audioUrl, body, "audio", allowAes128 = true)
    if (plan.issueCode != null || plan.mediaFragmentCount <= 0) {
      return MediaProbe(
        code = "hls-audio-rendition-invalid",
        reason = "The selected HLS audio rendition did not expose downloadable audio media.",
      )
    }

    for (keyUrl in plan.keyUrls) {
      if (!descendantAllowed(context, keyUrl)) {
        return MediaProbe(
          code = "descendant-origin-not-approved",
          reason = "The HLS audio key left the approved source boundary.",
        )
      }
      val key = probeChild(context, keyUrl, 17, false, budget = budget)
      if (key.code != null || key.bytes.size != 16) {
        return MediaProbe(
          code = key.code ?: "hls-key-invalid",
          reason = key.reason ?: "The HLS audio rendition did not return a valid media key.",
        )
      }
      urls.add(keyUrl)
    }

    val initProbe = probeHlsInitComposition(context, plan, urls, budget)
    if (initProbe.code != null) {
      return MediaProbe(code = initProbe.code, reason = initProbe.reason)
    }
    val initComposition = initProbe.composition
    if (initComposition != null && !initComposition.audio) {
      return MediaProbe(
        code = "hls-audio-rendition-invalid",
        reason = "The selected HLS audio rendition did not prove an audio track.",
      )
    }

    val fragment = plan.firstMediaFragment()
      ?: return MediaProbe(
        code = "hls-audio-rendition-invalid",
        reason = "The selected HLS audio rendition did not expose media fragments.",
      )
    if (!descendantAllowed(context, fragment.url)) {
      return MediaProbe(
        code = "descendant-origin-not-approved",
        reason = "The HLS audio media request left the approved source boundary.",
      )
    }
    urls.add(fragment.url)
    val media = probeChild(context, fragment.url, 4096, false, mediaBytes = true, budget = budget).let { audioProbe ->
      tolerateStrongAvMimeMismatch(
        tolerateKeyedOpaqueMimeMismatch(audioProbe, plan.keyUrls.isNotEmpty()),
      )
    }
    if (media.code != null) return MediaProbe(code = media.code, reason = media.reason)
    if (isHlsPlaylistProbe(media)) {
      return MediaProbe(
        code = "hls-audio-rendition-invalid",
        reason = "The selected HLS audio rendition changed shape during qualification.",
      )
    }
    val signature = preflightMediaSignatureClass(media.bytes)
    if (!isStrongAvMediaSignature(signature) && signature != "binary-other") {
      return MediaProbe(
        code = "hls-audio-rendition-invalid",
        reason = "The selected HLS audio rendition did not expose audio/video media bytes.",
      )
    }

    val audioObserved = initComposition?.audio == true ||
      (plan.keyUrls.isEmpty() && (signature == "aac-adts" || inspectHlsTransportTracks(media.bytes)?.audio == true))
    return MediaProbe(urls, audio = if (audioObserved) HlsAudio.SEPARATE_PROBED else HlsAudio.UNKNOWN)
  }

  private data class HlsTransportTracks(val video: Boolean, val audio: Boolean)

  // Use only complete single-packet program tables in the existing bounded sample.
  // Unrecognized stream types and incomplete samples do not prove absence.
  private fun inspectHlsTransportTracks(bytes: ByteArray): HlsTransportTracks? {
    fun byte(offset: Int) = bytes[offset].toInt() and 0xff
    fun word(offset: Int) = (byte(offset) shl 8) or byte(offset + 1)
    val (start, stride) = when {
      bytes.size > 376 && byte(0) == 0x47 && byte(188) == 0x47 && byte(376) == 0x47 -> 0 to 188
      bytes.size > 388 && byte(4) == 0x47 && byte(196) == 0x47 && byte(388) == 0x47 -> 4 to 192
      else -> return null
    }
    fun section(pid: Int, tableId: Int, minimumLength: Int): IntRange? {
      for (packet in start..(bytes.size - 188) step stride) {
        if (byte(packet) != 0x47 || (byte(packet + 1) and 0xe0) != 0x40 ||
          (word(packet + 1) and 0x1fff) != pid
        ) continue
        val flags = byte(packet + 3)
        if ((flags and 0xc0) != 0 || (flags and 0x10) == 0) continue
        val limit = packet + 188
        val payload = if ((flags and 0x20) != 0) packet + 5 + byte(packet + 4) else packet + 4
        if (payload >= limit) continue
        val begin = payload + 1 + byte(payload)
        if (begin > limit - 8 || byte(begin) != tableId || (byte(begin + 1) and 0x80) == 0) continue
        val length = word(begin + 1) and 0x0fff
        val end = begin + 3 + length
        if (length < minimumLength || end > limit || (byte(begin + 5) and 1) == 0 ||
          byte(begin + 6) != 0 || byte(begin + 7) != 0
        ) continue
        return begin until (end - 4)
      }
      return null
    }
    val pat = section(0, 0, 9) ?: return null
    val program = ((pat.first + 8)..(pat.last - 3) step 4).singleOrNull { word(it) != 0 } ?: return null
    val pmt = section(word(program + 2) and 0x1fff, 2, 13) ?: return null
    if (word(pmt.first + 3) != word(program)) return null
    val streamTypes = mutableSetOf<Int>()
    var stream = pmt.first + 12 + (word(pmt.first + 10) and 0x0fff)
    while (stream <= pmt.last - 4) {
      streamTypes.add(byte(stream))
      stream += 5 + (word(stream + 3) and 0x0fff)
    }
    if (stream != pmt.last + 1) return null
    return HlsTransportTracks(
      video = streamTypes.any { it in setOf(0x01, 0x02, 0x10, 0x1b, 0x24) },
      audio = streamTypes.any { it in setOf(0x03, 0x04, 0x0f, 0x11, 0x81, 0x87) },
    )
  }

  private fun probeFirstHlsMedia(
    context: CapturedContext,
    rootUrl: String,
    manifest: String,
    master: OrionHlsMasterEvidence?,
  ): MediaProbe {
    val best = master?.choices?.getValue("best")
    val primary = probeHlsPath(context, rootUrl, manifest, best?.selection)
    if (!context.canDownload()) return primary

    if (master == null || best == null) {
      val evidence = Arguments.createMap().apply {
        putString("kind", "media")
        putString("playlistId", hlsReference(context, "playlist", rootUrl))
        if (context.rawUrl != rootUrl) putString("capturedPlaylistId", hlsReference(context, "playlist", context.rawUrl))
        putString("audio", primary.audio.value)
      }
      return primary.copy(hlsEvidence = evidence)
    }

    // Supplemental probes never change readiness or the preflight allowlist.
    val probes = mutableMapOf(best to primary)
    val budget = HlsQualityProbeBudget()
    for (variant in master.choices.values.distinct()) {
      if (variant in probes || variant.companion == OrionHlsCompanionRequirement.INCOMPLETE ||
        primary.code != null || !context.canDownload() || budget.timeoutMs() == 0
      ) continue
      try {
        probes[variant] = probeHlsPath(context, rootUrl, manifest, variant.selection, budget)
      } catch (_: Exception) {
        // A timed-out or interrupted probe leaves the rendition unverified.
      }
    }
    return primary.copy(hlsEvidence = hlsMasterEvidence(context, rootUrl, master, probes))
  }

  private fun hlsMasterEvidence(
    context: CapturedContext,
    rootUrl: String,
    master: OrionHlsMasterEvidence,
    probes: Map<OrionHlsVariantEvidence, MediaProbe>,
  ): WritableMap {
    fun groupId(group: String) = hlsReference(context, "group", "$rootUrl\n$group")
    fun renditionId(rendition: OrionHlsAudioRelationship) =
      hlsReference(context, "rendition", "$rootUrl\n${rendition.declaration}")
    fun variantMap(variant: OrionHlsVariantRelationship): WritableMap = Arguments.createMap().apply {
      putString("variantId", hlsReference(context, "variant", "$rootUrl\n${variant.declaration}"))
      putString("playlistId", hlsReference(context, "playlist", variant.playlistUrl))
      variant.height?.let { putInt("height", it) }
      variant.audioGroup?.let { putString("audioGroupId", groupId(it)) }
      putBoolean("requiresAudioCompanion", variant.audioGroup != null && variant.audioGroup !in master.inBandAudioGroups)
    }

    val qualities = Arguments.createMap()
    for ((quality, choice) in master.choices) {
      val probe = probes[choice]
      val companion = when (choice.companion) {
        OrionHlsCompanionRequirement.NONE -> "none"
        OrionHlsCompanionRequirement.INCOMPLETE -> "unavailable"
        OrionHlsCompanionRequirement.EXTERNAL -> when {
          probe?.audioCompanionReachable == true -> "reachable"
          probe?.code != null -> "unavailable"
          else -> "unverified"
        }
      }
      qualities.putMap(quality, variantMap(choice.variant).apply {
        putString("audio", (probe?.audio ?: HlsAudio.UNKNOWN).value)
        putString("audioCompanion", companion)
        choice.audioRendition?.let {
          putString("audioRenditionId", hlsReference(context, "playlist", it.playlistUrl))
          putString("audioDeclarationId", renditionId(it))
        }
        choice.defaultAudio?.let { putBoolean("defaultAudio", it) }
      })
    }
    val variants = Arguments.createArray()
    (master.choices.values.map { it.variant } + master.variants).distinct().take(24)
      .forEach { variants.pushMap(variantMap(it)) }
    val renditions = Arguments.createArray()
    val usedGroups = master.variants.mapNotNull { it.audioGroup }.toSet()
    (master.choices.values.mapNotNull { it.audioRendition } + master.audioRenditions)
      .distinct().filter { it.audioGroup in usedGroups }.take(48).forEach { rendition ->
        renditions.pushMap(Arguments.createMap().apply {
          putString("renditionId", renditionId(rendition))
          putString("playlistId", hlsReference(context, "playlist", rendition.playlistUrl))
          putString("audioGroupId", groupId(rendition.audioGroup))
        })
      }
    return Arguments.createMap().apply {
      putString("kind", "master")
      putString("playlistId", hlsReference(context, "playlist", rootUrl))
      putArray("variants", variants)
      putArray("audioRenditions", renditions)
      putMap("qualities", qualities)
    }
  }

  private fun hlsReference(context: CapturedContext, kind: String, value: String): String =
    sha256("${context.captureSession?.hlsReferenceSalt ?: context.requestContextId}\n$kind\n$value").take(24)

  private class HlsQualityProbeBudget {
    private val expiresAt = SystemClock.elapsedRealtime() + 1_800L
    private var remainingRequests = 10

    fun timeoutMs(): Int = (expiresAt - SystemClock.elapsedRealtime()).coerceIn(0L, 500L).toInt()

    fun takeRequest(): Boolean {
      if (remainingRequests == 0 || timeoutMs() == 0) return false
      remainingRequests -= 1
      return true
    }
  }

  private fun probeHlsPath(
    context: CapturedContext,
    rootUrl: String,
    manifest: String,
    rootSelection: OrionHlsMasterSelection?,
    budget: HlsQualityProbeBudget? = null,
  ): MediaProbe {
    val urls = linkedSetOf<String>()
    var playlistUrl = rootUrl
    var playlistBody = manifest
    var separateAudioAvailable = false
    var separateAudioObserved = false

    repeat(MAX_HLS_PLAYLIST_DESCENT) { depth ->
      val shape = inspectHlsShape(playlistBody)
      tracePhysicalOnce(
        key = "${context.sessionId}:hls-shape:${context.candidateId}:$depth",
        message = buildString {
          append("stage=hls-preflight-shape")
          append(" depth=").append(depth)
          append(" kind=").append(shape.kind)
          append(" variants=").append(shape.variantCount)
          append(" uris=").append(shape.uriCount)
          append(" extinf=").append(shape.extinfCount)
          append(" durationMs=").append(shape.totalDurationMs)
          append(" targetSec=").append(shape.targetDurationSeconds)
          append(" end=").append(shape.endList)
          append(" mediaSeq=").append(shape.mediaSequence)
          append(" maps=").append(shape.mapCount)
          append(" keys=").append(shape.keyCount)
          append(" ranges=").append(shape.byteRangeCount)
        },
      )

      val master = if (depth == 0) rootSelection else OrionDownloadFragmentPlanner.selectHlsMaster(playlistUrl, playlistBody, "best")
      if (master != null) {
        master.audioPlaylistUrl?.let { audioUrl ->
          val audioProbe = probeHlsAudioRendition(context, audioUrl, budget)
          if (audioProbe.code != null) {
            return MediaProbe(code = audioProbe.code, reason = audioProbe.reason)
          }
          urls.addAll(audioProbe.urls)
          separateAudioAvailable = true
          separateAudioObserved = audioProbe.audio == HlsAudio.SEPARATE_PROBED
        }

        val mediaUrl = master.videoPlaylistUrl
        if (!descendantAllowed(context, mediaUrl)) {
          return MediaProbe(code = "descendant-origin-not-approved", reason = "The media request left the approved source boundary.")
        }
        urls.add(mediaUrl)
        val playlist = probeChild(context, mediaUrl, MAX_MANIFEST_BYTES, false, budget = budget)
        if (playlist.code != null) return MediaProbe(code = playlist.code, reason = playlist.reason)
        val body = playlist.bytes.toString(Charsets.UTF_8)
        if (!OrionDownloadFragmentPlanner.isHlsPlaylistBody(body)) {
          return MediaProbe(code = "hls-child-not-playlist", reason = "The selected HLS variant did not return a media playlist.")
        }
        playlistUrl = mediaUrl
        playlistBody = body
        return@repeat
      }

      val plan = OrionDownloadFragmentPlanner.parseHlsMedia(playlistUrl, playlistBody, "video", allowAes128 = true)
      if (plan.issueCode != null || plan.mediaFragmentCount <= 0) {
        return MediaProbe(code = plan.issueCode ?: "media-child-missing", reason = "This source did not expose downloadable media fragments.")
      }
      for (keyUrl in plan.keyUrls) {
        if (!descendantAllowed(context, keyUrl)) {
          return MediaProbe(code = "descendant-origin-not-approved", reason = "The media key left the approved source boundary.")
        }
        val key = probeChild(context, keyUrl, 17, false, budget = budget)
        if (key.code != null) return MediaProbe(code = key.code, reason = key.reason)
        if (key.bytes.size != 16) {
          return MediaProbe(code = "hls-key-invalid", reason = "The source did not return a valid media key.")
        }
        urls.add(keyUrl)
      }

      val initProbe = probeHlsInitComposition(context, plan, urls, budget)
      if (initProbe.code != null) return MediaProbe(code = initProbe.code, reason = initProbe.reason)
      val onGatewayPath = depth == (if (rootSelection == null) 0 else 1)
      initProbe.composition?.let { composition ->
        val outcome = when {
          !composition.video && composition.audio -> "audio-only"
          composition.video && !composition.audio && !separateAudioAvailable -> "video-only"
          else -> "ok"
        }
        tracePhysicalOnce(
          key = "${context.sessionId}:hls-av-composition:${context.candidateId}:$depth",
          message = buildString {
            append("stage=hls-av-composition")
            append(" depth=").append(depth)
            append(" video=").append(composition.video)
            append(" audio=").append(composition.audio)
            append(" separateAudio=").append(separateAudioAvailable)
            append(" handlers=").append(composition.handlerCount)
            append(" outcome=").append(outcome)
          },
        )
        if (!composition.video && composition.audio) {
          return MediaProbe(
            code = "hls-primary-media-audio-only",
            reason = "This HLS candidate exposed an audio-only rendition instead of the primary video.",
            audio = if (onGatewayPath && initProbe.completeTrackInventory) HlsAudio.AUDIO_ONLY else HlsAudio.UNKNOWN,
          )
        }
        if (composition.video && !composition.audio && !separateAudioAvailable) {
          return MediaProbe(
            code = "hls-audio-track-missing",
            reason = "This HLS rendition is video-only and does not expose a matching audio track.",
            audio = if (onGatewayPath && initProbe.completeTrackInventory) HlsAudio.MISSING else HlsAudio.UNKNOWN,
          )
        }
      }

      val fragment = plan.firstMediaFragment()?.url
        ?: return MediaProbe(code = "media-child-missing", reason = "This source did not expose downloadable media fragments.")
      if (!descendantAllowed(context, fragment)) {
        return MediaProbe(code = "descendant-origin-not-approved", reason = "The media request left the approved source boundary.")
      }
      urls.add(fragment)
      val media = probeChild(context, fragment, 4096, false, mediaBytes = true, budget = budget).let { probe ->
        val keyedTolerated = tolerateKeyedOpaqueMimeMismatch(probe, plan.keyUrls.isNotEmpty())
        tolerateStrongAvMimeMismatch(keyedTolerated)
      }
      val mediaSignature = preflightMediaSignatureClass(media.bytes)
      val mediaIsPlaylist = media.bytes.isNotEmpty() && isHlsPlaylistProbe(media)
      val mediaOutcome = when {
        media.code != null -> media.code
        mediaIsPlaylist -> "playlist"
        !isPrimaryHlsMediaSignature(mediaSignature) -> "non-av-media"
        else -> "ok"
      }
      tracePhysicalOnce(
        key = "${context.sessionId}:hls-media-child:${context.candidateId}:$depth",
        message = buildString {
          append("stage=hls-media-child")
          append(" depth=").append(depth)
          append(" fragments=").append(plan.mediaFragmentCount)
          append(" status=").append(if (media.status > 0) statusClass(media.status) else "none")
          append(" length=").append(media.contentLength)
          append(" type=").append(contentClass(media.contentType))
          append(" signature=").append(mediaSignature)
          append(" playlist=").append(mediaIsPlaylist)
          append(" keyed=").append(plan.keyUrls.isNotEmpty())
          append(" context=").append(requestContextClass(context, fragment))
          append(" outcome=").append(mediaOutcome)
        },
      )
      if (media.code != null) return MediaProbe(code = media.code, reason = media.reason)
      if (!mediaIsPlaylist && !isPrimaryHlsMediaSignature(mediaSignature)) {
        return MediaProbe(
          code = "hls-primary-media-not-av",
          reason = "The HLS rendition exposed subtitle or non-audio/video media instead of primary movie media.",
        )
      }

      if (!mediaIsPlaylist) {
        val mediaFragments = plan.fragments.filterNot { it.role.endsWith("-init") }
        if (mediaFragments.size > 1) {
          val representative = mediaFragments[mediaFragments.size / 2]
          if (!descendantAllowed(context, representative.url)) {
            return MediaProbe(code = "descendant-origin-not-approved", reason = "The representative media request left the approved source boundary.")
          }
          urls.add(representative.url)
          val representativeProbe = probeChild(context, representative.url, 4096, false, mediaBytes = true, budget = budget).let { probe ->
            val keyedTolerated = tolerateKeyedOpaqueMimeMismatch(probe, plan.keyUrls.isNotEmpty())
            tolerateStrongAvMimeMismatch(keyedTolerated)
          }
          val representativeSignature = preflightMediaSignatureClass(representativeProbe.bytes)
          val representativeIsPlaylist = representativeProbe.bytes.isNotEmpty() && isHlsPlaylistProbe(representativeProbe)
          val representativeOutcome = when {
            representativeProbe.code != null -> representativeProbe.code
            representativeIsPlaylist -> "playlist"
            !isPrimaryHlsMediaSignature(representativeSignature) -> "non-av-media"
            else -> "ok"
          }
          tracePhysicalOnce(
            key = "${context.sessionId}:hls-media-representative:${context.candidateId}:$depth",
            message = buildString {
              append("stage=hls-media-representative")
              append(" depth=").append(depth)
              append(" status=").append(if (representativeProbe.status > 0) statusClass(representativeProbe.status) else "none")
              append(" length=").append(representativeProbe.contentLength)
              append(" type=").append(contentClass(representativeProbe.contentType))
              append(" signature=").append(representativeSignature)
              append(" playlist=").append(representativeIsPlaylist)
              append(" keyed=").append(plan.keyUrls.isNotEmpty())
              append(" context=").append(requestContextClass(context, representative.url))
              append(" outcome=").append(representativeOutcome)
            },
          )
          if (representativeProbe.code != null) {
            return MediaProbe(code = representativeProbe.code, reason = representativeProbe.reason)
          }
          if (representativeIsPlaylist) {
            return MediaProbe(code = "hls-media-shape-unstable", reason = "The HLS stream changed back into a playlist while Orion verified its media segments.")
          }
          if (!isPrimaryHlsMediaSignature(representativeSignature)) {
            return MediaProbe(
              code = "hls-primary-media-not-av",
              reason = "The HLS rendition exposed subtitle or non-audio/video media instead of primary movie media.",
            )
          }
        }
        val transport = if (onGatewayPath && plan.keyUrls.isEmpty()) inspectHlsTransportTracks(media.bytes) else null
        val videoObserved = initProbe.composition?.video == true || transport?.video == true
        val muxed = initProbe.composition?.let { it.video && it.audio } == true
          || transport?.let { it.video && it.audio } == true
        val audio = when {
          !onGatewayPath -> HlsAudio.UNKNOWN
          separateAudioObserved && videoObserved -> HlsAudio.SEPARATE_PROBED
          muxed -> HlsAudio.MULTIPLEXED
          else -> HlsAudio.UNKNOWN
        }
        return MediaProbe(urls, audio = audio, audioCompanionReachable = onGatewayPath && separateAudioAvailable)
      }

      if (depth == MAX_HLS_PLAYLIST_DESCENT - 1) {
        return MediaProbe(code = "hls-nested-playlist-limit", reason = "The HLS stream nested too many playlist layers.")
      }
      val nested = probeChild(context, fragment, MAX_MANIFEST_BYTES, false, budget = budget)
      if (nested.code != null) return MediaProbe(code = nested.code, reason = nested.reason)
      val nestedBody = nested.bytes.toString(Charsets.UTF_8)
      if (!OrionDownloadFragmentPlanner.isHlsPlaylistBody(nestedBody)) {
        return MediaProbe(code = "hls-child-not-playlist", reason = "The HLS child changed shape while Orion verified it.")
      }
      playlistUrl = fragment
      playlistBody = nestedBody
    }

    return MediaProbe(code = "hls-nested-playlist-limit", reason = "The HLS stream nested too many playlist layers.")
  }

  private data class ChildProbe(
    val bytes: ByteArray = byteArrayOf(),
    val contentType: String = "",
    val contentLength: Long = -1L,
    val status: Int = 0,
    val code: String? = null,
    val reason: String? = null,
  )

  private fun probeChild(
    context: CapturedContext,
    rawUrl: String,
    maxBytes: Int,
    ranged: Boolean,
    mediaBytes: Boolean = false,
    budget: HlsQualityProbeBudget? = null,
  ): ChildProbe {
    var url = rawUrl
    repeat(4) {
      if (!descendantAllowed(context, url)) {
        return ChildProbe(code = "descendant-origin-not-approved", reason = "The media request left the approved source boundary.")
      }
      if (budget?.takeRequest() == false) return ChildProbe(code = "hls-quality-probe-budget")
      val request = authorizedRequestFor(context, url)
      val connection = OrionDownloadAuthorizedHttp.openRequest(request, if (ranged) 0 else null, if (ranged) 4095 else null)
      connection.connectTimeout = budget?.timeoutMs()?.coerceAtLeast(1) ?: CONNECT_TIMEOUT_MS
      connection.readTimeout = budget?.timeoutMs()?.coerceAtLeast(1) ?: READ_TIMEOUT_MS
      try {
        val status = connection.responseCode
        if (status in 300..399) {
          url = connection.getHeaderField("Location")?.let { resolveHttpUrl(url, it) }
            ?: return ChildProbe(code = "media-redirect-invalid", reason = "The media request redirected to an invalid location.")
          if (!redirectAllowed(context, url)) {
            return ChildProbe(code = "descendant-origin-not-approved", reason = "The media redirect left the approved source boundary.")
          }
          return@repeat
        }
        if (status == 401 || status == 403) {
          return ChildProbe(
            status = status,
            code = "request-context-rejected",
            reason = "The source rejected the media request. Play it again or choose another source.",
          )
        }
        if (status !in 200..299) {
          return ChildProbe(
            status = status,
            code = "media-child-unavailable",
            reason = "The source did not return its first media request.",
          )
        }
        val bytes = connection.inputStream.use { input ->
          val output = java.io.ByteArrayOutputStream()
          val buffer = ByteArray(4096)
          while (output.size() < maxBytes) {
            if (budget?.timeoutMs() == 0) return ChildProbe(code = "hls-quality-probe-budget")
            val read = input.read(buffer, 0, min(buffer.size, maxBytes - output.size()))
            if (read <= 0) break
            output.write(buffer, 0, read)
          }
          output.toByteArray()
        }
        if (bytes.isEmpty()) {
          return ChildProbe(
            status = status,
            contentType = connection.contentType.orEmpty().lowercase(Locale.US),
            contentLength = connection.contentLengthLong,
            code = "empty-media",
            reason = "The source returned no media bytes.",
          )
        }
        val type = connection.contentType.orEmpty().lowercase(Locale.US)
        if (mediaBytes && (type.contains("text/html") || type.contains("application/json") || bytes.toString(Charsets.UTF_8).trimStart().startsWith("<html", true))) {
          return ChildProbe(
            bytes = bytes,
            contentType = type,
            contentLength = connection.contentLengthLong,
            status = status,
            code = "invalid-media",
            reason = "The source returned a page instead of media bytes.",
          )
        }
        return ChildProbe(
          bytes = bytes,
          contentType = type,
          contentLength = connection.contentLengthLong,
          status = status,
        )
      } finally {
        connection.disconnect()
      }
    }
    return ChildProbe(code = "media-redirect-limit", reason = "The media request redirected too many times.")
  }

  private fun tolerateKeyedOpaqueMimeMismatch(probe: ChildProbe, keyed: Boolean): ChildProbe {
    if (!keyed || probe.code != "invalid-media" || probe.bytes.isEmpty()) return probe

    val signature = preflightMediaSignatureClass(probe.bytes)
    val declaredDocument =
      probe.contentType.contains("text/html", ignoreCase = true) ||
        probe.contentType.contains("application/json", ignoreCase = true)

    // AES-128 segment ciphertext is intentionally opaque before decryption.
    // Some providers mislabel that binary ciphertext as HTML. Preserve the
    // existing page/data rejection for actual text, but do not let a MIME-only
    // mismatch discard a keyed binary segment that playback already exposed.
    return if (declaredDocument && signature == "binary-other") {
      probe.copy(code = null, reason = null)
    } else {
      probe
    }
  }

  /**
   * Some playback providers return real HLS audio/video segments with a bogus
   * document MIME such as text/html. Keep the document/data rejection intact
   * unless the sampled bytes have a strong, unambiguous A/V container signature.
   */
  private fun tolerateStrongAvMimeMismatch(probe: ChildProbe): ChildProbe {
    if (probe.code != "invalid-media" || probe.bytes.isEmpty()) return probe

    val declaredDocument =
      probe.contentType.contains("text/html", ignoreCase = true) ||
        probe.contentType.contains("application/json", ignoreCase = true)
    if (!declaredDocument) return probe

    val signature = preflightMediaSignatureClass(probe.bytes)
    return if (isStrongAvMediaSignature(signature)) {
      probe.copy(code = null, reason = null)
    } else {
      probe
    }
  }

  private fun isStrongAvMediaSignature(signature: String): Boolean = signature in setOf(
    "mpeg-ts",
    "mpeg-ts-offset",
    "iso-bmff",
    "iso-bmff-offset",
    "mpeg-ps",
    "aac-adts",
    "mp3",
    "matroska",
  )

  private fun isHlsPlaylistProbe(probe: ChildProbe): Boolean =
    probe.contentType.contains("mpegurl", ignoreCase = true)
      || OrionDownloadFragmentPlanner.isHlsPlaylistBody(probe.bytes.toString(Charsets.UTF_8))

  /**
   * Primary movie/episode HLS qualification must not succeed on subtitle,
   * document, image or archive payloads. Unknown binary remains eligible
   * because AES-128 media is intentionally opaque before decryption.
   */
  private fun isPrimaryHlsMediaSignature(signature: String): Boolean = when (signature) {
    "webvtt",
    "text-other",
    "html",
    "json",
    "image-png",
    "image-jpeg",
    "image-gif",
    "image-webp",
    "gzip",
    "zip" -> false
    else -> true
  }

  private fun requestContextClass(context: CapturedContext, normalized: String): String {
    val activeObserved = activeObservedFor(context)
    if (OrionBoundObservationPolicy.selectExact(activeObserved, context.boundObservedRequestMaterial, normalized) != null) {
      return "exact-observed"
    }
    if (originOf(normalized) == originOf(context.rawUrl)) return "same-root-origin"
    if (OrionBoundObservationPolicy.selectOrigin(activeObserved, context.boundObservedRequestMaterial, normalized) != null) {
      return "observed-origin"
    }
    return "cross-origin-fallback"
  }

  private fun openConnection(context: CapturedContext, rawUrl: String): HttpURLConnection {
    val request = authorizedRequestFor(context, rawUrl)
    // Preflight uses a normal bounded GET so Content-Length remains the full
    // direct object size instead of becoming a synthetic 1-byte range length.
    val connection = OrionDownloadAuthorizedHttp.openRequest(request, null, null)
    connection.connectTimeout = CONNECT_TIMEOUT_MS
    connection.readTimeout = READ_TIMEOUT_MS
    return connection
  }

  private fun finishAndEmit(
    reactContext: ReactContext,
    context: CapturedContext,
    state: String,
    reachability: String,
    resolvedKind: String,
    protection: String,
    requiredBytes: Long?,
    reasonCode: String?,
    reason: String?,
    resumable: Boolean = false,
    descendants: Set<String> = emptySet(),
    freeBytes: Long? = orionLibraryFreeBytes(reactContext),
    hlsEvidence: WritableMap? = null,
  ) {
    val checkedAt = System.currentTimeMillis()
    synchronized(this) {
      val current = contexts[context.candidateId] ?: return
      if (current.requestContextId != context.requestContextId) return
      current.preflightState = state
      current.resolvedKind = resolvedKind
      current.protection = protection
      current.requestContextReady = state == "ready"
      current.resumable = resumable
      current.requiredBytes = requiredBytes
      if (context.sourceId == "vixsrc") current.hlsAdmissionEvidence = hlsEvidence?.toHashMap()
      current.authorizedUrls.clear()
      if (state == "ready") {
        normalizeHttpUrl(context.rawUrl)?.let(current.authorizedUrls::add)
        descendants.take(MAX_PREFLIGHT_DESCENDANTS).forEach(current.authorizedUrls::add)
      }
    }

    val ready = state == "ready" && context.canDownload()
    val deviceStorageReady = ready && resolvedKind in setOf("hls", "dash")
    val deviceReason = when {
      !context.canDownload() -> "This provider is not enabled for Mobile downloads."
      state != "ready" -> reason ?: "This candidate is not ready to download."
      resolvedKind !in setOf("hls", "dash") -> "Device Storage requires a ready HLS or DASH stream that Orion can finalize safely."
      else -> null
    }
    val preflight = Arguments.createMap().apply {
      putInt("schemaVersion", 1)
      putString("candidateId", context.candidateId)
      putString("state", state)
      putString("reachability", reachability)
      putString("resolvedManifestKind", resolvedKind)
      putString("expiry", context.expiry)
      putString("protection", protection)
      putBoolean("requestContextReady", ready)
      putInt("descendantCount", descendants.size)
      if (requiredBytes == null) putNull("requiredBytes") else putDouble("requiredBytes", requiredBytes.toDouble())
      putString("storageRequirement", if (requiredBytes == null) "unknown" else "known")
      if (freeBytes == null) putNull("orionLibraryFreeBytes") else putDouble("orionLibraryFreeBytes", freeBytes.toDouble())
      if (reasonCode == null) putNull("reasonCode") else putString("reasonCode", reasonCode)
      if (reason == null) putNull("reason") else putString("reason", reason.take(180))
      putDouble("checkedAt", checkedAt.toDouble())
      hlsEvidence?.let { putMap("hlsEvidence", it) }
    }
    val payload = Arguments.createMap().apply {
      putInt("schemaVersion", 1)
      putString("candidateId", context.candidateId)
      putString("playbackSessionId", context.sessionId)
      putString("requestContextId", context.requestContextId)
      putString("sourceId", context.sourceId)
      if (context.providerClass == null) putNull("providerClass") else putString("providerClass", context.providerClass)
      putString("manifestKind", context.observedManifestKind)
      putString("expiry", context.expiry)
      putString("protection", protection)
      putArray("availableQualities", Arguments.createArray().apply { pushString("best") })
      putMap("capabilities", Arguments.createMap().apply {
        putBoolean("orionLibrary", ready)
        putBoolean("deviceStorage", deviceStorageReady)
        putBoolean("resumable", ready && resumable)
        putBoolean("subtitles", false)
        putBoolean("audioSelection", false)
        if (deviceReason == null) putNull("deviceStorageBlockedReason") else putString("deviceStorageBlockedReason", deviceReason.take(180))
      })
      putMap("preflight", preflight)
      putDouble("capturedAt", context.capturedAt.toDouble())
    }
    Log.i(
      DIAGNOSTIC_TAG,
      buildString {
        append("source=").append(context.sourceId.take(40))
        append(" provider=").append(context.providerClass?.take(40) ?: "unknown")
        append(" observed=").append(context.observedManifestKind)
        append(" resolved=").append(resolvedKind)
        append(" state=").append(state)
        append(" reachability=").append(reachability)
        append(" protection=").append(protection)
        append(" expiry=").append(context.expiry)
        append(" descendants=").append(min(descendants.size, MAX_PREFLIGHT_DESCENDANTS))
        append(" contextReady=").append(ready)
        append(" storage=").append(if (requiredBytes == null) "unknown" else "known")
        append(" reason=").append(reasonCode?.take(48) ?: "none")
      },
    )

    reactContext.runOnUiQueueThread {
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit(EVENT_NAME, payload)
    }
  }

  private data class HlsPreflightShape(
    val kind: String,
    val variantCount: Int,
    val uriCount: Int,
    val extinfCount: Int,
    val totalDurationMs: Long,
    val targetDurationSeconds: Long,
    val endList: Boolean,
    val mediaSequence: Boolean,
    val mapCount: Int,
    val keyCount: Int,
    val byteRangeCount: Int,
  )

  private fun inspectHlsShape(body: String): HlsPreflightShape {
    var variantCount = 0
    var uriCount = 0
    var extinfCount = 0
    var totalDurationMs = 0L
    var targetDurationSeconds = -1L
    var endList = false
    var mediaSequence = false
    var mapCount = 0
    var keyCount = 0
    var byteRangeCount = 0

    body.lineSequence().forEach { raw ->
      val line = raw.trim().trimStart('\uFEFF')
      if (line.isEmpty()) return@forEach
      if (!line.startsWith('#')) {
        uriCount += 1
        return@forEach
      }
      when {
        line.startsWith("#EXT-X-STREAM-INF:", ignoreCase = true) -> variantCount += 1
        line.startsWith("#EXTINF:", ignoreCase = true) -> {
          extinfCount += 1
          val seconds = line.substringAfter(':').substringBefore(',').trim().toDoubleOrNull()
          if (seconds != null && seconds >= 0.0 && seconds.isFinite()) {
            val millis = (seconds * 1000.0).toLong().coerceAtMost(24L * 60L * 60L * 1000L)
            totalDurationMs = (totalDurationMs + millis).coerceAtMost(24L * 60L * 60L * 1000L)
          }
        }
        line.startsWith("#EXT-X-TARGETDURATION:", ignoreCase = true) -> {
          targetDurationSeconds = line.substringAfter(':').trim().toLongOrNull() ?: -1L
        }
        line.equals("#EXT-X-ENDLIST", ignoreCase = true) -> endList = true
        line.startsWith("#EXT-X-MEDIA-SEQUENCE:", ignoreCase = true) -> mediaSequence = true
        line.startsWith("#EXT-X-MAP:", ignoreCase = true) -> mapCount += 1
        line.startsWith("#EXT-X-KEY:", ignoreCase = true) -> keyCount += 1
        line.startsWith("#EXT-X-BYTERANGE:", ignoreCase = true) -> byteRangeCount += 1
      }
    }

    val kind = when {
      variantCount > 0 && extinfCount > 0 -> "mixed"
      variantCount > 0 -> "master"
      extinfCount > 0 || endList || mediaSequence || mapCount > 0 || keyCount > 0 -> "media"
      else -> "unknown"
    }

    return HlsPreflightShape(
      kind = kind,
      variantCount = variantCount,
      uriCount = uriCount,
      extinfCount = extinfCount,
      totalDurationMs = totalDurationMs,
      targetDurationSeconds = targetDurationSeconds,
      endList = endList,
      mediaSequence = mediaSequence,
      mapCount = mapCount,
      keyCount = keyCount,
      byteRangeCount = byteRangeCount,
    )
  }

  private fun preflightMediaSignatureClass(bytes: ByteArray): String {
    if (bytes.isEmpty()) return "empty"

    if (bytes.size >= 3 &&
      bytes[0] == 'I'.code.toByte() &&
      bytes[1] == 'D'.code.toByte() &&
      bytes[2] == '3'.code.toByte()
    ) return "mp3"

    if (bytes.size >= 2) {
      val first = bytes[0].toInt() and 0xff
      val second = bytes[1].toInt() and 0xff
      if (first == 0xff && (second and 0xf6) == 0xf0) return "aac-adts"
      if (first == 0xff && (second and 0xe0) == 0xe0) return "mp3"
    }

    fun tsCadence(offset: Int, stride: Int): Boolean {
      if (offset < 0 || offset >= bytes.size) return false
      var hits = 0
      var index = offset
      while (index < bytes.size && hits < 4) {
        if ((bytes[index].toInt() and 0xff) != 0x47) return false
        hits += 1
        index += stride
      }
      return hits >= 2
    }
    for (offset in 0 until min(188, bytes.size)) {
      if (tsCadence(offset, 188) || tsCadence(offset, 192)) {
        return if (offset == 0 || offset == 4) "mpeg-ts" else "mpeg-ts-offset"
      }
    }

    if (bytes.size >= 4 &&
      (bytes[0].toInt() and 0xff) == 0x00 &&
      (bytes[1].toInt() and 0xff) == 0x00 &&
      (bytes[2].toInt() and 0xff) == 0x01 &&
      (bytes[3].toInt() and 0xff) == 0xba
    ) return "mpeg-ps"

    val scanLimit = min(bytes.size - 8, 1024)
    if (scanLimit >= 0) {
      for (index in 0..scanLimit) {
        if (index + 8 > bytes.size) break
        val box = String(bytes, index + 4, 4, Charsets.US_ASCII)
        if (box in setOf("ftyp", "styp", "moof", "moov")) {
          return if (index == 0) "iso-bmff" else "iso-bmff-offset"
        }
      }
    }

    if (bytes.size >= 4 &&
      (bytes[0].toInt() and 0xff) == 0x1a &&
      (bytes[1].toInt() and 0xff) == 0x45 &&
      (bytes[2].toInt() and 0xff) == 0xdf &&
      (bytes[3].toInt() and 0xff) == 0xa3
    ) return "matroska"

    if (bytes.size >= 4 &&
      (bytes[0].toInt() and 0xff) == 0x89 &&
      bytes[1] == 'P'.code.toByte() && bytes[2] == 'N'.code.toByte() && bytes[3] == 'G'.code.toByte()
    ) return "image-png"
    if (bytes.size >= 3 &&
      (bytes[0].toInt() and 0xff) == 0xff &&
      (bytes[1].toInt() and 0xff) == 0xd8 &&
      (bytes[2].toInt() and 0xff) == 0xff
    ) return "image-jpeg"
    if (bytes.size >= 6) {
      val six = String(bytes, 0, 6, Charsets.US_ASCII)
      if (six == "GIF87a" || six == "GIF89a") return "image-gif"
    }
    if (bytes.size >= 12 &&
      String(bytes, 0, 4, Charsets.US_ASCII) == "RIFF" &&
      String(bytes, 8, 4, Charsets.US_ASCII) == "WEBP"
    ) return "image-webp"
    if (bytes.size >= 2 &&
      (bytes[0].toInt() and 0xff) == 0x1f &&
      (bytes[1].toInt() and 0xff) == 0x8b
    ) return "gzip"
    if (bytes.size >= 4 &&
      bytes[0] == 'P'.code.toByte() && bytes[1] == 'K'.code.toByte() &&
      (bytes[2].toInt() and 0xff) == 0x03 && (bytes[3].toInt() and 0xff) == 0x04
    ) return "zip"

    val text = bytes.copyOfRange(0, min(bytes.size, 96)).toString(Charsets.UTF_8).trimStart()
    if (text.startsWith("#EXTM3U", ignoreCase = true)) return "hls"
    if (text.startsWith("WEBVTT", ignoreCase = true)) return "webvtt"
    if (text.startsWith("<html", ignoreCase = true) || text.startsWith("<!doctype", ignoreCase = true)) return "html"
    if (text.startsWith("{") || text.startsWith("[")) return "json"

    val sample = min(bytes.size, 1024)
    var printable = 0
    for (index in 0 until sample) {
      val value = bytes[index].toInt() and 0xff
      if (value == 9 || value == 10 || value == 13 || value in 32..126) printable += 1
    }
    if (sample >= 64 && printable * 100 / sample >= 85) return "text-other"

    return "binary-other"
  }

  private fun statusClass(status: Int): String = when (status) {
    in 200..299 -> "2xx"
    in 300..399 -> "3xx"
    in 400..499 -> "4xx"
    in 500..599 -> "5xx"
    else -> "other"
  }

  private fun contentClass(contentType: String): String = when {
    contentType.contains("mpegurl", ignoreCase = true) -> "hls"
    contentType.contains("dash+xml", ignoreCase = true) -> "dash"
    contentType.startsWith("video/", ignoreCase = true) -> "video"
    contentType.contains("application/octet-stream", ignoreCase = true) -> "binary"
    contentType.contains("text/html", ignoreCase = true) -> "html"
    contentType.contains("application/json", ignoreCase = true) -> "json"
    contentType.isBlank() -> "none"
    else -> "other"
  }

  private fun sampleClass(bytes: ByteArray?): String {
    if (bytes == null || bytes.isEmpty()) return "none"
    val prefix = bytes.copyOfRange(0, min(bytes.size, 256)).toString(Charsets.UTF_8).trimStart()
    if (OrionDownloadFragmentPlanner.isHlsPlaylistBody(bytes.toString(Charsets.UTF_8))) return "hls"
    if (prefix.contains(Regex("<MPD(?:\\s|>)", RegexOption.IGNORE_CASE))) return "dash"
    if (bytes.size >= 12 && bytes[4] == 'f'.code.toByte() && bytes[5] == 't'.code.toByte() && bytes[6] == 'y'.code.toByte() && bytes[7] == 'p'.code.toByte()) return "isobmff"
    if (prefix.startsWith("<html", ignoreCase = true) || prefix.startsWith("<!doctype", ignoreCase = true)) return "html"
    if (prefix.startsWith("{") || prefix.startsWith("[")) return "json"
    return "other"
  }

  private fun byteBucket(size: Int): String = when {
    size <= 0 -> "0"
    size <= 1024 -> "1k"
    size <= 4096 -> "4k"
    size <= 16384 -> "16k"
    size <= 65536 -> "64k"
    else -> "256k"
  }

  private fun tracePhysicalOnce(key: String, message: String) {
    val shouldLog = synchronized(this) {
      if (physicalTraceKeys.size >= 96) physicalTraceKeys.clear()
      physicalTraceKeys.add(key)
    }
    if (shouldLog) Log.i("OrionP102Trace", message.take(220))
  }

  private fun classifyObservedRoot(uri: Uri, headers: Map<String, String>): String? {
    val path = uri.path.orEmpty().lowercase(Locale.US)
    if (path.matches(Regex(".*\\.(m3u8)(?:$|/).*"))) return "hls"
    if (path.matches(Regex(".*\\.(mpd)(?:$|/).*"))) return "dash"
    if (path.matches(Regex(".*\\.(mp4|webm|mkv|m4v|mov)(?:$|/).*"))) return "direct"
    if (path.matches(Regex(".*\\.(m4s|ts|aac|m4a|mp3|vtt|srt|ass|ssa)(?:$|/).*"))) return null
    val accept = headerValue(headers, "accept").lowercase(Locale.US)
    if (accept.contains("mpegurl") || accept.contains("dash+xml") || accept.contains("video/") || accept.contains("application/octet-stream")) {
      return "extensionless"
    }
    val hint = "${uri.lastPathSegment.orEmpty()}?${uri.query.orEmpty()}".lowercase(Locale.US)
    if (listOf("manifest", "playlist", "master", "playback", "stream", "video", "media", "source").any(hint::contains)) return "extensionless"
    return null
  }

  /**
   * Android WebView does not expose a response-header observer equivalent to
   * Electron's onHeadersReceived. For active playback only, Orion therefore
   * performs a bounded native preflight of opaque XHR/media requests that the
   * provider itself issued. Non-media responses are discarded natively and
   * never become React candidates.
   */
  private fun shouldProbeOpaqueRoot(
    uri: Uri,
    headers: Map<String, String>,
    allowedMediaOrigins: List<String>,
    sessionId: String,
  ): Boolean {
    val path = uri.path.orEmpty().lowercase(Locale.US)
    if (path.matches(Regex(".*\\.(?:js|mjs|css|json|html?|xml|wasm|map|ico|avif|gif|jpe?g|png|webp|svg|woff2?|ttf|otf|eot|m4s|ts|aac|m4a|mp3|vtt|srt|ass|ssa)(?:$|/).*"))) return false

    val accept = headerValue(headers, "accept").lowercase(Locale.US)
    if (accept.contains("text/html") || accept.contains("javascript") || accept.contains("text/css") || accept.contains("image/") || accept.contains("font/")) return false

    val destination = headerValue(headers, "sec-fetch-dest").lowercase(Locale.US)
    if (destination in setOf("document", "iframe", "image", "script", "style", "font")) return false

    val requestOrigin = originOf(uri.toString())
    val approvedMediaOrigin = requestOrigin != null && allowedMediaOrigins.mapNotNull(::normalizeOrigin).contains(requestOrigin)
    val dynamicFetch = destination.isBlank() || destination in setOf("empty", "video", "audio")
    if (!approvedMediaOrigin && !dynamicFetch) return false

    return true
  }

  private fun headerValue(headers: Map<String, String>, name: String): String =
    headers.entries.firstOrNull { it.key.equals(name, true) }?.value.orEmpty()

  private fun resolveKind(observed: String, contentType: String, body: String?): String {
    if (observed != "extensionless") return resolvedKindForObserved(observed)
    if (contentType.contains("mpegurl") || body?.contains("#EXTM3U", true) == true) return "hls"
    if (contentType.contains("dash+xml") || body?.contains(Regex("<MPD(?:\\s|>)", RegexOption.IGNORE_CASE)) == true) return "dash"
    if (contentType.startsWith("video/") || contentType == "application/octet-stream") return "direct"
    return "unknown"
  }

  private fun resolvedKindForObserved(observed: String): String = when (observed) {
    "direct", "hls", "dash" -> observed
    else -> "unknown"
  }

  private fun detectProtection(kind: String, body: String?): String {
    if (body.isNullOrBlank()) return if (kind == "direct") "clear" else "unknown"
    if (kind == "hls") {
      if (body.contains(Regex("#EXT-X-KEY:[^\\n]*(METHOD=SAMPLE-AES|KEYFORMAT=\\\"(?!identity))", RegexOption.IGNORE_CASE))) return "protected"
      return "clear"
    }
    if (kind == "dash") {
      if (body.contains(Regex("<ContentProtection(?:\\s|>)", RegexOption.IGNORE_CASE))) return "protected"
      return "clear"
    }
    return "unknown"
  }

  private fun discoverHlsDescendants(baseUrl: String, body: String, context: CapturedContext): DescendantDiscovery {
    val found = linkedSetOf<String>()
    var denied = 0
    body.lineSequence().forEach { rawLine ->
      if (found.size >= MAX_PREFLIGHT_DESCENDANTS) return@forEach
      val line = rawLine.trim()
      if (line.isEmpty()) return@forEach
      if (!line.startsWith("#")) denied += addDescendant(baseUrl, line, context, found)
      Regex("URI=\"([^\"]+)\"", RegexOption.IGNORE_CASE).findAll(line).forEach { match ->
        if (found.size < MAX_PREFLIGHT_DESCENDANTS) denied += addDescendant(baseUrl, match.groupValues[1], context, found)
      }
    }
    return DescendantDiscovery(found, denied)
  }

  private fun discoverDashDescendants(baseUrl: String, body: String, context: CapturedContext): DescendantDiscovery {
    val found = linkedSetOf<String>()
    var denied = 0
    Regex("<BaseURL[^>]*>([^<]+)</BaseURL>", RegexOption.IGNORE_CASE).findAll(body).forEach { match ->
      if (found.size < MAX_PREFLIGHT_DESCENDANTS) denied += addDescendant(baseUrl, match.groupValues[1].trim(), context, found)
    }
    Regex("(?:media|initialization|sourceURL)=\"([^\"]+)\"", RegexOption.IGNORE_CASE).findAll(body).forEach { match ->
      val value = match.groupValues[1]
      if (!value.contains('$') && found.size < MAX_PREFLIGHT_DESCENDANTS) denied += addDescendant(baseUrl, value, context, found)
    }
    return DescendantDiscovery(found, denied)
  }

  /** Returns 1 only when a manifest child fails the trusted public-origin boundary. */
  private fun addDescendant(baseUrl: String, child: String, context: CapturedContext, target: MutableSet<String>): Int {
    val resolved = resolveHttpUrl(baseUrl, child) ?: return 0
    if (!descendantAllowed(context, resolved)) return 1
    target.add(resolved)
    return 0
  }


  private fun rememberObservedRequest(sessionId: String, rawUrl: String, headers: Map<String, String>) {
    val normalized = normalizeHttpUrl(rawUrl) ?: return
    val requestCookie = headers.entries.firstOrNull { it.key.equals("cookie", true) }?.value?.takeIf { it.isNotBlank() }
    val material = CapturedRequestMaterial(headers.toMap(), requestCookie)
    synchronized(this) {
      val requests = observedRequestMaterial.getOrPut(sessionId) { LinkedHashMap() }
      requests.remove(normalized)
      requests[normalized] = material
      while (requests.size > MAX_OBSERVED_REQUESTS_PER_SESSION) {
        val oldest = requests.keys.firstOrNull() ?: break
        requests.remove(oldest)
      }
    }
  }

  private fun authorizedRequestFor(context: CapturedContext, normalized: String): AuthorizedRequest {
    val activeObserved = activeObservedFor(context)
    val observed = OrionBoundObservationPolicy.selectExact(
      activeObserved,
      context.boundObservedRequestMaterial,
      normalized,
    )
    if (observed != null) {
      return AuthorizedRequest(
        normalized,
        observed.headers.toMap(),
        observed.cookieHeader ?: captureCookie(normalized, observed.headers),
      )
    }
    val sameOrigin = originOf(normalized) == originOf(context.rawUrl)
    if (sameOrigin) {
      return AuthorizedRequest(normalized, context.requestHeaders.toMap(), context.cookieHeader)
    }

    // A discovered CDN child may never have been requested at this exact URL,
    // but playback can already have proven the request profile for that origin.
    // Reuse only non-credential browser headers from that exact observed origin;
    // cookies are resolved again for the destination URL and Authorization is
    // never inherited across URLs.
    val observedOrigin = OrionBoundObservationPolicy.selectOrigin(
      activeObserved,
      context.boundObservedRequestMaterial,
      normalized,
    )
    if (observedOrigin != null) {
      return AuthorizedRequest(
        normalized,
        safeObservedOriginHeaders(observedOrigin.headers),
        captureCookie(normalized, emptyMap()),
      )
    }

    return AuthorizedRequest(
      normalized,
      safeCrossOriginHeaders(context.requestHeaders),
      captureCookie(normalized, emptyMap()),
    )
  }

  internal fun safeObservedOriginHeaders(headers: Map<String, String>): Map<String, String> {
    val safe = linkedMapOf<String, String>()
    headers.forEach { (name, value) ->
      when (name.lowercase(Locale.US)) {
        "accept", "accept-language", "user-agent" -> cleanHeaderValue(value)?.let { safe[name] = it }
        "origin" -> sanitizeOrigin(value)?.let { safe[name] = it }
        "referer" -> sanitizeObservedReferer(value)?.let { safe[name] = it }
      }
    }
    return safe
  }

  internal fun safeCrossOriginHeaders(headers: Map<String, String>): Map<String, String> {
    val safe = linkedMapOf<String, String>()
    headers.forEach { (name, value) ->
      when (name.lowercase(Locale.US)) {
        "accept", "accept-language", "user-agent" -> safe[name] = value
        "referer" -> sanitizeReferer(value)?.let { safe[name] = it }
      }
    }
    return safe
  }

  private fun cleanHeaderValue(raw: String): String? =
    raw.takeIf { it.isNotBlank() && !it.contains('\r') && !it.contains('\n') }?.trim()?.take(4096)

  private fun sanitizeOrigin(raw: String): String? = try {
    val url = URL(raw)
    if (url.protocol != "http" && url.protocol != "https") null
    else buildString {
      append(url.protocol.lowercase(Locale.US)).append("://").append(url.host.lowercase(Locale.US))
      if (url.port > 0 && url.port != url.defaultPort) append(':').append(url.port)
    }
  } catch (_: Throwable) { null }

  private fun sanitizeObservedReferer(raw: String): String? = try {
    val url = URL(raw)
    sanitizeOrigin(raw)?.let { origin ->
      val file = url.file.takeIf { it.isNotBlank() } ?: "/"
      cleanHeaderValue("$origin$file")
    }
  } catch (_: Throwable) { null }

  private fun sanitizeReferer(raw: String): String? = sanitizeOrigin(raw)?.let { "$it/" }

  private fun descendantAllowed(context: CapturedContext, rawUrl: String): Boolean =
    trustedDescendantDestination(
      context.allowedOrigins,
      observedUrlsFor(context),
      rawUrl,
    ) || trustedManifestReferencedDestination(rawUrl)

  private fun redirectAllowed(context: CapturedContext, rawUrl: String): Boolean =
    trustedRedirectDestination(
      context.allowedOrigins,
      observedUrlsFor(context),
      rawUrl,
    )

  private fun observedUrlsFor(context: CapturedContext): Set<String> =
    OrionBoundObservationPolicy.trustedUrls(
      activeObservedFor(context),
      context.boundObservedRequestMaterial,
    )

  private fun activeObservedFor(context: CapturedContext): Map<String, CapturedRequestMaterial>? =
    if (context.sessionReleased) null else observedRequestMaterial[context.sessionId]

  internal fun trustedDescendantDestination(
    allowedOrigins: Set<String>,
    observedUrls: Set<String>,
    rawUrl: String,
  ): Boolean {
    val origin = originOf(rawUrl) ?: return false
    return (allowedOrigins.contains(origin) || observedUrls.any { originOf(it) == origin }) &&
      isSafePublicHttpUrl(rawUrl)
  }

  /**
   * Exact HLS/DASH children are already proven by manifest membership before
   * they reach descendantAllowed. Restore the historical public-CDN boundary
   * without weakening the stricter origin/observation helper or redirect gate.
   */
  internal fun trustedManifestReferencedDestination(rawUrl: String): Boolean =
    isSafePublicHttpUrl(rawUrl)

  internal fun trustedRedirectDestination(
    allowedOrigins: Set<String>,
    observedUrls: Set<String>,
    rawUrl: String,
  ): Boolean {
    val origin = originOf(rawUrl) ?: return false
    return (allowedOrigins.contains(origin) || observedUrls.contains(rawUrl)) &&
      isSafePublicHttpUrl(rawUrl)
  }

  private fun isSafePublicHttpUrl(rawUrl: String): Boolean {
    val origin = originOf(rawUrl) ?: return false
    val safe = try {
      val url = URL(rawUrl)
      val host = url.host?.trim()?.lowercase(Locale.US).orEmpty()
      if (host.isEmpty() || host == "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) false
      else {
        val addresses = InetAddress.getAllByName(host)
        addresses.isNotEmpty() && addresses.all { !isPrivateAddress(it) }
      }
    } catch (_: Throwable) { false }
    return safe
  }

  private fun isPrivateAddress(address: InetAddress): Boolean {
    if (address.isAnyLocalAddress || address.isLoopbackAddress || address.isLinkLocalAddress || address.isSiteLocalAddress || address.isMulticastAddress) return true
    if (address is Inet6Address) {
      val bytes = address.address
      if (bytes.isNotEmpty() && (bytes[0].toInt() and 0xfe) == 0xfc) return true
    }
    val bytes = address.address
    if (bytes.size == 4) {
      val first = bytes[0].toInt() and 0xff
      val second = bytes[1].toInt() and 0xff
      if (first == 100 && second in 64..127) return true
      if (first == 198 && second in 18..19) return true
    }
    return false
  }

  private fun buildAllowedOrigins(rootUrl: String, allowedMediaOrigins: List<String>): Set<String> {
    val origins = linkedSetOf<String>()
    originOf(rootUrl)?.let(origins::add)
    allowedMediaOrigins.mapNotNull(::normalizeOrigin).forEach(origins::add)
    return origins
  }

  private fun normalizeOrigin(raw: String): String? = try {
    val url = URL(raw)
    if (url.protocol != "http" && url.protocol != "https") null
    else "${url.protocol.lowercase(Locale.US)}://${url.authority.lowercase(Locale.US)}"
  } catch (_: Throwable) { null }

  private fun originOf(rawUrl: String): String? = try {
    val url = URL(rawUrl)
    "${url.protocol.lowercase(Locale.US)}://${url.authority.lowercase(Locale.US)}"
  } catch (_: Throwable) { null }

  private fun normalizeHttpUrl(rawUrl: String): String? = try {
    val url = URL(rawUrl)
    if (url.protocol != "http" && url.protocol != "https") null else url.toExternalForm()
  } catch (_: Throwable) { null }

  private fun resolveHttpUrl(baseUrl: String, child: String): String? = try {
    val url = URL(URL(baseUrl), child)
    if (url.protocol != "http" && url.protocol != "https") null else url.toExternalForm()
  } catch (_: Throwable) { null }

  private fun captureCookie(rawUrl: String, headers: Map<String, String>): String? {
    val requestCookie = headers.entries.firstOrNull { it.key.equals("cookie", true) }?.value
    return requestCookie?.takeIf { it.isNotBlank() } ?: try {
      CookieManager.getInstance().getCookie(rawUrl)?.takeIf { it.isNotBlank() }
    } catch (_: Throwable) { null }
  }

  private fun classifyExpiry(uri: Uri, headers: Map<String, String>, now: Long): ExpiryResult {
    val queryNames = try { uri.queryParameterNames } catch (_: Throwable) { emptySet<String>() }
    for (name in queryNames) {
      val lower = name.lowercase(Locale.US)
      if (lower in setOf("expires", "expire", "expiry", "exp")) {
        val raw = uri.getQueryParameter(name)?.toLongOrNull() ?: continue
        val millis = if (raw < 10_000_000_000L) raw * 1000L else raw
        return if (millis <= now) ExpiryResult("expired", millis) else ExpiryResult("time-bounded", millis)
      }
    }
    val signed = queryNames.any {
      val key = it.lowercase(Locale.US)
      key.contains("token") || key.contains("signature") || key == "sig" || key.contains("policy") || key.contains("key")
    }
    val hasAuthorization = headers.keys.any { it.equals("authorization", true) }
    val hasCookie = headers.keys.any { it.equals("cookie", true) }
    return if (signed || hasAuthorization || hasCookie) ExpiryResult("session", null) else ExpiryResult("stable", null)
  }

  private fun contentLength(connection: HttpURLConnection): Long? {
    val length = connection.getHeaderFieldLong("Content-Length", -1L)
    return length.takeIf { it > 0L }
  }

  private fun readBoundedBytes(connection: HttpURLConnection, maxBytes: Int): ByteArray {
    val stream = try { connection.inputStream } catch (_: Throwable) { connection.errorStream } ?: return byteArrayOf()
    return stream.use { input ->
      val buffer = ByteArray(8192)
      val output = java.io.ByteArrayOutputStream()
      var remaining = maxBytes
      while (remaining > 0) {
        val read = input.read(buffer, 0, min(buffer.size, remaining))
        if (read <= 0) break
        output.write(buffer, 0, read)
        remaining -= read
      }
      output.toByteArray()
    }
  }

  private fun readBoundedText(connection: HttpURLConnection, maxBytes: Int): String =
    readBoundedBytes(connection, maxBytes).toString(Charsets.UTF_8)

  private fun orionLibraryFreeBytes(reactContext: ReactContext): Long? = try {
    StatFs(reactContext.filesDir.absolutePath).availableBytes
  } catch (_: Throwable) { null }

  private fun sha256(value: String): String = MessageDigest.getInstance("SHA-256")
    .digest(value.toByteArray(Charsets.UTF_8))
    .joinToString("") { byte -> "%02x".format(byte) }

  private fun cleanupExpiredLocked(now: Long) {
    val remove = contexts.values.filter { context ->
      val deadline = context.expiresAt ?: (context.capturedAt + DEFAULT_CONTEXT_TTL_MS)
      deadline <= now && !activeLeaseValidLocked(context, now)
    }.map { it.candidateId }
    remove.forEach(::removeLocked)
  }

  private fun activeLeaseValidLocked(context: CapturedContext, now: Long): Boolean =
    OrionActiveAuthorityLeasePolicy.valid(now, context.expiresAt, context.resolvedKind, context.boundJobId,
      context.activeLeaseUntil, context.boundJobId?.let(OrionDownloadForegroundService::hasActiveExecution) == true)

  private fun renewActiveLeaseLocked(context: CapturedContext, jobId: String, candidateId: String, requestContextId: String) {
    val next = OrionActiveAuthorityLeasePolicy.renewedUntil(System.currentTimeMillis(), context.expiresAt,
      context.resolvedKind, context.boundJobId == jobId && context.candidateId == candidateId &&
        context.requestContextId == requestContextId, OrionDownloadForegroundService.hasActiveExecution(jobId))
    if (next != null) context.activeLeaseUntil = next
  }

  private fun trimLocked() {
    while (contexts.size > MAX_CONTEXTS) {
      val candidateId = contexts.entries.firstOrNull { it.value.boundJobId == null }?.key ?: break
      removeLocked(candidateId)
    }
  }

  private fun removeLocked(candidateId: String) {
    val removed = contexts.remove(candidateId) ?: return
    candidateByFingerprint.entries.removeAll { it.value == removed.candidateId }
  }
}

internal data class BoundContextResult(val requestContextId: String, val expiresAt: Long?)
internal data class AuthorizedRequest(val url: String, val headers: Map<String, String>, val cookieHeader: String?)
internal data class AuthorizedTransferSeed(
  val sourceId: String,
  val resolvedKind: String,
  val resumable: Boolean,
  val requiredBytes: Long?,
  val request: AuthorizedRequest,
)
private data class DescendantDiscovery(val allowed: Set<String>, val deniedCount: Int)
internal data class CapturedRequestMaterial(val headers: Map<String, String>, val cookieHeader: String?)
/** Exact URL observations stay available only to their owning bound job after Player closes. */
internal object OrionBoundObservationPolicy {
  fun <T> selectExact(active: Map<String, T>?, bound: Map<String, T>, url: String): T? =
    active?.get(url) ?: bound[url]

  fun <T> selectOrigin(active: Map<String, T>?, bound: Map<String, T>, url: String): T? {
    val targetOrigin = origin(url) ?: return null
    return active?.entries?.lastOrNull { origin(it.key) == targetOrigin }?.value
      ?: bound.entries.lastOrNull { origin(it.key) == targetOrigin }?.value
  }

  fun <T> trustedUrls(active: Map<String, T>?, bound: Map<String, T>): Set<String> =
    active?.keys ?: bound.keys

  private fun origin(raw: String): String? = try {
    val url = URL(raw)
    if (url.protocol != "http" && url.protocol != "https") null
    else buildString {
      append(url.protocol.lowercase(Locale.US)).append("://").append(url.host.lowercase(Locale.US))
      if (url.port > 0 && url.port != url.defaultPort) append(':').append(url.port)
    }
  } catch (_: Throwable) { null }
}

private data class ExpiryResult(val kind: String, val expiresAt: Long?)
/** Immutable authority identity; stopping observation does not revoke a bound job. */
internal class OrionDownloadCaptureSession(
  val sourceId: String,
  val sessionId: String,
  val captureEnabled: Boolean,
  val downloadAllowed: Boolean = false,
) {
  val hlsReferenceSalt: String = UUID.randomUUID().toString()
  @Volatile var active = true
  @Volatile var revoked = false
  fun matches(source: String, session: String): Boolean =
    sourceId.isNotBlank() && sessionId.isNotBlank() && sourceId == source && sessionId == session
  fun canObserve(source: String, session: String): Boolean =
    active && !revoked && captureEnabled && matches(source, session)
}

internal data class CapturedContext(
  val candidateId: String,
  val requestContextId: String,
  val sourceId: String,
  val sessionId: String,
  val providerClass: String?,
  val rawUrl: String,
  val requestHeaders: Map<String, String>,
  val cookieHeader: String?,
  val observedManifestKind: String,
  val expiry: String,
  val expiresAt: Long?,
  val capturedAt: Long,
  val allowedOrigins: Set<String>,
  val opaqueProbe: Boolean = false,
  val authorizedUrls: MutableSet<String> = linkedSetOf(),
  var boundObservedRequestMaterial: Map<String, CapturedRequestMaterial> = emptyMap(),
  var sessionReleased: Boolean = false,
  var boundJobId: String? = null,
  var activeLeaseUntil: Long = 0L,
  var preflightState: String = "checking",
  var resolvedKind: String = "unknown",
  var protection: String = "unknown",
  var requestContextReady: Boolean = false,
  var resumable: Boolean = false,
  var requiredBytes: Long? = null,
  var hlsAdmissionEvidence: Map<String, Any?>? = null,
  val downloadAllowed: Boolean = false,
  val captureSession: OrionDownloadCaptureSession? = null,
) {
  fun canDownload(): Boolean = downloadAllowed && captureSession?.let {
    !it.revoked && it.captureEnabled && it.downloadAllowed && it.matches(sourceId, sessionId)
  } == true
}

private typealias HlsEvidenceFactory = () -> WritableMap

internal fun hlsCandidateEventReasonCode(reasonCode: String?, hasMasterTopology: Boolean): String? {
  if (!hasMasterTopology) return reasonCode
  return when (reasonCode) {
    "hls-audio-track-missing",
    "hls-primary-media-audio-only",
    "hls-audio-rendition-invalid" -> "hls-audio-relationship-unavailable"
    else -> reasonCode
  }
}

private data class PreflightResult(
  val state: String,
  val reachability: String,
  val resolvedKind: String,
  val protection: String,
  val requiredBytes: Long?,
  val resumable: Boolean,
  val descendants: Set<String>,
  val reasonCode: String?,
  val reason: String?,
  val hlsEvidence: WritableMap? = null,
) {
  companion object {
    fun unsupported(code: String, reason: String) = PreflightResult("unsupported", "reachable", "unknown", "unknown", null, false, emptySet(), code, reason)
    fun protected(kind: String, code: String, reason: String) = PreflightResult("protected", "reachable", kind, "protected", null, false, emptySet(), code, reason)
    fun expired(code: String, reason: String) = PreflightResult("expired", "reachable", "unknown", "unknown", null, false, emptySet(), code, reason)
    fun unreachable(code: String, reason: String) = PreflightResult("unreachable", "unreachable", "unknown", "unknown", null, false, emptySet(), code, reason)
    fun actionRequired(code: String, reason: String) = PreflightResult("action-required", "reachable", "unknown", "unknown", null, false, emptySet(), code, reason)
  }
}
