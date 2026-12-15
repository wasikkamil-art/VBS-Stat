import test from "node:test";
import assert from "node:assert/strict";
import { opisZRozpoznania, polaKartyZDokumentu, porownajZDokumentem, promptRozpoznania } from "../../src/utils/dowodRejestracyjny.js";
import { gasniceNaKarte } from "../../src/utils/zadaniaAuta.js";
import { createRequire } from "node:module";
const { terminyDoMaila } = createRequire(import.meta.url)("../../functions/lib/terminyFloty.js");

const ZNANE = ["gasnica", "polisa", "inne"];
const karta = (waznyDo, v = {}, rodzaj = "gasnica") => { const d = { rodzaj, tytul: "Gaśnica", waznyDo }; const o = opisZRozpoznania({}, d, ZNANE); return { o, pola: polaKartyZDokumentu(v, o, d) }; };

test("Pojazdy: nabity miesiąc i rok z naklejki → ostatni dzień miesiąca na karcie auta", () => {
  const { o, pola } = karta("2027-05");
  assert.equal(o.expiryDate, "2027-05-31"); assert.match(o.notes, /tylko miesiąc i rok/);
  assert.deepEqual([pola[0].klucz, pola[0].wartosc, pola[0].domyslnie], ["gasnicaExpiry", "2027-05-31", true]);
});
test("Pojazdy: pełna data bez zmian, brak daty niczego nie wpisuje", () => {
  assert.equal(karta("2027-05-14").o.expiryDate, "2027-05-14"); assert.equal(karta("2027-05-14").o.notes, "");
  assert.deepEqual(karta(null).pola, []); assert.equal(karta("2027-13").o.expiryDate, "");
});
test("Pojazdy: starsza naklejka nie nadpisuje domyślnie późniejszego terminu", () => {
  assert.equal(karta("2026-05", { gasnicaExpiry: "2027-05-31" }).pola[0].domyslnie, false);
});
test("Pojazdy: sam miesiąc przyjmujemy tylko dla gaśnicy", () => {
  assert.equal(karta("2027-05", {}, "polisa").o.expiryDate, "");
  const f = (kind) => porownajZDokumentem({ plate: "A" }, { kind }, { waznyDo: "2027-05" }).pola.map(p => p.wartosc);
  assert.deepEqual(f("gasnica"), ["2027-05-31"]); assert.deepEqual(f("tachograf"), []);
});
test("polecenie dla AI mówi o nabitej dacie", () => assert.match(promptRozpoznania([{ id: "gasnica", label: "x" }]), /nabicie[\s\S]*YYYY-MM/));

// Dwie gaśnice w aucie (user, 15.12.2026)
const wybrane = (waznyDo, v) => karta(waznyDo, v).pola.filter(p => p.domyslnie && p.stan !== "zgodne").map(p => p.klucz);
test("dwie gaśnice: druga z tym samym terminem trafia w drugie pole, nie znika", () => {
  assert.deepEqual(wybrane("2027-12", {}), ["gasnicaExpiry"]);
  assert.deepEqual(wybrane("2027-12", { gasnicaExpiry: "2027-12-31" }), ["gasnica2Expiry"]);
  assert.deepEqual(wybrane("2027-11", { gasnicaExpiry: "2027-12-31" }), ["gasnica2Expiry"]);
});
test("dwie gaśnice: odnowienie zastępuje tę, która wygasa wcześniej", () => {
  const v = { gasnicaExpiry: "2027-12-31", gasnica2Expiry: "2027-11-30" };
  assert.deepEqual(wybrane("2028-11", v), ["gasnica2Expiry"]);
  assert.deepEqual(wybrane("2028-12", { ...v, gasnica2Expiry: "2028-11-30" }), ["gasnicaExpiry"]);
  assert.deepEqual(wybrane("2026-05", v), []); // stara naklejka niczego nie proponuje
});
test("checklista: dwa zdjęcia → oba pola, trzy → dwa najwcześniejsze, jedno → wolne pole", () => {
  const g = (...d) => d.map(waznaDo => ({ waznaDo }));
  assert.deepEqual(gasniceNaKarte({}, g("2027-12-31", "2027-11-30")), { gasnicaExpiry: "2027-12-31", gasnica2Expiry: "2027-11-30" });
  assert.deepEqual(gasniceNaKarte({}, g("2028-01-31", "2027-12-31", "2027-11-30")), { gasnicaExpiry: "2027-11-30", gasnica2Expiry: "2027-12-31" });
  assert.deepEqual(gasniceNaKarte({ gasnicaExpiry: "2027-12-31" }, g("2027-11-30")), { gasnica2Expiry: "2027-11-30" });
  assert.deepEqual(gasniceNaKarte({}, g("")), {});
});
test("mail Terminy: obie gaśnice", () => {
  const l = terminyDoMaila([{ id: "a", plate: "A", gasnicaExpiry: "2026-12-20", gasnica2Expiry: "2026-12-30" }], [], "2026-12-15");
  assert.deepEqual(l.map(t => t.nazwa), ["Gaśnica 1", "Gaśnica 2"]);
});
