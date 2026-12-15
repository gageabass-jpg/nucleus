import { describe, expect, it } from "vitest";
import {
  REVIEW_LABEL_QUERY, gmailLabelQuery, activePackages, arrivalText, calendarDay, classifyUsps, cleanLabel, detectCarrier, isStale, maskTracking, mergeFinding,
  classifyFedex, classifyUps, mergeCarrier, mergeUsps, normalizeTracking, packageName, packagesByDay, parseFedexTracking,
  parseUpsTracking, parseUspsTracking, STATUS_TEXT, apiState, trackSource, trackingFromLinks, uspsV3r2Entry, type TrackedPackage,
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
    expect(p).toMatchObject({ status: "out", eta: "2026-12-12", etaSource: "usps", checkedAt: NOW });
    expect(p.uspsError).toBeUndefined();
  });
});

describe("UPS", () => {
  const ups = (pkgExtra: Record<string, unknown>) => ({ trackResponse: { shipment: [{ inquiryNumber: "1Z999AA10123456784", package: [pkgExtra] }] } });
  it("reads an answer on its way", () => {
    const u = parseUpsTracking(ups({
      currentStatus: { code: "I", description: "On the Way" },
      deliveryDate: [{ type: "SDD", date: "20261216" }],
      activity: [
        { location: { address: { city: "HODGKINS", stateProvince: "IL" } }, status: { type: "I", description: "Departed from Facility" }, date: "20261212", time: "040000" },
        { location: { address: { city: "LOUISVILLE", stateProvince: "KY" } }, status: { type: "M", description: "Shipper created a label" }, date: "20261210", time: "120000" },
      ],
    }));
    expect(u).toEqual({ status: "transit", eta: "2026-12-16", statusLine: "On The Way · Hodgkins, IL" });
  });
  it("prefers a rescheduled date and reads a delivery", () => {
    expect(parseUpsTracking(ups({ deliveryDate: [{ type: "SDD", date: "20261216" }, { type: "RDD", date: "20261217" }], activity: [{ status: { type: "I", description: "Delay" } }] })).eta).toBe("2026-12-17");
    const d = parseUpsTracking(ups({
      currentStatus: { description: "Delivered" }, deliveryDate: [{ type: "DEL", date: "20261212" }],
      activity: [{ location: { address: { city: "ATLANTA", stateProvince: "GA" } }, status: { type: "D", description: "Delivered" }, date: "20261212", time: "143500" }],
    }));
    expect(d).toEqual({ status: "delivered", deliveredOn: "2026-12-12", statusLine: "Delivered · Atlanta, GA" });
  });
  it("classifies", () => {
    expect(classifyUps("Out For Delivery Today", "I")).toBe("out");
    expect(classifyUps("Shipper created a label", "M")).toBe("shipped");
    expect(classifyUps("Delivery Attempted", "X")).toBe("exception");
  });
  it("throws when UPS has no package", () => {
    expect(() => parseUpsTracking({ trackResponse: { shipment: [{ warnings: [{ message: "Tracking Information Not Found" }] }] } })).toThrow("Tracking Information Not Found");
  });
});

describe("FedEx", () => {
  const fx = (r: Record<string, unknown>) => ({ output: { completeTrackResults: [{ trackingNumber: "123456789012", trackResults: [r] }] } });
  it("reads an answer on its way", () => {
    const u = parseFedexTracking(fx({
      latestStatusDetail: { code: "IT", derivedCode: "IT", statusByLocale: "In transit", scanLocation: { city: "MEMPHIS", stateOrProvinceCode: "TN" } },
      dateAndTimes: [{ type: "ESTIMATED_DELIVERY", dateTime: "2026-12-15T00:00:00-06:00" }, { type: "SHIP", dateTime: "2026-12-11T00:00:00-06:00" }],
    }));
    expect(u).toEqual({ status: "transit", eta: "2026-12-15", statusLine: "In Transit · Memphis, TN" });
  });
  it("falls back to the delivery window and reads a delivery", () => {
    expect(parseFedexTracking(fx({ latestStatusDetail: { code: "OD", description: "On FedEx vehicle for delivery" }, estimatedDeliveryTimeWindow: { window: { ends: "2026-12-13T20:00:00-05:00" } } }))).toMatchObject({ status: "out", eta: "2026-12-13" });
    expect(parseFedexTracking(fx({ latestStatusDetail: { code: "DL", statusByLocale: "Delivered" }, dateAndTimes: [{ type: "ACTUAL_DELIVERY", dateTime: "2026-12-12T14:02:00-05:00" }] })))
      .toEqual({ status: "delivered", deliveredOn: "2026-12-12", statusLine: "Delivered" });
  });
  it("classifies and reports an unknown number", () => {
    expect(classifyFedex("DE", "Delivery exception")).toBe("exception");
    expect(classifyFedex("OC", "Label created")).toBe("shipped");
    expect(() => parseFedexTracking(fx({ error: { code: "TRACKING.TRACKINGNUMBER.NOTFOUND", message: "x" } }))).toThrow("FedEx doesn't know this number yet");
  });
});

describe("carriers", () => {
  it("maps a carrier to its API", () => {
    expect(trackSource({ carrier: "USPS" })).toBe("usps");
    expect(trackSource({ carrier: "UPS" })).toBe("ups");
    expect(trackSource({ carrier: "FedEx" })).toBe("fedex");
    expect(trackSource({ carrier: "Amazon" })).toBeNull();
  });
  it("keeps a UPS date over an email's, and drops the old USPS fields", () => {
    const p = mergeCarrier(pkg({ carrier: "UPS", uspsCheckedAt: 1, uspsError: "x", checkError: "y" }), { status: "transit", eta: "2026-12-16" }, "ups", NOW);
    expect(p).toMatchObject({ eta: "2026-12-16", etaSource: "ups", checkedAt: NOW });
    expect(p.uspsCheckedAt).toBeUndefined();
    expect(p.checkError).toBeUndefined();
    expect(mergeFinding(p, { tracking: p.tracking, status: "transit", eta: "2026-12-20" }, NOW).eta).toBe("2026-12-16");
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

describe("the review label", () => {
  it("searches Gmail by the label's search name", () => {
    expect(REVIEW_LABEL_QUERY).toBe("label:nucleus-package-review");
    expect(gmailLabelQuery(" Mail/USPS Digest ")).toBe("label:mail-usps-digest");
  });
});

describe("uspsV3r2Entry", () => {
  const N = "9400111200008841220745";
  const rec = { trackingNumber: N, status: "In Transit", trackingEvents: [] };
  it("takes the one entry of an array answer", () => {
    expect(uspsV3r2Entry([rec], N)).toBe(rec);
  });
  it("finds the list inside an object answer, and the record one level down", () => {
    const inner = { status: "Delivered", trackingEvents: [] };
    expect(uspsV3r2Entry({ trackingResults: [{ trackingNumber: N, trackingResponse: inner }] }, N)).toBe(inner);
  });
  it("takes a bare record", () => {
    expect(uspsV3r2Entry(rec, N)).toBe(rec);
  });
  it("picks this number's entry from several", () => {
    const other = { trackingNumber: "9200000000000000000001", status: "x" };
    expect(uspsV3r2Entry([other, rec], N)).toBe(rec);
  });
  it("reports USPS's error for the number", () => {
    expect(() => uspsV3r2Entry([{ trackingNumber: N, error: { message: "Label not found" } }], N)).toThrow("USPS: Label not found");
    expect(() => uspsV3r2Entry([], N)).toThrow(/no entry/);
  });
  it("reads a 3.2 record with the v3 parser", () => {
    const r = parseUspsTracking(uspsV3r2Entry([{ trackingNumber: N, status: "Delivered", statusCategory: "Delivered",
      trackingEvents: [{ eventType: "DELIVERED", eventTimestamp: "2026-12-14T10:00:00", eventCity: "MORGANTOWN", eventState: "WV" }] }], N));
    expect(r.status).toBe("delivered");
    expect(r.deliveredOn).toBe("2026-12-14");
  });
});


describe("trackingFromLinks", () => {
  it("finds a number that is only in a track link, through a store's redirect", () => {
    const inner = "https://tools.usps.com/go/TrackConfirmAction?tLabels=9400150899561550370000";
    const html = `<a href="https://www.ebay.com/rover/0/0/0?mpre=${encodeURIComponent(inner)}&amp;x=1">Track package</a>`;
    expect(trackingFromLinks(html)).toEqual(["9400150899561550370000"]);
  });
  it("reads UPS numbers and leaves links that aren't tracking alone", () => {
    const html = `<a href='https://www.ups.com/track?tracknum=1Z999AA10123456784'>x</a>
      <a href="https://www.ebay.com/itm/123456789012">item</a><a href="https://www.ebay.com/track?ref=abc">no number</a>`;
    expect(trackingFromLinks(html)).toEqual(["1Z999AA10123456784"]);
  });
  it("doesn't take an eBay item number from a link eBay tagged with _trksid", () => {
    const html = `<a href="https://www.ebay.com/itm/406123456789?_trksid=p4429486.m3561.l161211&amp;_trkparms=parentrq%3A1234567890ab">Nike Calm Mule</a>`;
    expect(trackingFromLinks(html)).toEqual([]);
  });
  it("takes the tracking number, not the item or order number, from eBay's tracking page link", () => {
    const html = `<a href="https://www.ebay.com/ship/trk/tracking-details?itemid=406123456789&amp;transid=1234567890123&amp;tracking_number=794612345678&amp;carrier=FedEx">Track</a>`;
    expect(trackingFromLinks(html)).toEqual(["794612345678"]);
  });
  it("gives each number once", () => {
    const a = `<a href="https://x.com/track/9200190424040717290000">a</a>`;
    expect(trackingFromLinks(a + a)).toEqual(["9200190424040717290000"]);
  });
});

describe("shippedOn", () => {
  it("keeps the earliest day an email says it shipped", () => {
    let p = mergeFinding(undefined, { tracking: "9400111200008841220745", status: "shipped", shippedOn: "2026-12-10" }, NOW);
    expect(p.shippedOn).toBe("2026-12-10");
    p = mergeFinding(p, { tracking: p.tracking, status: "transit", shippedOn: "2026-12-11" }, NOW + 1);
    expect(p.shippedOn).toBe("2026-12-10");
    p = mergeFinding(p, { tracking: p.tracking, status: "transit", shippedOn: "2026-12-09" }, NOW + 2);
    expect(p.shippedOn).toBe("2026-12-09");
    expect(mergeFinding(p, { tracking: p.tracking, shippedOn: "2026-02-30" }, NOW + 3).shippedOn).toBe("2026-12-09");
  });
  it("names every status in the words stores use", () => {
    expect(STATUS_TEXT.shipped).toBe("Label created");
    expect(STATUS_TEXT.out).toBe("Out for delivery");
  });
});

describe("apiState", () => {
  it("reads the carrier check", () => {
    expect(apiState(pkg({ checkedAt: NOW }))).toBe("ok");
    expect(apiState(pkg({ checkedAt: NOW, checkError: "USPS error 403" }))).toBe("failed");
    expect(apiState(pkg({ carrier: "FedEx", checkedAt: NOW, checkError: "FedEx doesn't know this number yet" }))).toBe("unknown");
    expect(apiState(pkg({ checkError: "USPS answered with no entry for this number" }))).toBe("unknown");
    expect(apiState(pkg({}))).toBe("unknown");
    expect(apiState(pkg({ carrier: "Amazon" }))).toBe("none");
  });
});

import { carrierFitsShape, shownAsTracking } from "../../../shared/packages";

describe("item numbers are not tracking numbers", () => {
  it("drops eBay item ids and click-tracking from track links", () => {
    const html = `<a href="https://www.ebay.com/itm/356123456789?_trksid=p2060353.m2749&amp;trkparms=abc">View item</a>`;
    expect(trackingFromLinks(html)).toEqual([]);
  });
  it("keeps a real carrier number in a track link", () => {
    const html = `<a href="https://www.fedex.com/fedextrack/?trknbr=773912345678">Track</a>`;
    expect(trackingFromLinks(html)).toEqual(["773912345678"]);
  });
  it("needs a 12-digit number to be labelled as tracking", () => {
    expect(shownAsTracking("Item number: 356123456789\nShipped via FedEx", "356123456789")).toBe(false);
    expect(shownAsTracking("FedEx tracking number: 7739 1234 5678", "773912345678")).toBe(true);
    expect(shownAsTracking("Tracking numbers in this email's links: 773912345678\n\nYour order", "773912345678")).toBe(true);
  });
  it("lets numbers of a one-carrier shape through as they are", () => {
    expect(shownAsTracking("9400111899223397581234", "9400111899223397581234")).toBe(true);
    expect(shownAsTracking("1Z999AA10123456784", "1Z999AA10123456784")).toBe(true);
  });
  it("checks the named carrier against the shape", () => {
    expect(carrierFitsShape("FedEx", "773912345678")).toBe(true);
    expect(carrierFitsShape("FedEx", "1Z999AA10123456784")).toBe(false);
    expect(carrierFitsShape("UPS", "773912345678")).toBe(false);
  });
});
