import { describe, expect, it } from "vitest";
import {
  activePackages, arrivalText, calendarDay, classifyUsps, cleanLabel, detectCarrier, isStale, maskTracking, mergeFinding,
  mergeUsps, normalizeTracking, packageName, packagesByDay, parseUspsTracking, type TrackedPackage,
} from "../../../shared/packages";

const NOW = Date.UTC(2026, 11, 12, 15);
const pkg = (extra: Partial<TrackedPackage> = {}): TrackedPackage => ({
  id: "9400111200008841220745", tracking: "9400111200008841220745", carrier: "USPS", status: "transit",
  firstSeenAt: NOW, updatedAt: NOW, ...extra,
});

describe("normalizeTracking", () => {
  it("drops spaces and dashes and upper-cases", () => {
    expect(normalizeTracking("9400 1112 0000 8841 2207 45")).toBe("9400111200008841220745");
    expect(normalizeTracking("1z999aa1-0123456784")).toBe("1Z999AA10123456784");
  });
  it("refuses what can't be a tracking number", () => {
    expect(normalizeTracking("ORDER")).toBeNull();
    expect(normalizeTracking("12345")).toBeNull();
    expect(normalizeTracking("0000000000000")).toBeNull();
    expect(normalizeTracking(42)).toBeNull();
  });
});

describe("detectCarrier", () => {
  it("knows the common shapes", () => {
    expect(detectCarrier("9400111200008841220745")).toBe("USPS");
    expect(detectCarrier("EA123456789US")).toBe("USPS");
    expect(detectCarrier("1Z999AA10123456784")).toBe("UPS");
    expect(detectCarrier("TBA123456789012")).toBe("Amazon");
    expect(detectCarrier("123456789012")).toBe("FedEx");
    expect(detectCarrier("ABC12345XYZ99")).toBe("Other");
  });
});

describe("mergeFinding", () => {
  it("makes a new package from a finding", () => {
    const p = mergeFinding(undefined, { tracking: "9400 1112 0000 8841 2207 45", status: "shipped", eta: "2026-12-16", merchant: "Depop", owner: "G" }, NOW);
    expect(p).toMatchObject({ id: "9400111200008841220745", carrier: "USPS", status: "shipped", eta: "2026-12-16", etaSource: "email", merchant: "Depop", owner: "G" });
  });
  it("never moves a package backwards and never touches the label", () => {
    const out = pkg({ status: "out", label: "Daisy's gift", hidden: false });
    const p = mergeFinding(out, { tracking: out.tracking, status: "shipped", statusLine: "Label created" }, NOW + 1);
    expect(p.status).toBe("out");
    expect(p.label).toBe("Daisy's gift");
    expect(p.statusLine).toBeUndefined();
  });
  it("keeps the USPS date over an email's", () => {
    const p = mergeFinding(pkg({ eta: "2026-12-15", etaSource: "usps" }), { tracking: "9400111200008841220745", status: "transit", eta: "2026-12-18" }, NOW);
    expect(p.eta).toBe("2026-12-15");
  });
  it("records the delivery day", () => {
    const p = mergeFinding(pkg(), { tracking: "9400111200008841220745", status: "delivered", deliveredOn: "2026-12-12" }, NOW);
    expect(p).toMatchObject({ status: "delivered", deliveredOn: "2026-12-12" });
  });
});

describe("USPS", () => {
  it("reads a tracking answer", () => {
    const u = parseUspsTracking({
      statusCategory: "In Transit", status: "Arrived at USPS Regional Facility", expectedDeliveryDate: "2026-12-15",
      trackingEvents: [
        { eventType: "ARRIVED AT USPS REGIONAL FACILITY", eventCity: "CHARLESTON", eventState: "WV", eventTimestamp: "2026-12-12T06:35:00" },
        { eventType: "USPS IN POSSESSION OF ITEM", eventCity: "HENDERSON", eventState: "NV", eventTimestamp: "2026-12-09T16:46:00" },
      ],
    });
    expect(u).toEqual({ status: "transit", eta: "2026-12-15", statusLine: "Arrived At USPS Regional Facility · Charleston, WV" });
  });
  it("classifies the status words", () => {
    expect(classifyUsps("Out for Delivery")).toBe("out");
    expect(classifyUsps("Delivered, In/At Mailbox")).toBe("delivered");
    expect(classifyUsps("Expected Delivery by 9pm")).toBe("transit");
    expect(classifyUsps("Delivery Attempted - No Access")).toBe("exception");
  });
  it("lets USPS replace the email's date and clears an old error", () => {
    const p = mergeUsps(pkg({ eta: "2026-12-18", etaSource: "email", uspsError: "x" }), { status: "out", eta: "2026-12-12" }, NOW);
    expect(p).toMatchObject({ status: "out", eta: "2026-12-12", etaSource: "usps", uspsCheckedAt: NOW });
    expect(p.uspsError).toBeUndefined();
  });
});

describe("the calendar and the list", () => {
  it("puts a package on its due day, or the day it came, and hides hidden ones", () => {
    expect(calendarDay(pkg({ eta: "2026-12-16" }))).toBe("2026-12-16");
    expect(calendarDay(pkg({ status: "delivered", eta: "2026-12-16", deliveredOn: "2026-12-14" }))).toBe("2026-12-14");
    expect(calendarDay(pkg({ eta: "2026-12-16", hidden: true }))).toBeNull();
    expect(calendarDay(pkg())).toBeNull();
    const byDay = packagesByDay([pkg({ eta: "2026-12-16" }), pkg({ id: "b", tracking: "b", eta: "2026-12-16" })]);
    expect(byDay.get("2026-12-16")?.length).toBe(2);
  });
  it("names a package by its label first", () => {
    expect(packageName(pkg({ label: "Daisy's gift", merchant: "Amazon" }))).toBe("Daisy's gift");
    expect(packageName(pkg({ item: "Boots", merchant: "Depop" }))).toBe("Boots (Depop)");
    expect(packageName(pkg())).toBe("USPS package");
    expect(packageName(pkg({ carrier: "Other" }))).toBe("Package");
  });
  it("says when it comes", () => {
    const today = "2026-12-12";
    expect(arrivalText(pkg({ eta: "2026-12-12" }), today)).toBe("Arriving today");
    expect(arrivalText(pkg({ eta: "2026-12-13" }), today)).toBe("Arriving tomorrow");
    expect(arrivalText(pkg({ eta: "2026-12-16" }), today)).toBe("Due Wed, Dec 16");
    expect(arrivalText(pkg({ status: "out" }), today)).toBe("Out for delivery");
    expect(arrivalText(pkg({ status: "delivered", deliveredOn: today }), today)).toBe("Delivered today");
  });
  it("lists what's still coming, soonest first", () => {
    const today = "2026-12-12";
    const list = activePackages([
      pkg({ id: "late", eta: "2026-12-20" }), pkg({ id: "soon", eta: "2026-12-13" }), pkg({ id: "nodate" }),
      pkg({ id: "gone", hidden: true, eta: "2026-12-13" }), pkg({ id: "old", status: "delivered", deliveredOn: "2026-12-01" }),
    ], today);
    expect(list.map((p) => p.id)).toEqual(["soon", "late", "nodate"]);
  });
  it("forgets old packages", () => {
    expect(isStale(pkg({ status: "delivered", deliveredOn: "2026-11-20" }), "2026-12-12", NOW)).toBe(true);
    expect(isStale(pkg({ status: "delivered", deliveredOn: "2026-12-10" }), "2026-12-12", NOW)).toBe(false);
    expect(isStale(pkg({ eta: "2026-11-01" }), "2026-12-12", NOW)).toBe(true);
  });
  it("masks and cleans", () => {
    expect(maskTracking("9400111200008841220745")).toBe("•••• 0745");
    expect(cleanLabel("  Daisy's   gift  ")).toBe("Daisy's gift");
    expect(cleanLabel("x".repeat(60)).length).toBe(40);
  });
});
