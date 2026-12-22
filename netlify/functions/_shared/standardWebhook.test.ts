// Tests for standardWebhook.ts: Standard Webhooks signatures as Supabase Auth
// sends them on its HTTP hooks.
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isStandardWebhookValid } from "./standardWebhook.js";

const key = Buffer.from("test-secret-bytes-1234");
const secretSetting = `v1,whsec_${key.toString("base64")}`;
const id = "msg_1";
const timestamp = "1766400000";
const body = '{"user":{"email":"a@b.dk"}}';
/** A correct "v1,<base64>" signature for `text` with `secretKey`. */
const sign = (text: string, secretKey: Buffer = key) => `v1,${createHmac("sha256", secretKey).update(text).digest("base64")}`;
const valid = { secretSetting, id, timestamp, body, nowSeconds: 1766400010 };

describe("isStandardWebhookValid", () => {
  it("accepts a correct signature, also among several header entries and several secrets", () => {
    expect(isStandardWebhookValid({ ...valid, signatureHeader: sign(`${id}.${timestamp}.${body}`) })).toBe(true);
    expect(isStandardWebhookValid({ ...valid, signatureHeader: `v1,AAAA ${sign(`${id}.${timestamp}.${body}`)}` })).toBe(true);
    expect(
      isStandardWebhookValid({ ...valid, secretSetting: `v1,whsec_b3RoZXI=|${secretSetting}`, signatureHeader: sign(`${id}.${timestamp}.${body}`) }),
    ).toBe(true);
  });

  it("refuses a changed body, a wrong secret or missing headers", () => {
    expect(isStandardWebhookValid({ ...valid, body: body + " ", signatureHeader: sign(`${id}.${timestamp}.${body}`) })).toBe(false);
    expect(isStandardWebhookValid({ ...valid, signatureHeader: sign(`${id}.${timestamp}.${body}`, Buffer.from("other")) })).toBe(false);
    expect(isStandardWebhookValid({ ...valid, id: null, signatureHeader: sign(`${id}.${timestamp}.${body}`) })).toBe(false);
  });

  it("refuses a timestamp more than 5 minutes off (replay)", () => {
    expect(isStandardWebhookValid({ ...valid, nowSeconds: 1766400000 + 301, signatureHeader: sign(`${id}.${timestamp}.${body}`) })).toBe(false);
  });
});
