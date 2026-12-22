// Verifies "Standard Webhooks" signatures (standardwebhooks.com), the scheme
// Supabase Auth signs its HTTP hooks with — used by
// supabase-auth-send-email.mts (2026-12-22). Separate from
// webhookSignature.ts, which checks 2hire's different X-Hub-Signature scheme.
//
// The scheme: the signed text is `${webhook-id}.${webhook-timestamp}.${body}`;
// the signature is HMAC-SHA256 of it, base64-encoded, with the secret's
// base64-decoded bytes as key. The webhook-signature header holds one or more
// space-separated "v1,<base64>" entries. The secret is given as
// "v1,whsec_<base64>" (Supabase) or "whsec_<base64>"; several secrets may be
// joined by "|" during a rotation. A timestamp more than 5 minutes off is
// refused, so a captured request can't be replayed later.
import { createHmac, timingSafeEqual } from "node:crypto";

/** How far webhook-timestamp may be from now, in seconds (the spec's recommended tolerance). */
const TOLERANCE_SECONDS = 5 * 60;

/** The base64 key part of each secret in `secretSetting` ("v1,whsec_…", "whsec_…", "|"-separated). */
function secretKeys(secretSetting: string): Buffer[] {
  return secretSetting
    .split("|")
    .map((secret) => secret.trim().replace(/^v1,/, "").replace(/^whsec_/, ""))
    .filter(Boolean)
    .map((base64) => Buffer.from(base64, "base64"))
    .filter((key) => key.length > 0);
}

/**
 * True if the request carries a valid signature from any of the secrets.
 * `body` must be the raw request text exactly as received; `nowSeconds` is
 * injectable for tests.
 */
export function isStandardWebhookValid(args: {
  secretSetting: string;
  id: string | null;
  timestamp: string | null;
  signatureHeader: string | null;
  body: string;
  nowSeconds?: number;
}): boolean {
  const { id, timestamp, signatureHeader, body } = args;
  if (!id || !timestamp || !signatureHeader) return false;
  const sentAt = Number(timestamp);
  if (!Number.isInteger(sentAt)) return false;
  const now = args.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - sentAt) > TOLERANCE_SECONDS) return false;

  const provided = signatureHeader
    .split(" ")
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith("v1,"))
    .map((entry) => Buffer.from(entry.slice(3), "base64"));

  return secretKeys(args.secretSetting).some((key) => {
    const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`, "utf8").digest();
    // timingSafeEqual throws on a length mismatch, so compare lengths first.
    return provided.some((signature) => signature.length === expected.length && timingSafeEqual(signature, expected));
  });
}
