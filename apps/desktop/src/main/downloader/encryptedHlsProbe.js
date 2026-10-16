const { transportDeclarations } = require("./hlsAudioAdmission");
const { createDecipheriv } = require("node:crypto");
const { inspectMediaProbe, isKnownVideoMagic } = require("./candidateValidation");

function attributes(line) {
  return Object.fromEntries([...line.matchAll(/([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g)]
    .map((match) => [match[1], match[2] ?? match[3]]));
}

function encryptionForChild(parent, manifest, child) {
  const lines = String(manifest).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const sequenceTag = lines.find((line) => line.startsWith("#EXT-X-MEDIA-SEQUENCE:"));
  const sequenceValue = sequenceTag ? sequenceTag.slice("#EXT-X-MEDIA-SEQUENCE:".length) : "0";
  if (!/^\d+$/.test(sequenceValue)) return { invalid: true };
  let sequence = BigInt(sequenceValue), key = null;
  for (const line of lines) {
    if (line.startsWith("#EXT-X-KEY:")) {
      const next = attributes(line);
      key = next.METHOD === "NONE" ? null : next;
    } else if (line.startsWith("#EXT-X-MAP:")) {
      const uri = attributes(line).URI;
      if (uri && new URL(uri, parent).href === child.url) return key && { ...key, sequence, initialization: true };
    } else if (!line.startsWith("#")) {
      if (new URL(line, parent).href === child.url) return key && { ...key, sequence };
      sequence += 1n;
    }
  }
  return null;
}

function hasAvSignature(body) {
  if (body.length >= 16 && isKnownVideoMagic(body)) return true;
  // Four coherent 188-byte packet headers establish MPEG-TS, including a
  // short leading prefix. Arbitrary decrypted binary is not video evidence.
  for (let offset = 0; offset < Math.min(188, body.length); offset += 1) {
    if (offset + 188 * 3 + 4 > body.length) break;
    let coherent = true;
    for (let packet = 0; packet < 4; packet += 1) {
      const at = offset + packet * 188;
      if (body[at] !== 0x47 || (body[at + 3] & 0x30) === 0) { coherent = false; break; }
    }
    if (coherent) return true;
  }
  return false;
}

const invalidMedia = () => ({ ok: false, code: "not_media",
  error: "The encrypted segment could not be identified as video media." });
const invalidEncryption = () => ({ ok: false, code: "invalid_hls_encryption",
  error: "The HLS encryption declaration could not be verified." });

async function inspectEncryptedHlsProbe(parent, manifest, child, response, fetchKey) {
  if (response.statusCode >= 400 || !Buffer.from(response.body || []).length) return null;
  const encryption = encryptionForChild(parent, manifest, child);
  if (!encryption) return null;
  if (encryption.invalid) return invalidEncryption();
  if (encryption.METHOD !== "AES-128" || (encryption.KEYFORMAT && encryption.KEYFORMAT !== "identity")) {
    return { ok: false, code: "drm", error: "This HLS stream uses unsupported encryption." };
  }
  const explicitIv = encryption.IV;
  if ((explicitIv && !/^0x[0-9a-f]{1,32}$/i.test(explicitIv)) ||
      (!explicitIv && encryption.initialization) || encryption.sequence >= (1n << 128n)) return invalidEncryption();
  let keyUrl;
  try {
    keyUrl = new URL(encryption.URI, parent);
    if (!encryption.URI || !["http:", "https:"].includes(keyUrl.protocol)) return invalidEncryption();
  } catch { return invalidEncryption(); }

  const ciphertext = Buffer.from(response.body).subarray(0, 4096);
  if (ciphertext.length < 16) return invalidMedia();
  // Use the same public-network, redirect and exact request-context guards as
  // the manifest/segment fetch. A seventeenth byte detects oversized keys.
  const keyResponse = await fetchKey(keyUrl.href);
  if (keyResponse.statusCode >= 400) {
    return { ...inspectMediaProbe(keyResponse), diagnostic: keyResponse.diagnostic };
  }
  if (keyResponse.statusCode !== 200 || Buffer.from(keyResponse.body || []).length !== 16) {
    return { ok: false, code: "invalid_hls_key", error: "The HLS key could not be verified.",
      diagnostic: keyResponse.diagnostic };
  }
  const material = Buffer.from(keyResponse.body);
  const iv = Buffer.from((explicitIv ? explicitIv.slice(2) : encryption.sequence.toString(16)).padStart(32, "0"), "hex");
  let plaintext;
  try {
    const decipher = createDecipheriv("aes-128-cbc", material, iv);
    // The sample is a prefix, not a complete padded segment.
    decipher.setAutoPadding(false);
    plaintext = decipher.update(ciphertext.subarray(0, ciphertext.length - ciphertext.length % 16));
    if (!hasAvSignature(plaintext)) return invalidMedia();
    return { ok: true, verified: true, mediaBytes: plaintext.length, declaredStreams: transportDeclarations(plaintext) };
  } finally {
    material.fill(0);
    iv.fill(0);
    plaintext?.fill(0);
  }
}

module.exports = { inspectEncryptedHlsProbe };
