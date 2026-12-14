// Security rules tests for firestore.rules, run against the Firestore emulator:
//
//   npm run test:rules
//
// (which is `firebase emulators:exec --only firestore "node --test tests/"`).
// Each test starts from an empty database with one household: Gage (admin),
// Kaylene (partner) and Daisy (supporting), a partner invite code and a
// caregiver invite code.

import { readFileSync } from "node:fs";
import { after, before, beforeEach, describe, test } from "node:test";
import {
  assertFails, assertSucceeds, initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  arrayRemove, arrayUnion, collection, deleteDoc, deleteField, doc, getDoc, getDocs, setDoc, updateDoc,
} from "firebase/firestore";

const HH = "hh1";
const OTHER_HH = "hh2";
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "nucleus-rules-test",
    firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8") },
  });
});
after(async () => { await env?.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "households", HH), {
      memberUids: ["gage", "kaylene", "daisy"],
      memberNames: { gage: "Gage", kaylene: "Kaylene", daisy: "Daisy" },
      roles: { gage: "admin", kaylene: "partner", daisy: "supporting" },
      inviteCode: "PART22",
      createdBy: "gage",
    });
    await setDoc(doc(db, "households", OTHER_HH), {
      memberUids: ["other"], memberNames: { other: "Other" }, roles: { other: "admin" },
      inviteCode: "OTHR22", createdBy: "other",
    });
    await setDoc(doc(db, "households", HH, "state", "main"), { selfName: "Gage" });
    await setDoc(doc(db, "inviteCodes", "PART22"), { householdId: HH });
    await setDoc(doc(db, "inviteCodes", "CARE22"), { householdId: HH, role: "supporting" });
    await setDoc(doc(db, "inviteCodes", "OTHR22"), { householdId: OTHER_HH });
  });
});

const as = (uid) => env.authenticatedContext(uid).firestore();
const join = (uid, fields) => updateDoc(doc(as(uid), "households", HH), {
  memberUids: arrayUnion(uid),
  [`memberNames.${uid}`]: uid,
  ...fields,
});

describe("invite codes", () => {
  test("anyone signed in can look one up by its code", async () => {
    await assertSucceeds(getDoc(doc(as("stranger"), "inviteCodes", "PART22")));
  });
  test("nobody can list them", async () => {
    await assertFails(getDocs(collection(as("stranger"), "inviteCodes")));
    await assertFails(getDocs(collection(as("gage"), "inviteCodes")));
  });
  test("an admin or partner can mint a code for their household", async () => {
    await assertSucceeds(setDoc(doc(as("gage"), "inviteCodes", "NEW222"), { householdId: HH, role: "supporting" }));
    await assertSucceeds(setDoc(doc(as("kaylene"), "inviteCodes", "NEW223"), { householdId: HH, role: "contributing" }));
  });
  test("a stranger can't mint a code for someone else's household", async () => {
    await assertFails(setDoc(doc(as("stranger"), "inviteCodes", "NEW224"), { householdId: HH }));
  });
  test("no code grants admin", async () => {
    await assertFails(setDoc(doc(as("gage"), "inviteCodes", "NEW225"), { householdId: HH, role: "admin" }));
  });
});

describe("joining a household", () => {
  test("a valid partner code joins as partner", async () => {
    await assertSucceeds(join("newbie", { "roles.newbie": "partner", joinCode: "PART22" }));
  });
  test("a caregiver code joins as supporting", async () => {
    await assertSucceeds(join("carer", { "roles.carer": "supporting", joinCode: "CARE22" }));
  });
  test("no code, no entry", async () => {
    await assertFails(join("stranger", { "roles.stranger": "partner" }));
  });
  test("a made-up code is refused", async () => {
    await assertFails(join("stranger", { "roles.stranger": "partner", joinCode: "FAKE22" }));
  });
  test("a code for another household is refused", async () => {
    await assertFails(join("stranger", { "roles.stranger": "partner", joinCode: "OTHR22" }));
  });
  test("a joiner can't make themselves admin", async () => {
    await assertFails(join("stranger", { "roles.stranger": "admin", joinCode: "PART22" }));
  });
  test("a caregiver code can't be used to join as partner", async () => {
    await assertFails(join("carer", { "roles.carer": "partner", joinCode: "CARE22" }));
  });
  test("a joiner can't change anyone else's role", async () => {
    await assertFails(join("stranger", {
      "roles.stranger": "partner", "roles.kaylene": "supporting", joinCode: "PART22",
    }));
  });
  test("a joiner can't change other fields", async () => {
    await assertFails(join("stranger", {
      "roles.stranger": "partner", joinCode: "PART22", createdBy: "stranger",
    }));
  });
  test("a stranger still can't read the household or its schedule", async () => {
    await assertFails(getDoc(doc(as("stranger"), "households", HH)));
    await assertFails(getDoc(doc(as("stranger"), "households", HH, "state", "main")));
  });
});

describe("leaving and removing", () => {
  const leave = (who, target) => updateDoc(doc(as(who), "households", HH), {
    memberUids: arrayRemove(target),
    [`memberNames.${target}`]: deleteField(),
    [`roles.${target}`]: deleteField(),
  });
  test("a partner can leave", async () => {
    await assertSucceeds(leave("kaylene", "kaylene"));
  });
  test("a partner can't remove someone else", async () => {
    await assertFails(leave("kaylene", "gage"));
  });
  test("an admin can remove a member", async () => {
    await assertSucceeds(leave("gage", "kaylene"));
  });
  test("a partner can't promote themselves", async () => {
    await assertFails(updateDoc(doc(as("kaylene"), "households", HH), { "roles.kaylene": "admin" }));
  });
  test("a partner may change the household's name or time zone, nothing else", async () => {
    await assertSucceeds(updateDoc(doc(as("kaylene"), "households", HH), { name: "The Basses", timeZone: "America/Chicago" }));
    await assertFails(updateDoc(doc(as("kaylene"), "households", HH), { name: "x", inviteCode: "ZZZ999" }));
    await assertFails(updateDoc(doc(as("daisy"), "households", HH), { name: "x" }));
  });
  test("nobody deletes a household", async () => {
    const { deleteDoc } = await import("firebase/firestore");
    await assertFails(deleteDoc(doc(as("gage"), "households", HH)));
  });
});

describe("creating a household", () => {
  test("you can create one with yourself as admin", async () => {
    await assertSucceeds(setDoc(doc(as("newbie"), "households", "hh3"), {
      memberUids: ["newbie"], memberNames: { newbie: "Newbie" }, roles: { newbie: "admin" },
      inviteCode: "ABCD22", createdBy: "newbie",
    }));
  });
  test("you can't create one that includes someone else", async () => {
    await assertFails(setDoc(doc(as("newbie"), "households", "hh4"), {
      memberUids: ["newbie", "gage"], memberNames: {}, roles: { newbie: "admin", gage: "partner" },
      inviteCode: "ABCD23", createdBy: "newbie",
    }));
  });
});

describe("the schedule record", () => {
  test("admin and partner read and write it", async () => {
    await assertSucceeds(getDoc(doc(as("kaylene"), "households", HH, "state", "main")));
    await assertSucceeds(setDoc(doc(as("gage"), "households", HH, "state", "main"), { selfName: "Gage" }));
  });
  test("a caregiver can neither read nor write it", async () => {
    await assertFails(getDoc(doc(as("daisy"), "households", HH, "state", "main")));
    await assertFails(setDoc(doc(as("daisy"), "households", HH, "state", "main"), { selfName: "x" }));
    await assertFails(updateDoc(doc(as("daisy"), "households", HH, "state", "main"), { coverageRequests: [] }));
  });
});

describe("the caregiver view", () => {
  test("every member can read it", async () => {
    await assertSucceeds(getDoc(doc(as("daisy"), "households", HH, "caregiverView", "main")));
    await assertSucceeds(getDoc(doc(as("gage"), "households", HH, "caregiverView", "main")));
  });
  test("nobody writes it but the functions", async () => {
    await assertFails(setDoc(doc(as("daisy"), "households", HH, "caregiverView", "main"), { coverageRequests: [] }));
    await assertFails(setDoc(doc(as("gage"), "households", HH, "caregiverView", "main"), { coverageRequests: [] }));
  });
  test("a stranger can't read it", async () => {
    await assertFails(getDoc(doc(as("stranger"), "households", HH, "caregiverView", "main")));
  });
});

describe("linked inboxes (weekly email scan)", () => {
  const seed = () => env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "households", HH, "gmailLinks", "L1"), { email: "gage@gmail.com", ownerCode: "G", status: "active" });
    await setDoc(doc(db, "households", HH, "gmailSecrets", "L1"), { refreshToken: "1//secret", scope: "gmail.readonly" });
    await setDoc(doc(db, "gmailLinkRequests", "nonce1"), { householdId: HH, ownerCode: "K" });
  });

  test("admin and partner can see which inboxes are linked", async () => {
    await seed();
    await assertSucceeds(getDoc(doc(as("gage"), "households", HH, "gmailLinks", "L1")));
    await assertSucceeds(getDoc(doc(as("kaylene"), "households", HH, "gmailLinks", "L1")));
  });

  test("a caregiver and a stranger can't", async () => {
    await seed();
    await assertFails(getDoc(doc(as("daisy"), "households", HH, "gmailLinks", "L1")));
    await assertFails(getDoc(doc(as("stranger"), "households", HH, "gmailLinks", "L1")));
  });

  test("no one links or unlinks from a client: only the functions write it", async () => {
    await seed();
    await assertFails(setDoc(doc(as("gage"), "households", HH, "gmailLinks", "L2"), { email: "x@gmail.com", ownerCode: "G" }));
    await assertFails(updateDoc(doc(as("gage"), "households", HH, "gmailLinks", "L1"), { status: "active" }));
    await assertFails(deleteDoc(doc(as("gage"), "households", HH, "gmailLinks", "L1")));
  });

  test("the refresh tokens are unreadable and unwritable to everyone, admin included", async () => {
    await seed();
    for (const uid of ["gage", "kaylene", "daisy", "stranger"]) {
      await assertFails(getDoc(doc(as(uid), "households", HH, "gmailSecrets", "L1")));
      await assertFails(setDoc(doc(as(uid), "households", HH, "gmailSecrets", "L1"), { refreshToken: "mine" }));
    }
    await assertFails(getDocs(collection(as("gage"), "households", HH, "gmailSecrets")));
  });

  test("the one-time link codes are unreadable and unwritable to everyone", async () => {
    await seed();
    await assertFails(getDoc(doc(as("gage"), "gmailLinkRequests", "nonce1")));
    await assertFails(setDoc(doc(as("gage"), "gmailLinkRequests", "nonce2"), { householdId: HH, ownerCode: "G" }));
    await assertFails(getDocs(collection(as("gage"), "gmailLinkRequests")));
  });
});

describe("public shares", () => {
  const TOKEN = "tok1";
  const share = (ownerUid, extra = {}) => ({ v: 1, ownerUid, householdId: HH, householdName: "Home", days: [], ...extra });
  const seedShare = (data) => env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), "publicShares", TOKEN), data));
  const ref = (uid) => doc(as(uid), "publicShares", TOKEN);

  test("anyone can read a share by its token, signed in or not", async () => {
    await seedShare(share("gage"));
    await assertSucceeds(getDoc(doc(env.unauthenticatedContext().firestore(), "publicShares", TOKEN)));
  });

  test("an admin or partner publishes their household's share", async () => {
    await assertSucceeds(setDoc(ref("gage"), share("gage")));
    await assertSucceeds(setDoc(doc(as("kaylene"), "publicShares", "tok2"), share("kaylene")));
  });

  test("a caregiver, a stranger, or a wrong uid can't create one", async () => {
    await assertFails(setDoc(ref("daisy"), share("daisy")));                         // supporting
    await assertFails(setDoc(ref("stranger"), share("stranger")));                   // not a member
    await assertFails(setDoc(ref("kaylene"), share("gage")));                        // someone else's uid
    await assertFails(setDoc(ref("gage"), share("gage", { householdId: OTHER_HH }))); // not theirs
    await assertFails(setDoc(ref("gage"), { v: 1, ownerUid: "gage" }));              // names no household
  });

  test("a stranger can't overwrite or delete someone else's share", async () => {
    await seedShare(share("gage"));
    await assertFails(setDoc(ref("stranger"), share("stranger", { householdName: "Fake schedule" })));
    await assertFails(setDoc(ref("stranger"), share("stranger", { householdId: OTHER_HH })));
    await assertFails(setDoc(ref("other"), share("other", { householdId: OTHER_HH })));  // another household's admin
    await assertFails(deleteDoc(ref("stranger")));
    await assertFails(deleteDoc(ref("other")));
  });

  test("a caregiver can't overwrite or delete the share either", async () => {
    await seedShare(share("gage"));
    await assertFails(setDoc(ref("daisy"), share("daisy")));
    await assertFails(deleteDoc(ref("daisy")));
  });

  test("the partner republishes over the admin's share, and the admin over the partner's", async () => {
    await seedShare(share("gage"));
    await assertSucceeds(setDoc(ref("kaylene"), share("kaylene", { days: [{ date: "2026-10-09" }] })));
    await assertSucceeds(setDoc(ref("gage"), share("gage")));
  });

  test("the owner can update and delete; so can the household's admin and partner", async () => {
    await seedShare(share("kaylene"));
    await assertSucceeds(setDoc(ref("kaylene"), share("kaylene", { householdName: "Edited" })));
    await assertSucceeds(deleteDoc(ref("gage")));          // admin removes a partner-owned share
    await seedShare(share("gage"));
    await assertSucceeds(deleteDoc(ref("kaylene")));       // partner removes an admin-owned share
  });

  test("a share can't be moved to another household", async () => {
    await seedShare(share("gage"));
    await assertFails(setDoc(ref("gage"), share("gage", { householdId: OTHER_HH })));
  });

  test("the old owner keeps control after leaving the household", async () => {
    await seedShare(share("former", { householdId: HH }));
    await assertSucceeds(setDoc(ref("former"), share("former", { householdName: "Edited" })));
    await assertSucceeds(deleteDoc(ref("former")));
  });

  test("a share from before householdId was stamped can be republished by its owner", async () => {
    await seedShare({ v: 1, ownerUid: "gage", householdName: "Old" });
    await assertSucceeds(setDoc(ref("gage"), share("gage")));
  });
});

describe("household meta docs", () => {
  const meta = (uid, id) => doc(as(uid), "households", HH, "meta", id);
  beforeEach(() => env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "households", HH, "meta", "cadence"), { dueCycle: "2026-10-30" });
    await setDoc(doc(db, "households", HH, "meta", "piCommand"), { nonce: "n1", command: "scene" });
  }));

  test("admin and partner read and write the cadence flags", async () => {
    for (const uid of ["gage", "kaylene"]) {
      await assertSucceeds(getDoc(meta(uid, "cadence")));
      await assertSucceeds(setDoc(meta(uid, "cadence"), { ackCoverage: "2026-10-12" }, { merge: true }));
    }
  });

  test("a caregiver can't write any of them, the wall remote included", async () => {
    await assertFails(setDoc(meta("daisy", "cadence"), { ackCoverage: "x" }, { merge: true }));
    await assertFails(setDoc(meta("daisy", "piCommand"), { nonce: "n2", command: "reboot" }));
    await assertFails(setDoc(meta("daisy", "nowPlaying"), { title: "x" }));
    await assertFails(deleteDoc(meta("daisy", "piCommand")));
  });

  test("a caregiver doesn't read them either", async () => {
    await assertFails(getDoc(meta("daisy", "cadence")));
    await assertFails(getDoc(meta("daisy", "piCommand")));
  });

  test("the wall remote and now-playing are the functions' alone: no client writes them", async () => {
    for (const uid of ["gage", "kaylene"]) {
      await assertFails(setDoc(meta(uid, "piCommand"), { nonce: "n2", command: "reboot" }));
      await assertFails(setDoc(meta(uid, "nowPlaying"), { title: "x" }));
      await assertFails(setDoc(meta(uid, "anythingElse"), { x: 1 }));
    }
  });

  test("a stranger reads and writes nothing", async () => {
    await assertFails(getDoc(meta("stranger", "cadence")));
    await assertFails(setDoc(meta("stranger", "cadence"), { ackCoverage: "x" }, { merge: true }));
    await assertFails(setDoc(meta("other", "cadence"), { ackCoverage: "x" }, { merge: true }));  // another household's admin
  });
});

describe("the caregiver view", () => {
  const view = (uid) => doc(as(uid), "households", HH, "caregiverView", "main");
  beforeEach(() => env.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), "households", HH, "caregiverView", "main"), { coverageRequests: [{ id: "r1" }] })));

  test("every member reads it and nobody writes it", async () => {
    for (const uid of ["gage", "kaylene", "daisy"]) await assertSucceeds(getDoc(view(uid)));
    await assertFails(setDoc(view("gage"), { coverageRequests: [] }));
    await assertFails(getDoc(view("stranger")));
  });
});

describe("text alerts opt-in", () => {
  const optIn = (over = {}) => ({
    phone: "+13045551234",
    consent: true,
    types: { shifts: true, commute: true, app: false },
    consentText: "Text me Nucleus alerts…",
    consentAt: new Date(),
    status: "pending",
    updatedAt: new Date(),
    ...over,
  });
  test("a member can opt in their own number and read it back", async () => {
    await assertSucceeds(setDoc(doc(as("kaylene"), "households", HH, "smsOptIns", "kaylene"), optIn()));
    await assertSucceeds(getDoc(doc(as("kaylene"), "households", HH, "smsOptIns", "kaylene")));
  });
  test("nobody else reads or writes it, not even the admin", async () => {
    await assertSucceeds(setDoc(doc(as("kaylene"), "households", HH, "smsOptIns", "kaylene"), optIn()));
    await assertFails(getDoc(doc(as("gage"), "households", HH, "smsOptIns", "kaylene")));
    await assertFails(setDoc(doc(as("gage"), "households", HH, "smsOptIns", "kaylene"), optIn()));
  });
  test("a stranger can't opt in under a household they are not in", async () => {
    await assertFails(setDoc(doc(as("stranger"), "households", HH, "smsOptIns", "stranger"), optIn()));
  });
  test("the app can't mark a number verified", async () => {
    await assertFails(setDoc(doc(as("gage"), "households", HH, "smsOptIns", "gage"), optIn({ status: "verified" })));
  });
  test("a verified number can change its preferences but not its number", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "households", HH, "smsOptIns", "gage"), optIn({ status: "verified" }));
    });
    await assertSucceeds(updateDoc(doc(as("gage"), "households", HH, "smsOptIns", "gage"), { types: { shifts: false, commute: true, app: true } }));
    await assertFails(updateDoc(doc(as("gage"), "households", HH, "smsOptIns", "gage"), { phone: "+13045559999" }));
    await assertSucceeds(updateDoc(doc(as("gage"), "households", HH, "smsOptIns", "gage"), { status: "off", consent: false }));
  });
  test("pending needs consent; off does not", async () => {
    await assertFails(setDoc(doc(as("gage"), "households", HH, "smsOptIns", "gage"), optIn({ consent: false })));
    await assertSucceeds(setDoc(doc(as("gage"), "households", HH, "smsOptIns", "gage"), optIn({ consent: false, status: "off" })));
  });
  test("only a US mobile number in +1 form is taken", async () => {
    await assertFails(setDoc(doc(as("gage"), "households", HH, "smsOptIns", "gage"), optIn({ phone: "3045551234" })));
    await assertFails(setDoc(doc(as("gage"), "households", HH, "smsOptIns", "gage"), optIn({ phone: "+441234567890" })));
  });
  test("unknown fields are refused", async () => {
    await assertFails(setDoc(doc(as("gage"), "households", HH, "smsOptIns", "gage"), optIn({ verifiedAt: new Date() })));
  });
});

describe("calendar feeds (ICS Data)", () => {
  const feed = (extra = {}) => ({
    name: "Health calendar", url: "webcal://p01-caldav.icloud.com/published/2/abc", who: "G", kind: "appointments",
    createdAt: 1, ...extra,
  });
  const ref = (uid, id = "f1") => doc(as(uid), "households", HH, "icsFeeds", id);

  test("the admin can add, read, change and remove a feed", async () => {
    await assertSucceeds(setDoc(ref("gage"), feed()));
    await assertSucceeds(getDoc(ref("gage")));
    await assertSucceeds(updateDoc(ref("gage"), { name: "MyChart" }));
    await assertSucceeds(deleteDoc(ref("gage")));
  });
  test("the partner and the caregiver can't see or change feeds", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "households", HH, "icsFeeds", "f1"), feed());
    });
    for (const uid of ["kaylene", "daisy"]) {
      await assertFails(getDoc(ref(uid)));
      await assertFails(getDocs(collection(as(uid), "households", HH, "icsFeeds")));
      await assertFails(setDoc(ref(uid, "f2"), feed()));
      await assertFails(deleteDoc(ref(uid)));
    }
  });
  test("an outsider can't read another household's feeds", async () => {
    await assertFails(getDocs(collection(as("other"), "households", HH, "icsFeeds")));
  });
  test("bad shapes are refused", async () => {
    await assertFails(setDoc(ref("gage"), feed({ who: "someone" })));
    await assertFails(setDoc(ref("gage"), feed({ kind: "other" })));
    await assertFails(setDoc(ref("gage"), feed({ extra: true })));
    await assertFails(setDoc(ref("gage"), feed({ url: 5 })));
  });
});

describe("packages found in email", () => {
  const pkg = (extra = {}) => ({
    tracking: "9400111200008841220745", carrier: "USPS", status: "transit", eta: "2026-12-16",
    firstSeenAt: 1, updatedAt: 1, ...extra,
  });
  const ref = (uid, id = "9400111200008841220745") => doc(as(uid), "households", HH, "packages", id);
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "households", HH, "packages", "9400111200008841220745"), pkg());
    });
  });

  test("admin and partner can read, label, hide and remove a package", async () => {
    for (const uid of ["gage", "kaylene"]) {
      await assertSucceeds(getDoc(ref(uid)));
      await assertSucceeds(getDocs(collection(as(uid), "households", HH, "packages")));
      await assertSucceeds(updateDoc(ref(uid), { label: "Daisy's birthday gift" }));
      await assertSucceeds(updateDoc(ref(uid), { hidden: true }));
      await assertSucceeds(updateDoc(ref(uid), { label: deleteField() }));
    }
    await assertSucceeds(deleteDoc(ref("gage")));
  });
  test("only the label and hidden flag can change, and the label stays short", async () => {
    await assertFails(updateDoc(ref("gage"), { status: "delivered" }));
    await assertFails(updateDoc(ref("gage"), { eta: "2026-12-20" }));
    await assertFails(updateDoc(ref("gage"), { label: "x".repeat(41) }));
    await assertFails(updateDoc(ref("gage"), { label: 5 }));
    await assertFails(updateDoc(ref("gage"), { hidden: "yes" }));
  });
  test("no app creates a package", async () => {
    await assertFails(setDoc(ref("gage", "1Z999AA10123456784"), pkg({ tracking: "1Z999AA10123456784", carrier: "UPS" })));
  });
  test("the caregiver and outsiders can't see packages", async () => {
    for (const uid of ["daisy", "other"]) {
      await assertFails(getDoc(ref(uid)));
      await assertFails(getDocs(collection(as(uid), "households", HH, "packages")));
      await assertFails(updateDoc(ref(uid), { label: "mine" }));
      await assertFails(deleteDoc(ref(uid)));
    }
  });
});

describe("today's mail from USPS digests", () => {
  const day = { date: "2026-12-14", count: 4, from: ["Capital One"], missingImages: true, updatedAt: 1 };
  const ref = (uid, id = "2026-12-14") => doc(as(uid), "households", HH, "mail", id);
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "households", HH, "mail", "2026-12-14"), day);
    });
  });

  test("admin and partner can read it", async () => {
    for (const uid of ["gage", "kaylene"]) {
      await assertSucceeds(getDoc(ref(uid)));
      await assertSucceeds(getDocs(collection(as(uid), "households", HH, "mail")));
    }
  });
  test("no app writes or deletes it", async () => {
    await assertFails(setDoc(ref("gage", "2026-12-15"), day));
    await assertFails(updateDoc(ref("gage"), { count: 0 }));
    await assertFails(deleteDoc(ref("kaylene")));
  });
  test("the caregiver and outsiders can't see it", async () => {
    for (const uid of ["daisy", "other"]) {
      await assertFails(getDoc(ref(uid)));
      await assertFails(getDocs(collection(as(uid), "households", HH, "mail")));
    }
  });
});
