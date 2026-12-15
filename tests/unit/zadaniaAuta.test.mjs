import { test } from "node:test";
import assert from "node:assert/strict";
import { przygotujZamkniecie, czyZadanieGasnic, dataZEtykiety, gasnicaZOdczytu, najblizszaGasnica, PODPOWIEDZI_ZADAN, ZADANIE_GASNICE } from "../../src/utils/zadaniaAuta.js";

const DZIS = "2026-12-15";

test("zamknięcie: komentarz trafia do zadania i do chronologii", () => {
  const { pola, wpis } = przygotujZamkniecie("a@b", { komentarz: "  wymieniono obie  " }, new Date("2026-12-15T10:00:00Z"));
  assert.equal(pola.status, "zrobione"); assert.equal(pola.zrobioneKomentarz, "wymieniono obie"); assert.equal(pola.zrobioneBy, "a@b");
  assert.equal(wpis.typ, "zrobione"); assert.equal(wpis.opis, "wymieniono obie"); assert.equal(pola.zrobioneAt, wpis.ts);
});

test("zamknięcie bez komentarza nie zostawia undefined (Firestore odrzuca cały zapis)", () => {
  const { pola, wpis } = przygotujZamkniecie("a@b", { gasnice: [{ waznaDo: "2027-05-31" }] });
  assert.ok(Object.values(pola).every(v => v !== undefined)); assert.deepEqual(pola.gasnice, [{ waznaDo: "2027-05-31", opis: "" }]); assert.equal(wpis.opis, "");
});

test("zamknięcie gaśnicy: w chronologii zostaje termin wpisany na kartę", () => {
  assert.equal(przygotujZamkniecie("a", { komentarz: "ok", terminGasnicy: "2027-05-31" }).wpis.opis, "ok · termin gaśnicy na karcie auta: 2027-05-31");
});

test("zadanie o gaśnicach rozpoznane po nazwie, z ogonkami i bez", () => {
  for (const t of [ZADANIE_GASNICE, "sprawdzenie terminu gasnic", "Gaśnica — przegląd"]) assert.equal(czyZadanieGasnic({ tytul: t }), true, t);
  assert.equal(czyZadanieGasnic({ tytul: "Zmiana opon" }), false); assert.equal(czyZadanieGasnic(null), false);
  assert.ok(PODPOWIEDZI_ZADAN.includes(ZADANIE_GASNICE));
});

test("data z etykiety: pełna, sam miesiąc, śmieci", () => {
  assert.equal(dataZEtykiety("2027-05-14"), "2027-05-14"); assert.equal(dataZEtykiety("2027-05"), "2027-05-31"); assert.equal(dataZEtykiety("2028-02"), "2028-02-29");
  for (const x of [null, "", "2027", "05.2027", "2027-13", "2027-02-30", "1999-01-01"]) assert.equal(dataZEtykiety(x), "", String(x));
});

test("odczyt: termin z etykiety, miesiąc i rok, po terminie", () => {
  let g = gasnicaZOdczytu({ czyGasnica: true, nastepnyPrzeglad: "2027-05", ostatniPrzeglad: "2026-05", typ: "GP-2x ABC", numer: "123" }, DZIS);
  assert.equal(g.waznaDo, "2027-05-31"); assert.equal(g.opis, "GP-2x ABC, nr 123"); assert.match(g.uwagi[0], /tylko miesiąc i rok/);
  g = gasnicaZOdczytu({ czyGasnica: true, nastepnyPrzeglad: "2026-10-01" }, DZIS);
  assert.equal(g.waznaDo, "2026-10-01"); assert.match(g.uwagi[0], /PO TERMINIE/);
});

test("odczyt: terminu nie wymyślamy", () => {
  let g = gasnicaZOdczytu({ czyGasnica: true, nastepnyPrzeglad: null, ostatniPrzeglad: "2026-05-10" }, DZIS);
  assert.equal(g.waznaDo, ""); assert.match(g.uwagi[0], /ostatniego przeglądu \(10\.05\.2026\)/);
  g = gasnicaZOdczytu({ czyGasnica: true, nastepnyPrzeglad: "2025-05-01", ostatniPrzeglad: "2026-05-01" }, DZIS);
  assert.equal(g.waznaDo, ""); assert.match(g.uwagi[0], /przed ostatnim/);
  g = gasnicaZOdczytu({ czyGasnica: false, nastepnyPrzeglad: "2027-01-01" }, DZIS); assert.equal(g.waznaDo, "");
  for (const x of [null, "x", {}]) { const r = gasnicaZOdczytu(x, DZIS); assert.equal(r.waznaDo, ""); assert.equal(r.uwagi.length, 1); }
});

test("kilka gaśnic: na kartę auta idzie najwcześniejszy termin", () => {
  assert.equal(najblizszaGasnica([{ waznaDo: "2027-09-30" }, { waznaDo: "2027-05-31" }, { waznaDo: "" }]), "2027-05-31"); assert.equal(najblizszaGasnica([]), "");
});
