import { test } from "node:test";
import assert from "node:assert/strict";
import { autoNaKafelku, autaBezKafelka } from "../../src/utils/przegladAuta.js";

const dzis = "2026-12-18";
const auta = [{ id: "v1", plate: "A" }, { id: "v2", plate: "B", archived: true }, { id: "v3", plate: "C" }, { id: "v4", plate: "D" }, { id: "v5", plate: "E" }];
const frachty = [
  { vehicleId: "v1", dataZaladunku: "2026-11-20", dataRozladunku: "2026-11-23" }, // 25 dni temu → kafelek
  { vehicleId: "v2", dataZaladunku: "2026-05-01", dataRozladunku: "2026-05-03" },
  { vehicleId: "v3", dataZaladunku: "2026-10-01", dataRozladunku: "2026-10-05" }, // 74 dni temu → pasek
];
const pauzy = [{ vehicleId: "v5", status: "baza", start: "2026-12-01", end: "2026-12-31" }];

test("kafelek: fracht rozładowany do 30 dni temu", () => {
  assert.equal(autoNaKafelku(auta[0], pauzy, frachty, dzis), true);
  assert.equal(autoNaKafelku(auta[2], pauzy, frachty, dzis), false);
});
test("kafelek: trwający wpis bazy wystarcza, nawet bez frachtu", () => {
  assert.equal(autoNaKafelku(auta[4], pauzy, frachty, dzis), true);
});
test("kafelek: auto bez żadnego frachtu go nie ma", () => {
  assert.equal(autoNaKafelku(auta[3], pauzy, frachty, dzis), false);
});
test("pasek: aktywne auta bez kafelka, archiwum pominięte", () => {
  assert.deepEqual(autaBezKafelka(auta, pauzy, frachty, dzis).map(v => v.id), ["v3", "v4"]);
});
test("pasek + kafelki = wszystkie aktywne auta", () => {
  const kafelki = auta.filter(v => autoNaKafelku(v, pauzy, frachty, dzis) && !v.archived).length;
  assert.equal(kafelki + autaBezKafelka(auta, pauzy, frachty, dzis).length, auta.filter(v => !v.archived).length);
});
