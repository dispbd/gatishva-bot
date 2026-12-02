import { test } from "node:test";
import assert from "node:assert/strict";
import { findStreets, streetSpec, guardAllows, streetName, streetNamed, norm, roman } from "../src/streets.ts";
import { findKeys } from "../src/georgian.ts";
import { gazetteerSub, storedKeys, fromStoredKeys, subSpans, matchOutage } from "../src/match.ts";
import { gazetteerReadings, gazetteerReading } from "../src/candidates.ts";

const T = "თბილისი";
const found = (typed) => findStreets(typed, T).map((h) => h.street.ka);

test("a typed street is found in any script and any order", () => {
  const avenue = "ალექსანდრე ყაზბეგის გამზირი";
  // "gamziri" was taken for the surname and offered every avenue (2026-12-01).
  assert.deepEqual(found("Aleksandre Kazbegis gamziri"), [avenue]);
  assert.deepEqual(found("пр. Казбеги"), [avenue]);
  assert.deepEqual(found("Kazbegi ave"), [avenue]);
  assert.deepEqual(found("Tbilisi Kazbegi Avenue"), [avenue]);
  for (const typed of ["Казбеги", "Казбеги Александра", "ყაზბეგის"]) {
    assert.deepEqual(found(typed).sort(), [avenue, "ალექსანდრე ყაზბეგის ქუჩა"].sort(), typed);
  }
  // "улица" is said of any street: the avenue stays on offer, second.
  assert.deepEqual(found("ул. Казбеги"), ["ალექსანდრე ყაზბეგის ქუჩა", avenue]);
});

test("an initial picks the namesake", () => {
  assert.deepEqual(found("I. Skhirtladze Street"), ["ირინე სხირტლაძის ქუჩა"]);
  assert.ok(found("Схиртладзе").length >= 2);
});

test("a house number is not a lane's number", () => {
  const hits = found("Важа-Пшавела 45");
  assert.ok(hits.includes("ვაჟა-ფშაველას გამზირი"));
  assert.ok(!hits.some((k) => /\s[IVX]+\s/.test(k)), hits.join(", "));
  assert.deepEqual(found("Важа-Пшавела 3-й переулок"), ["ვაჟა-ფშაველას III შესახვევი"]);
});

test("words read alike across scripts and cases", () => {
  assert.equal(norm("ყაზბეგის"), norm("Kazbegi"));
  assert.equal(norm("Kazbegis"), norm("Казбеги"));
  assert.equal(norm("Александра"), norm("Aleksandre"));
  assert.equal(roman("III"), "3");
  assert.equal(roman("IV"), "4");
  assert.equal(roman("Ilia"), undefined);
});

test("the reader gets the street's own name in their language", () => {
  assert.equal(streetName("ალექსანდრე ყაზბეგის გამზირი", T, "ru"), "проспект Александра Казбеги");
  assert.equal(streetName("ალექსანდრე ყაზბეგის გამზირი", T, "ka"), "ალექსანდრე ყაზბეგის გამზირი");
  assert.equal(streetNamed("Alexander Kazbegi Avenue", T)?.ka, "ალექსანდრე ყაზბეგის გამზირი");
});

const allows = (ka, text) => {
  const { keys, guard } = streetSpec(ka, T);
  return findKeys(text, keys).some((sp) => !guard || guardAllows(text, sp, guard));
};

test("a notice about the namesake is not about this street", () => {
  const avenue = "ალექსანდრე ყაზბეგის გამზირი";
  assert.ok(allows(avenue, "ალ. ყაზბეგის გამზ. N 12"));
  assert.ok(allows(avenue, "ყაზბეგის 24"));
  assert.ok(!allows(avenue, "ყაზბეგის ქ. N 5"));
  assert.ok(!allows(avenue, "ყაზბეგის II ჩიხი"));
  assert.ok(!allows(avenue, "ყაზბეგის მე-2 შესახვევი"));
  assert.ok(allows("ალექსანდრე ყაზბეგის ქუჩა", "ყაზბეგის ქ. N 5"));
  assert.ok(!allows("ალექსანდრე ყაზბეგის ქუჩა", "ალ. ყაზბეგის გამზ. N 12"));

  const irine = "ირინე სხირტლაძის ქუჩა";
  assert.ok(allows(irine, "ი. სხირტლაძის ქ. 32"));
  assert.ok(allows(irine, "საბურთალო: სხირტლაძის ქ."));
  assert.ok(!allows(irine, "ს. სხირტლაძის ქ. 32"));
  assert.ok(!allows(irine, "სიმონ სხირტლაძის ქუჩა"));
});

test("a numbered lane is matched by its number", () => {
  const lane = "ვაჟა-ფშაველას III შესახვევი";
  assert.ok(allows(lane, "ვაჟა-ფშაველას III შეს."));
  assert.ok(allows(lane, "ვაჟა-ფშაველას მე-3 შესახვევი"));
  assert.ok(!allows(lane, "ვაჟა-ფშაველას II შეს."));
  assert.ok(!allows(lane, "ვაჟა-ფშაველას III ჩიხი"));
  assert.ok(!allows(lane, "ვაჟა-ფშაველას გამზ. 45"));
  assert.ok(allows("ვაჟა-ფშაველას გამზირი", "ფშაველას 45"));
  assert.ok(!allows("ვაჟა-ფშაველას გამზირი", "ვაჟა-ფშაველას III შეს."));
  // The genitive as written and the nominative: "წერეთლის" drops a vowel.
  assert.ok(allows("დავით აღმაშენებლის გამზირი", "აღმაშენებლის გამზ. 150"));
});

test("a gazetteer subscription keeps its guard through storage and matches by it", () => {
  const sub = gazetteerSub("улица Ирине Схиртладзе", "ირინე სხირტლაძის ქუჩა");
  const back = fromStoredKeys(storedKeys(sub));
  assert.deepEqual(back.guard, sub.guard);
  assert.deepEqual(back.keys, sub.keys);
  // Simon's and Irine's are two subscriptions, not one.
  assert.notEqual(storedKeys(sub), storedKeys(gazetteerSub("x", "სიმონ სხირტლაძის ქუჩა")));
  assert.equal(subSpans("ს. სხირტლაძის ქ. 32", sub).length, 0);

  const outage = (addresses) => ({
    key: "k", source: "telasi", utility: "power", city: T, title: "", text: addresses.join(", "), addresses,
  });
  const full = { id: 1, chatId: 7, ...sub };
  assert.equal(matchOutage(outage(["ს. სხირტლაძის ქ. 32"]), [full], () => ["power"]).size, 0);
  assert.equal(matchOutage(outage(["ი. სხირტლაძის ქ. 32"]), [full], () => ["power"]).size, 1);
});

test("typed readings become gazetteer streets; unknown ones stay as typed", () => {
  const qs = gazetteerReadings([{ city: T, street: "Казбеги" }]);
  assert.equal(qs.length, 2);
  assert.ok(qs.every((q) => q.canonical));
  assert.deepEqual(gazetteerReadings([{ city: T, street: "Нечтотакоевообще" }]), [{ city: T, street: "Нечтотакоевообще" }]);
  // A village's street is not looked up in the municipality's list.
  const village = { city: "ბორჯომი", place: "ბაკურიანი", street: "Гоголадзе" };
  assert.deepEqual(gazetteerReadings([village]), [village]);
  assert.equal(gazetteerReading({ city: T, street: "ალექსანდრე ყაზბეგის გამზირი" }).canonical, "ალექსანდრე ყაზბეგის გამზირი");
});

test("the log says what a subscription was found by", async () => {
  const { matchReason, streetSub, citySub } = await import("../src/match.ts");
  const o = { key: "k", source: "energo", utility: "power", city: T, title: "", text: "თბილისი/ლისი, ყაზბეგის გამზ. 12", addresses: [] };
  const sub = { id: 3, chatId: 7, ...streetSub("Казбеги") };
  assert.equal(matchReason(o, sub), 'found "ყაზბეგის"');
  assert.equal(matchReason(o, { id: 4, chatId: 7, ...citySub(T) }), "whole city subscription");
  assert.equal(matchReason(o, { id: 5, chatId: 7, ...streetSub("Политковская") }), "no reason found");
});
