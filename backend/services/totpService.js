import crypto from "crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(str = "") {
  const clean = String(str || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(bytes = 20) {
  return base32Encode(crypto.randomBytes(bytes));
}

function hotp(secretBase32, counter, digits = 6) {
  const key = base32Decode(secretBase32);
  const msg = Buffer.alloc(8);
  const big = BigInt(counter);
  msg.writeBigUInt64BE(big, 0);

  const hmac = crypto.createHmac("sha1", key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const codeInt =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(codeInt % Math.pow(10, digits)).padStart(digits, "0");
}

/**
 * Generate a 6-digit RFC 6238 TOTP code for a given secret and timestamp.
 */
export function generateTotpCode(
  secretBase32,
  { timestampMs = Date.now(), stepSeconds = 30, digits = 6 } = {}
) {
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  return hotp(secretBase32, counter, digits);
}

/**
 * Verify a TOTP code allowing a +/- `window` step tolerance (default +/- 1 step = +/- 30s).
 */
export function verifyTotpCode(
  secretBase32,
  rawCode,
  { timestampMs = Date.now(), stepSeconds = 30, digits = 6, window = 1 } = {}
) {
  const code = String(rawCode || "").replace(/\s+/g, "");
  if (!secretBase32 || !/^\d{6,8}$/.test(code) || code.length !== digits) {
    return { valid: false, delta: null };
  }

  const baseCounter = Math.floor(timestampMs / 1000 / stepSeconds);
  const codeBuf = Buffer.from(code, "utf8");

  for (let delta = -window; delta <= window; delta++) {
    const candidate = hotp(secretBase32, baseCounter + delta, digits);
    const candBuf = Buffer.from(candidate, "utf8");
    if (candBuf.length === codeBuf.length && crypto.timingSafeEqual(candBuf, codeBuf)) {
      return { valid: true, delta };
    }
  }
  return { valid: false, delta: null };
}

export function buildOtpAuthUri({ secret, email, issuer = "AI NewsHub" }) {
  const label = encodeURIComponent(`${issuer}:${email}`);
  const iss = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${iss}&algorithm=SHA1&digits=6&period=30`;
}

/**
 * Build an offline deterministic SVG QR-style visual badge encoding the otpauth URI hash
 * (zero external QR image requests that could leak TOTP secrets to third parties).
 */
export function buildQrSvgDataUrl(otpAuthUri = "") {
  const digest = crypto.createHash("sha256").update(String(otpAuthUri)).digest();
  const size = 21;
  const cell = 8;
  const pad = 16;
  const total = size * cell + pad * 2;
  const rects = [];

  const isFinder = (r, c) =>
    (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      let dark = false;
      if (isFinder(r, c)) {
        const lr = r < 7 ? r : r - (size - 7);
        const lc = c < 7 ? c : c - (size - 7);
        dark =
          lr === 0 || lr === 6 || lc === 0 || lc === 6 ||
          (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4);
      } else {
        const bitIdx = (r * size + c) % (digest.length * 8);
        dark = ((digest[Math.floor(bitIdx / 8)] >> (bitIdx % 8)) & 1) === 1;
      }
      if (dark) {
        rects.push(`<rect x="${pad + c * cell}" y="${pad + r * cell}" width="${cell}" height="${cell}" fill="#0f172a"/>`);
      }
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="${total}" viewBox="0 0 ${total} ${total}"><rect width="${total}" height="${total}" fill="#ffffff"/>${rects.join("")}</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

export function hashBackupCode(rawCode) {
  const normalized = String(rawCode || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return crypto.createHash("sha256").update(`ainewshub-backup:${normalized}`).digest("hex");
}

/**
 * Generate single-use backup codes (plain shown once to user, SHA-256 hashes stored in MongoDB).
 */
export function generateBackupCodes(count = 8) {
  const plainCodes = [];
  const hashedCodes = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(4).toString("hex").toUpperCase();
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    plainCodes.push(formatted);
    hashedCodes.push({ hash: hashBackupCode(formatted), usedAt: null });
  }
  return { plainCodes, hashedCodes };
}

/**
 * Consume a single-use backup code from a user's hashed backupCodes array.
 * Marks `usedAt` so the same code can never be reused.
 */
export function consumeBackupCode(backupCodes = [], rawCode = "") {
  const clean = String(rawCode || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (clean.length < 6) return { valid: false, remaining: 0 };

  const targetHash = hashBackupCode(clean);
  const targetBuf = Buffer.from(targetHash, "utf8");
  let matchedIdx = -1;

  for (let i = 0; i < backupCodes.length; i++) {
    const entry = backupCodes[i];
    if (!entry || entry.usedAt || !entry.hash) continue;
    const entryBuf = Buffer.from(String(entry.hash), "utf8");
    if (entryBuf.length === targetBuf.length && crypto.timingSafeEqual(entryBuf, targetBuf)) {
      matchedIdx = i;
      break;
    }
  }

  if (matchedIdx === -1) {
    const remaining = backupCodes.filter(c => c && !c.usedAt).length;
    return { valid: false, remaining };
  }

  backupCodes[matchedIdx].usedAt = new Date();
  const remaining = backupCodes.filter(c => c && !c.usedAt).length;
  return { valid: true, matchedIndex: matchedIdx, remaining };
}

/**
 * Check whether TOTP 2FA is mandatory for a given user (optional REQUIRE_ADMIN_2FA=true setting).
 */
export function isTotpMandatoryForUser(user) {
  if (!user) return false;
  if (user.twoFactor?.enabled) return true;
  if (process.env.REQUIRE_ADMIN_2FA === "true" && user.role === "admin") {
    return true;
  }
  return false;
}
