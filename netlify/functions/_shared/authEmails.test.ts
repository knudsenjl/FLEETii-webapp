// Tests for authEmails.ts: which mails a Supabase Auth "Send Email" hook
// payload turns into, and the verify links in them.
import { describe, expect, it } from "vitest";
import { buildAuthEmails, verifyLink } from "./authEmails.js";

const supabaseUrl = "https://owbbihnbocuczbdogzxv.supabase.co";

describe("verifyLink", () => {
  it("puts the token hash in the token parameter, with type and redirect_to", () => {
    const link = new URL(verifyLink(supabaseUrl + "/", "abc123", "recovery", "https://dev.fleetii.dk/set-password"));
    expect(link.origin + link.pathname).toBe(`${supabaseUrl}/auth/v1/verify`);
    expect(link.searchParams.get("token")).toBe("abc123");
    expect(link.searchParams.get("type")).toBe("recovery");
    expect(link.searchParams.get("redirect_to")).toBe("https://dev.fleetii.dk/set-password");
  });
});

describe("buildAuthEmails", () => {
  it("sends one password-reset mail with a verify link", () => {
    const mails = buildAuthEmails(
      { user: { email: "a@mh3.dk" }, email_data: { email_action_type: "recovery", token_hash: "h1", redirect_to: "https://dev.fleetii.dk" } },
      supabaseUrl,
    );
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe("a@mh3.dk");
    expect(mails[0].subject).toBe("Skift adgangskode til FLEETii");
    expect(mails[0].html).toContain("token=h1");
    expect(mails[0].html).toContain("type=recovery");
    expect(mails[0].html).toContain("<strong>Brugernavn / e-mail:</strong> a@mh3.dk");
  });

  it("email change: token_hash to the new address, token_hash_new to the current one", () => {
    const mails = buildAuthEmails(
      { user: { email: "old@mh3.dk", new_email: "new@mh3.dk" }, email_data: { email_action_type: "email_change", token_hash: "hNew", token_hash_new: "hOld" } },
      supabaseUrl,
    );
    expect(mails.map((m) => m.to)).toEqual(["new@mh3.dk", "old@mh3.dk"]);
    expect(mails[0].html).toContain("token=hNew");
    expect(mails[1].html).toContain("token=hOld");
  });

  it("sends a code for reauthentication, and a notice for notifications", () => {
    const [code] = buildAuthEmails({ user: { email: "a@mh3.dk" }, email_data: { email_action_type: "reauthentication", token: "123456" } }, supabaseUrl);
    expect(code.html).toContain("123456");
    const [notice] = buildAuthEmails({ user: { email: "a@mh3.dk" }, email_data: { email_action_type: "password_changed_notification" } }, supabaseUrl);
    expect(notice.html).toContain("Adgangskoden til din FLEETii-konto er blevet ændret.");
  });
});
