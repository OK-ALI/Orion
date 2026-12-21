// ── App Update Utilities ──────────────────────────────────────────────────────

import {
  ORION_RELEASE_INTEGRITY_MANIFEST_NAME_V1,
  ORION_RELEASE_INTEGRITY_MANIFEST_NAME_V2,
  ORION_PROVIDER_STATUS_MANIFEST_NAME_V1,
  ORION_WINDOWS_RELEASE_SIGNER_SHA256_V1,
  canOrionUpdaterInstallV2,
  compareOrionVersionsV1,
  findOrionReleaseIntegrityArtifactV1,
  findOrionReleaseIntegrityArtifactV2,
  normalizeOrionReleaseChannelV1,
  normalizeOrionVersionV1,
  resolveOrionReleaseIntegrityManifestV1,
  resolveOrionReleaseIntegrityEnvelopeV2,
  resolveOrionProviderStatusV1,
  resolveOrionReleaseTruthV1,
  installOrionProviderStatusV1,
  verifyOrionReleaseSignatureV1,
} from "@orion/shared/types";

export const GITHUB_REPO = "OK-ALI/Orion";
export const ORION_LINUX_RELEASE_INTEGRITY_MANIFEST_NAME_V1 = "orion-release-integrity-linux-v1.json";

const LINUX_FORMATS = new Set(["appimage", "deb", "pacman"]);

const HIDDEN_RELEASE_DIRECTIVE_RE = /<!--\s*orion-(?:mobile|desktop)-rollout\s*:\s*\d{1,3}\s*-->/gi;

const desktopUpdateCheckListeners = new Set();
let latestDesktopUpdateCheckEvent = null;

function publishDesktopUpdateCheckEvent(event) {
  latestDesktopUpdateCheckEvent = event;

  for (const listener of desktopUpdateCheckListeners) {
    try {
      listener(event);
    } catch (error) {
      console.error("Desktop update-check listener failed:", error);
    }
  }
}

export function subscribeToDesktopUpdateChecks(listener) {
  if (typeof listener !== "function") return () => {};

  desktopUpdateCheckListeners.add(listener);

  if (latestDesktopUpdateCheckEvent) {
    try {
      listener(latestDesktopUpdateCheckEvent);
    } catch (error) {
      console.error("Desktop update-check listener failed:", error);
    }
  }

  return () => {
    desktopUpdateCheckListeners.delete(listener);
  };
}

export function formatOrionReleaseNotes(notes = "") {
  return String(notes || "")
    .replace(HIDDEN_RELEASE_DIRECTIVE_RE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const DESKTOP_FORMAT_BY_KIND = Object.freeze({
  "windows-exe": "exe",
  "linux-appimage": "appimage",
  "linux-deb": "deb",
  "linux-pacman": "pacman",
  "mac-dmg": "dmg",
});

function platformForFormat(format) {
  if (format === "exe") return "windows";
  if (format === "appimage" || format === "deb" || format === "pacman") return "linux";
  if (format === "dmg" || format === "dmg_arm64") return "macos";
  return null;
}

// Backward-compatible helpers retained for existing callers/tests.
export function normaliseVersion(v) {
  const normalized = normalizeOrionVersionV1(v) || "0.0.0";
  return normalized.split("-")[0].split(".").map(Number);
}

export function semverGt(a, b) {
  return compareOrionVersionsV1(a.join("."), b.join(".")) > 0;
}

async function getCurrentVersion() {
  if (typeof window !== "undefined" && window.electron?.getAppVersion) {
    return window.electron.getAppVersion();
  }
  return "0.0.0";
}

async function fetchGithubReleases() {
  const res = await fetch(
    `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=100`,
    {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(8000),
    },
  );

  if (!res.ok) throw new Error(`GitHub API error ${res.status}`);

  const releases = await res.json();

  if (!Array.isArray(releases)) {
    throw new Error("GitHub release response is invalid");
  }

  return releases;
}

async function refreshProviderStatus(release) {
  const asset = release?.artifacts?.find(
    (candidate) => candidate.name === ORION_PROVIDER_STATUS_MANIFEST_NAME_V1,
  );
  if (!asset) return false;
  try {
    const response = await fetch(asset.url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return false;
    const payload = resolveOrionProviderStatusV1(
      await response.json(),
      verifyOrionReleaseSignatureV1,
    );
    return installOrionProviderStatusV1(payload);
  } catch {
    return false;
  }
}

export async function fetchOrionReleaseTruth(channel = "stable") {
  const releases = await fetchGithubReleases();

  return resolveOrionReleaseTruthV1(
    releases,
    normalizeOrionReleaseChannelV1(channel),
  );
}

async function fetchReleaseIntegrity(release, currentVersion = "0.0.0") {
  const v2Asset = (release?.artifacts || []).find(
    (artifact) => artifact.name === ORION_RELEASE_INTEGRITY_MANIFEST_NAME_V2,
  );
  if (v2Asset) {
    try {
      const response = await fetch(v2Asset.url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error("Release verification is unavailable.");
      const envelope = await response.json();
      const payload = resolveOrionReleaseIntegrityEnvelopeV2(
        envelope,
        verifyOrionReleaseSignatureV1,
        release,
      );
      if (!payload) throw new Error("Release verification failed.");
      if (
        compareOrionVersionsV1(release.version, currentVersion) > 0
        && !canOrionUpdaterInstallV2(payload, currentVersion)
      ) {
        return {
          status: "incompatible",
          reason: "Install an earlier Orion update first.",
          manifestUrl: v2Asset.url,
          manifest: null,
          payload: null,
          schemaVersion: 2,
        };
      }
      return {
        status: "ready",
        reason: null,
        manifestUrl: v2Asset.url,
        manifest: null,
        payload,
        envelope,
        schemaVersion: 2,
      };
    } catch {
      return {
        status: "invalid",
        reason: "We couldn't verify this update. Nothing was installed.",
        manifestUrl: v2Asset.url,
        manifest: null,
        payload: null,
        schemaVersion: 2,
      };
    }
  }

  if (compareOrionVersionsV1(currentVersion, "3.2.0") >= 0) {
    return {
      status: "missing",
      reason: "We couldn't verify this update. Nothing was installed.",
      manifestUrl: null,
      manifest: null,
      payload: null,
      schemaVersion: null,
    };
  }
  const manifestAsset = (release?.artifacts || []).find(
    (artifact) => artifact.name === ORION_RELEASE_INTEGRITY_MANIFEST_NAME_V1,
  );

  if (!manifestAsset) {
    return {
      status: "missing",
      reason: "This release does not publish Orion integrity metadata.",
      manifestUrl: null,
      manifest: null,
      payload: null,
      schemaVersion: 1,
    };
  }

  try {
    const response = await fetch(manifestAsset.url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      return {
        status: "invalid",
        reason: `Integrity manifest returned HTTP ${response.status}.`,
        manifestUrl: manifestAsset.url,
        manifest: null,
        payload: null,
        schemaVersion: 1,
      };
    }

    const manifest = resolveOrionReleaseIntegrityManifestV1(
      await response.json(),
      release,
    );

    if (!manifest) {
      return {
        status: "invalid",
        reason: "Release integrity metadata is invalid or belongs to another release.",
        manifestUrl: manifestAsset.url,
        manifest: null,
        payload: null,
        schemaVersion: 1,
      };
    }

    return {
      status: "ready",
      reason: null,
      manifestUrl: manifestAsset.url,
      manifest,
      payload: null,
      schemaVersion: 1,
    };
  } catch (error) {
    return {
      status: "invalid",
      reason: error?.message || "Unable to load release integrity metadata.",
      manifestUrl: manifestAsset.url,
      manifest: null,
      payload: null,
      schemaVersion: 1,
    };
  }
}

async function findCompatibleDesktopBridge(releases, channel, currentVersion, excludedTag) {
  for (const rawRelease of releases) {
    const truth = resolveOrionReleaseTruthV1([rawRelease], channel);
    const candidate = truth.desktop.release;
    if (!candidate || candidate.tag === excludedTag) continue;
    if (compareOrionVersionsV1(candidate.version, currentVersion) <= 0) continue;
    const integrity = await fetchReleaseIntegrity(candidate, currentVersion);
    if (integrity.status === "ready") return { truth, release: candidate, integrity };
  }
  return null;
}


function buildMobileInstallerIntegrity(release, apk, integrityResult) {
  if (!release || !apk) {
    return {
      ok: false,
      status: "unpublished",
      reason: "No Android installer is published in this channel yet.",
      expectedSize: null,
      expectedSha256: null,
      expectedSignerSha256: null,
    };
  }

  if (integrityResult.status !== "ready" || (!integrityResult.manifest && !integrityResult.payload)) {
    return {
      ok: false,
      status: integrityResult.status,
      reason: integrityResult.reason || "Release verification metadata is unavailable.",
      expectedSize: null,
      expectedSha256: null,
      expectedSignerSha256: null,
    };
  }

  const entry = integrityResult.schemaVersion === 2
    ? findOrionReleaseIntegrityArtifactV2(integrityResult.payload, apk.name, "android")
    : findOrionReleaseIntegrityArtifactV1(integrityResult.manifest, apk.name);

  if (!entry) {
    return {
      ok: false,
      status: "invalid",
      reason: `No integrity record exists for ${apk.name}.`,
      expectedSize: null,
      expectedSha256: null,
      expectedSignerSha256: null,
    };
  }

  if (apk.size !== null && apk.size !== entry.size) {
    return {
      ok: false,
      status: "invalid",
      reason: "The published APK size does not match Orion release metadata.",
      expectedSize: null,
      expectedSha256: null,
      expectedSignerSha256: null,
    };
  }

  if (!entry.signerSha256) {
    return {
      ok: false,
      status: "invalid",
      reason: "The published APK is missing Orion signing-identity metadata.",
      expectedSize: null,
      expectedSha256: null,
      expectedSignerSha256: null,
    };
  }

  return {
    ok: true,
    status: "ready",
    reason: null,
    expectedSize: entry.size,
    expectedSha256: entry.sha256,
    expectedSignerSha256: entry.signerSha256,
  };
}

export async function fetchOrionMobileDistributionStatus(channel = "stable") {
  const releaseTruth = await fetchOrionReleaseTruth(channel);
  const release = releaseTruth.mobile.release;
  const apk = releaseTruth.mobile.apk;

  if (!release || !apk) {
    return {
      releaseTruth,
      release,
      apk,
      notes: formatOrionReleaseNotes(release?.notes),
      installerReady: false,
      integrity: buildMobileInstallerIntegrity(release, apk, {
        status: "missing",
        reason: "No Android installer is published in this channel yet.",
        manifest: null,
      }),
    };
  }

  const integrityResult = await fetchReleaseIntegrity(release, release.version);
  const integrity = buildMobileInstallerIntegrity(release, apk, integrityResult);

  return {
    releaseTruth,
    release,
    apk,
    notes: formatOrionReleaseNotes(release.notes),
    installerReady: integrity.ok,
    integrity,
  };
}

function formatForArtifact(artifact) {
  return DESKTOP_FORMAT_BY_KIND[artifact?.kind] || null;
}

function decodeBase64Url(value) {
  const input = String(value || "").trim();
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padding = "=".repeat((4 - (normalized.length % 4)) % 4);
  try {
    if (typeof globalThis.atob === "function") {
      const binary = globalThis.atob(normalized + padding);
      return Uint8Array.from(binary, (character) => character.charCodeAt(0));
    }
    if (typeof Buffer !== "undefined") {
      return new Uint8Array(Buffer.from(normalized + padding, "base64"));
    }
  } catch {}
  return null;
}

// Separate signed sidecar manifest for Linux so orion-release-integrity-v2.json
// stays strictly Windows + Android compatible with every already-shipped client.
export function resolveLinuxSidecarEnvelope(raw, verifySignature, release = null) {
  if (!raw || typeof raw !== "object" || typeof verifySignature !== "function") return null;
  if (Number(raw.schemaVersion) !== 2 || raw.algorithm !== "Ed25519") return null;
  const keyId = String(raw.keyId || "").trim();
  const payloadBytes = decodeBase64Url(raw.payload);
  const signatureBytes = decodeBase64Url(raw.signature);
  if (!keyId || !payloadBytes || signatureBytes?.length !== 64) return null;
  if (!verifySignature(keyId, payloadBytes, signatureBytes)) return null;
  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(payloadBytes)); } catch { return null; }
  if (!payload || Number(payload.schemaVersion) !== 2) return null;
  const sequence = Number(payload.sequence);
  const tag = String(payload.tag || "").trim();
  const version = normalizeOrionVersionV1(payload.version);
  const minimumUpdaterVersion = normalizeOrionVersionV1(payload.minimumUpdaterVersion);
  const rolloutPercentage = Number(payload.rolloutPercentage);
  if (
    !Number.isSafeInteger(sequence) || sequence <= 0
    || !tag || !version || !["stable", "preview"].includes(String(payload.channel))
    || !Number.isFinite(Date.parse(String(payload.publishedAt || "")))
    || !minimumUpdaterVersion
    || !Number.isInteger(rolloutPercentage) || rolloutPercentage < 0 || rolloutPercentage > 100
    || !Array.isArray(payload.artifacts)
  ) return null;
  if (release && (release.tag !== tag || compareOrionVersionsV1(release.version, version) !== 0)) return null;
  const artifacts = [];
  const names = new Set();
  for (const item of payload.artifacts) {
    if (!item || typeof item !== "object") return null;
    const name = String(item.name || "").trim();
    const size = Number(item.size);
    const sha256 = String(item.sha256 || "").trim().toLowerCase();
    const signer = item.signerSha256 == null ? null : String(item.signerSha256).trim().toLowerCase();
    if (
      item.platform !== "linux"
      || item.productId !== "com.orion.musicplanet"
      || item.buildNumber !== null
      || !name || names.has(name)
      || !Number.isSafeInteger(size) || size <= 0
      || !/^[a-f0-9]{64}$/.test(sha256)
      || (signer !== null && !/^[a-f0-9]{64}$/.test(signer))
    ) return null;
    names.add(name);
    artifacts.push({ platform: "linux", name, size, sha256, productId: item.productId, buildNumber: null, signerSha256: signer });
  }
  return artifacts.length ? { ...payload, version, minimumUpdaterVersion, artifacts } : null;
}

async function fetchLinuxReleaseIntegrity(release, currentVersion = "0.0.0") {
  const asset = (release?.artifacts || []).find(
    (artifact) => artifact.name === ORION_LINUX_RELEASE_INTEGRITY_MANIFEST_NAME_V1,
  );
  if (!asset) {
    return { status: "missing", reason: "No Linux integrity manifest is published for this release.", manifestUrl: null, payload: null, envelope: null };
  }
  try {
    const response = await fetch(asset.url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error("Linux release verification is unavailable.");
    const envelope = await response.json();
    const payload = resolveLinuxSidecarEnvelope(envelope, verifyOrionReleaseSignatureV1, release);
    if (!payload) throw new Error("Linux release verification failed.");
    if (compareOrionVersionsV1(release.version, currentVersion) > 0 && !canOrionUpdaterInstallV2(payload, currentVersion)) {
      return { status: "incompatible", reason: "Install an earlier Orion update first.", manifestUrl: asset.url, payload: null, envelope: null };
    }
    return { status: "ready", reason: null, manifestUrl: asset.url, payload, envelope };
  } catch {
    return { status: "invalid", reason: "We couldn't verify this update. Nothing was installed.", manifestUrl: asset.url, payload: null, envelope: null };
  }
}

function buildIntegrityByFormat(release, integrityResult, linuxIntegrityResult = null) {
  const byFormat = {};

  for (const artifact of release?.artifacts || []) {
    const format = formatForArtifact(artifact);
    if (!format) continue;

    if (LINUX_FORMATS.has(format)) {
      const sidecar = linuxIntegrityResult;
      const entry = sidecar?.status === "ready"
        ? findOrionReleaseIntegrityArtifactV2(sidecar.payload, artifact.name, "linux")
        : null;
      if (!entry) {
        byFormat[format] = {
          ok: false,
          reason: sidecar?.reason || `No integrity record exists for ${artifact.name}.`,
        };
        continue;
      }
      if (artifact.size !== null && artifact.size !== entry.size) {
        byFormat[format] = {
          ok: false,
          reason: `Published size does not match the integrity record for ${artifact.name}.`,
        };
        continue;
      }
      byFormat[format] = {
        ok: true,
        reason: null,
        assetName: artifact.name,
        expectedSize: entry.size,
        expectedSha256: entry.sha256,
        expectedSignerSha256: entry.signerSha256,
        envelope: sidecar.envelope,
      };
      continue;
    }

    const platform = platformForFormat(format);
    const entry = integrityResult.schemaVersion === 2
      ? (platform ? findOrionReleaseIntegrityArtifactV2(integrityResult.payload, artifact.name, platform) : null)
      : findOrionReleaseIntegrityArtifactV1(integrityResult.manifest, artifact.name);

    if (!entry) {
      byFormat[format] = {
        ok: false,
        reason: integrityResult.reason || `No integrity record exists for ${artifact.name}.`,
      };
      continue;
    }

    if (artifact.size !== null && artifact.size !== entry.size) {
      byFormat[format] = {
        ok: false,
        reason: `Published size does not match the integrity record for ${artifact.name}.`,
      };
      continue;
    }

    if (format === "exe" && entry.signerSha256 !== ORION_WINDOWS_RELEASE_SIGNER_SHA256_V1) {
      byFormat[format] = {
        ok: false,
        reason: "We couldn't verify this update. Nothing was installed.",
      };
      continue;
    }

    byFormat[format] = {
      ok: true,
      reason: null,
      assetName: artifact.name,
      expectedSize: entry.size,
      expectedSha256: entry.sha256,
      expectedSignerSha256: entry.signerSha256,
    };
  }

  return byFormat;
}

export async function checkForUpdates(channel = "stable") {
  const requestedChannel = normalizeOrionReleaseChannelV1(channel);

  publishDesktopUpdateCheckEvent({
    phase: "checking",
    channel: requestedChannel,
    result: null,
    error: null,
  });

  try {
    const currentVersion = await getCurrentVersion();
    const updateTransaction = typeof window !== "undefined" && window.electron?.getUpdateTransaction
      ? await window.electron.getUpdateTransaction().catch(() => null)
      : null;
    const releases = await fetchGithubReleases();
    let releaseTruth = resolveOrionReleaseTruthV1(releases, requestedChannel);
    let data = releaseTruth.desktop.release;

    if (!data) {
      throw new Error(`No ${releaseTruth.channel} Desktop release found`);
    }

    await refreshProviderStatus(data);

    let integrityResult = await fetchReleaseIntegrity(data, currentVersion);
    if (integrityResult.status === "incompatible") {
      const bridge = await findCompatibleDesktopBridge(
        releases,
        requestedChannel,
        currentVersion,
        data.tag,
      );
      if (bridge) {
        releaseTruth = bridge.truth;
        data = bridge.release;
        integrityResult = bridge.integrity;
      }
    }

    const assets = {};
    const assetNames = {};

    for (const artifact of data.artifacts || []) {
      const format = formatForArtifact(artifact);
      if (!format) continue;
      assets[format] = artifact.url;
      assetNames[format] = artifact.name;
    }

    const linuxIntegrityResult = await fetchLinuxReleaseIntegrity(data, currentVersion);
    const integrity = {
      status: integrityResult.status,
      envelope: integrityResult.envelope || null,
      reason: integrityResult.reason,
      manifestUrl: integrityResult.manifestUrl,
      linuxManifestUrl: linuxIntegrityResult.manifestUrl,
      byFormat: buildIntegrityByFormat(data, integrityResult, linuxIntegrityResult),
    };

    const result = {
      latest: data.version || currentVersion,
      current: currentVersion,
      url: data.url,
      changelog: formatOrionReleaseNotes(data.notes),
      assets,
      assetNames,
      integrity,
      channel: releaseTruth.channel,
      releaseTruth,
      updateTransaction,
      hasUpdate: compareOrionVersionsV1(data.version, currentVersion) > 0,
    };

    publishDesktopUpdateCheckEvent({
      phase: "complete",
      channel: releaseTruth.channel,
      result,
      error: null,
    });

    return result;
  } catch (error) {
    publishDesktopUpdateCheckEvent({
      phase: "failed",
      channel: requestedChannel,
      result: null,
      error,
    });
    throw error;
  }
}
