import { describe, expect, it } from "vitest";
import {
  dropInGuestKeyOf,
  forgetAllDropInGuests,
  forgetDropInGuest,
  isLostDropInFlow,
  readDropInGuest,
  rememberDropInGuest,
  type DropInGuest,
} from "./dropIn";

const guest: DropInGuest = { name: "Ida", email: "ida@example.dk", phone: "12345678", address: "Vej 1", licenseNo: "K1", idChecked: true };

describe("drop-in guest store (code review M22)", () => {
  it("keeps only a key in router state; the details come from memory", () => {
    const key = rememberDropInGuest(guest);
    const state = { dropInGuestKey: key };
    expect(JSON.stringify(state)).not.toContain("Ida");
    expect(dropInGuestKeyOf(state)).toBe(key);
    expect(readDropInGuest(state)).toEqual(guest);
    expect(isLostDropInFlow(state)).toBe(false);
  });

  it("reuses a given key, so going back and continuing updates the same entry", () => {
    const key = rememberDropInGuest(guest);
    expect(rememberDropInGuest({ ...guest, name: "Ida B" }, key)).toBe(key);
    expect(readDropInGuest({ dropInGuestKey: key })?.name).toBe("Ida B");
  });

  it("reports a flow as lost once its guest is forgotten", () => {
    const key = rememberDropInGuest(guest);
    forgetDropInGuest(key);
    expect(readDropInGuest({ dropInGuestKey: key })).toBeNull();
    expect(isLostDropInFlow({ dropInGuestKey: key })).toBe(true);
  });

  it("forgets everything on logout", () => {
    const key = rememberDropInGuest(guest);
    forgetAllDropInGuests();
    expect(isLostDropInFlow({ dropInGuestKey: key })).toBe(true);
  });

  it("isn't a drop-in flow at all without a key", () => {
    expect(readDropInGuest(null)).toBeNull();
    expect(isLostDropInFlow({})).toBe(false);
    expect(dropInGuestKeyOf({ dropInGuestKey: "" })).toBeNull();
  });
});
