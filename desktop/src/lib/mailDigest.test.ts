import { describe, expect, it } from "vitest";
import { isMailDelivered, isMailDigest, isOldMailDay, parseMailDigest } from "../../../shared/mailDigest";

// The text of an Informed Delivery digest as the scan sees it (HTML reduced to
// its words), cut down. Tracking numbers are made up.
const DIGEST = `Informed Delivery
COMING TO YOU SOON
Hi , Gage !
You have 4 mailpiece(s) and 2 inbound package(s) arriving soon.
Monday
14
December
2026
4
Mailpiece(s)
  MAIL
View Dashboard
Expected Today
4 item(s)
FROM: Capital One
Learn more about your mail ❯
FROM: Progressive
Learn more about your mail ❯
FROM: Capital One
Share via:
There is one or more mailpieces for which we do not currently have an image that is included in today's mail.
  PACKAGES
View Dashboard
Expected Today
0 item(s)
No packages are available to display.
Expected 1-2 Days
1 item(s)
FROM:
9200000000000000000001
Estimated Delivery on: Wednesday, Dec 16
Awaiting From Sender
1 item(s)
FROM: TikTok FBT TX3
9234000000000000000002`;

describe("parseMailDigest", () => {
  it("reads the day, the mail count and the named senders", () => {
    expect(parseMailDigest(DIGEST)).toEqual({
      date: "2026-12-14", count: 4, from: ["Capital One", "Progressive"], missingImages: true, packagesToday: 0,
    });
  });

  it("never takes a package's sender for a mail sender", () => {
    expect(parseMailDigest(DIGEST)?.from).not.toContain("TikTok FBT TX3");
  });

  it("reads the plain-text date line too", () => {
    expect(parseMailDigest("Today's Deliveries: 12/3/2026\n  MAIL\nExpected Today\n0 item(s)\n  PACKAGES")?.date).toBe("2026-12-03");
  });

  it("uses the email's day only when the text names none", () => {
    expect(parseMailDigest("  MAIL\nExpected Today\n2 item(s)\nFROM: City of Morgantown\n  PACKAGES", "2026-12-10"))
      .toMatchObject({ date: "2026-12-10", count: 2, from: ["City of Morgantown"], missingImages: false });
  });

  it("falls back to the summary line for the count", () => {
    expect(parseMailDigest("You have 3 mailpiece(s) and 0 inbound package(s) arriving soon.", "2026-12-10")?.count).toBe(3);
  });

  it("gives nothing for text that isn't a digest", () => {
    expect(parseMailDigest("Your order has shipped!", "2026-12-10")).toBeNull();
    expect(parseMailDigest("", "2026-12-10")).toBeNull();
    expect(parseMailDigest("You have 3 mailpiece(s)")).toBeNull(); // no day at all
  });
});

describe("isMailDigest", () => {
  it("knows a digest by its sender and subject", () => {
    expect(isMailDigest("USPS Informed Delivery <USPSInformeddelivery@email.informeddelivery.usps.com>", "Your Daily Digest for Mon, 12/14 is ready to view")).toBe(true);
    expect(isMailDigest("USPS <auto-reply@usps.com>", "USPS Tracking® Delivered")).toBe(false);
    expect(isMailDigest("someone@example.com", "My daily digest")).toBe(false);
  });
});

describe("isOldMailDay", () => {
  it("keeps 14 days", () => {
    expect(isOldMailDay("2026-12-01", "2026-12-14")).toBe(false);
    expect(isOldMailDay("2026-11-29", "2026-12-14")).toBe(true);
    expect(isOldMailDay("2026-12-15", "2026-12-14")).toBe(false);
  });
});

import { isMailpieceScan, needsScanRead, scannedSenders } from "../../../shared/mailDigest";

describe("envelope scans", () => {
  it("knows a mailpiece scan from a sender's ad", () => {
    expect(isMailpieceScan("4178450272-020.jpg")).toBe(true);
    expect(isMailpieceScan("content-17134.jpg")).toBe(false);
    expect(isMailpieceScan("logo.png")).toBe(false);
  });
  it("reads scans only when some pieces have no sender", () => {
    expect(needsScanRead({ date: "2026-12-14", count: 4, from: ["A"], missingImages: false })).toBe(true);
    expect(needsScanRead({ date: "2026-12-14", count: 1, from: ["A"], missingImages: false })).toBe(false);
  });
  it("keeps new names only, tidied", () => {
    expect(scannedSenders(["Capital One", null, "capital one", "  WVU   Medicine ", "unknown", "Chase"], ["Chase"]))
      .toEqual(["Capital One", "WVU Medicine"]);
  });
});

describe("isMailDelivered", () => {
  const ID = "USPS Informed Delivery <USPSInformeddelivery@email.informeddelivery.usps.com>";
  it("knows the delivery notice", () => {
    expect(isMailDelivered(ID, "Your Mail Was Delivered Thu, Dec 17")).toBe(true);
  });
  it("is not the digest, and not from anyone else", () => {
    expect(isMailDelivered(ID, "Your Daily Digest for Thu, 12/17 is ready to view")).toBe(false);
    expect(isMailDelivered("USPS Tracking <auto-reply@tracking.usps.com>", "USPS® Item Delivered, In/At Mailbox 9400")).toBe(false);
  });
});
