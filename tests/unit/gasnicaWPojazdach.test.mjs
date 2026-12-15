import test from "node:test";
import assert from "node:assert/strict";
import { opisZRozpoznania, polaKartyZDokumentu, porownajZDokumentem, promptRozpoznania } from "../../src/utils/dowodRejestracyjny.js";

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
