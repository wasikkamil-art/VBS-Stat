// Testy logiki liczb — uruchamiane wbudowanym `node --test`, bez nowych zależności.
import test from "node:test";
import assert from "node:assert/strict";
import { kosztEur, przeliczKwoty } from "../../src/utils/kosztEur.js";
import { buildRankingi } from "../../src/utils/rankingKierowcow.js";

test("kosztEur: kwota w euro jest prawdą, znak zostaje", () => {
  assert.equal(kosztEur({ amountEUR: 120.5 }), 120.5);
  assert.equal(kosztEur({ amountEUR: "120.5" }), 120.5);
  assert.equal(kosztEur({ amountEUR: -300 }), -300, "korekta ujemna zmniejsza koszt");
});

test("kosztEur: koszt tylko w złotych — bez kursu 0, z kursem przeliczenie", () => {
  assert.equal(kosztEur({ amountPLN: 427 }), 0);
  assert.equal(kosztEur({ amountPLN: 425, amountEUR: null }, 4.25), 100);
  assert.equal(kosztEur({ amountPLN: 427, amountEUR: 99 }, 4.27), 99, "zapisane euro wygrywa z kursem awaryjnym");
});

test("kosztEur: śmieci nie wywracają sumy", () => {
  for (const c of [null, undefined, {}, { amountEUR: "" }, { amountEUR: "abc" }, { amountEUR: NaN }]) assert.equal(kosztEur(c), 0);
});

test("przeliczKwoty: pochodna liczona kursem, bez kursu zostaje pusta", () => {
  assert.deepEqual(przeliczKwoty({ waluta: "PLN", amountPLN: "427", amountEUR: "" }, 4.27), { amountPLN: "427", amountEUR: "100.00" });
  assert.deepEqual(przeliczKwoty({ waluta: "EUR", amountPLN: "", amountEUR: "100" }, 4.27), { amountEUR: "100", amountPLN: "427.00" });
  assert.deepEqual(przeliczKwoty({ waluta: "PLN", amountPLN: "427", amountEUR: "55" }, null), { amountPLN: "427", amountEUR: "" });
  assert.deepEqual(przeliczKwoty({ waluta: "PLN", amountPLN: "", amountEUR: "" }, 4.27), { amountPLN: "", amountEUR: "" });
});

test("Ranking liczy koszty jak Rentowność: korekta ujemna odejmuje (W35)", () => {
  const vehicles = [{ id: "v1", plate: "AAA 1" }, { id: "v2", plate: "BBB 2" }];
  const costs = [
    { vehicleId: "v1", date: "2026-03-10", amountEUR: 1000, category: "paliwo" },
    { vehicleId: "v1", date: "2026-03-20", amountEUR: -200, category: "inne" },
    { vehicleId: "v2", date: "2026-03-11", amountEUR: 500, category: "paliwo" },
  ];
  const frachty = [
    { vehicleId: "v1", dataZaladunku: "2026-03-05", cenaEur: "3000" },
    { vehicleId: "v2", dataZaladunku: "2026-03-06", cenaEur: "2000" },
  ];
  const operacyjne = [
    { vehicleId: "v1", year: 2026, month: 3, kmLicznik: 5000, paliwoL: 1400, dni: 20 },
    { vehicleId: "v2", year: 2026, month: 3, kmLicznik: 4000, paliwoL: 1100, dni: 18 },
  ];
  const wynik = buildRankingi({ frachty, costs, operacyjne, vehicles, rok: 2026, mFrom: 3, mTo: 3, bezKosztow: false });
  const tekst = JSON.stringify(wynik);
  // 1000 − 200 = 800. Przed poprawką było 1200 (wartość bezwzględna korekty).
  const liczby = [];
  JSON.stringify(wynik, (k, v) => { if (typeof v === "number") liczby.push(v); return v; });
  assert.ok(liczby.includes(800), "koszt v1 = 800 po korekcie");
  assert.ok(!liczby.includes(1200), "nie ma już 1200 z wartości bezwzględnej");
  assert.ok(tekst.length > 0);
});
