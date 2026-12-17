import test from "node:test";
import assert from "node:assert/strict";
import { miesiaceRozliczone, stanMiesiaca, indeksRentownosci, rekordMiesiaca, sumaRoku, sumaKosztow, sredniaMiesieczna, cenaLitra, pozycjaKosztu, lataAplikacji } from "../../src/utils/rentownosc.js";
import { zakresRozliczony } from "../../src/utils/rankingKierowcow.js";

const k = (category, date, amountEUR, vehicleId = "a") => ({ category, date, amountEUR, vehicleId });
const TERAZ = new Date(2027, 0, 5);

test("rozliczony = wypłaty i paliwo; samo paliwo z kart albo sam leasing nie wystarcza", () => {
  const c = [k("paliwo", "2026-11-30", 100), k("wyplata", "2026-11-15", 50), k("paliwo", "2026-12-31", 100), k("leasing", "2026-12-15", 10)];
  assert.deepEqual([...miesiaceRozliczone(c)], ["2026-11"]);
  assert.deepEqual(zakresRozliczony(c, 2026), { mFrom: 11, mTo: 11 }, "Ranking używa tej samej reguły");
});

test("stan miesiąca", () => {
  assert.equal(stanMiesiaca(2027, 1, false, TERAZ), "przyszly");
  assert.equal(stanMiesiaca(2027, 0, true, TERAZ), "trwa");
  assert.equal(stanMiesiaca(2026, 11, false, TERAZ), "nierozliczony");
  assert.equal(stanMiesiaca(2026, 10, true, TERAZ), "zamkniety");
});

test("rok: frachty bez kosztów nie robią zysku, a zysk = frachty − koszty z tych samych miesięcy", () => {
  const fr = [{ vehicleId: "a", dataZaladunku: "2026-11-03", cenaEur: 1000.4 }, { vehicleId: "a", dataZaladunku: "2026-12-02", cenaEur: 700 }];
  const c = [k("paliwo", "2026-11-30", 300.3), k("wyplata", "2026-11-15", 900.3), k("paliwo", "2026-12-31", 200)];
  const ix = indeksRentownosci(fr, c), roz = miesiaceRozliczone(c);
  const s = sumaRoku((v, r, m) => rekordMiesiaca(ix, [], v, r, m), (r, m) => roz.has(`${r}-${String(m + 1).padStart(2, "0")}`), "a", 2026, TERAZ);
  assert.equal(s.frachty, 1700.4);
  assert.equal(s.frachtyZamkniete, 1000.4);
  assert.equal(Math.round(s.zysk * 100) / 100, -200.2, "bez zaokrąglania kategorii");
  assert.equal(s.bezKosztow, 1);
});

test("rekord: nieznana kategoria idzie do inne, stary wpis tylko gdy brak Kosztów", () => {
  const ix = indeksRentownosci([], [k("cos-nowego", "2026-01-10", 5)]);
  assert.deepEqual(rekordMiesiaca(ix, [{ vehicleId: "a", year: 2026, month: 0, frachty: 9, costs: { paliwo: 1 } }], "a", 2026, 0).costs, { inne: 5 });
  assert.equal(sumaKosztow(rekordMiesiaca(ix, [{ vehicleId: "a", year: 2026, month: 1, costs: { paliwo: 7 } }], "a", 2026, 1)), 7);
  assert.equal(rekordMiesiaca(ix, [], "a", 2026, 5), null);
});

test("średni zysk na miesiąc liczy też miesiące na minusie", () => {
  assert.deepEqual(sredniaMiesieczna([300, -100, 0, 0]), { srednia: 100, miesiecy: 2 });
  assert.equal(sredniaMiesieczna([0, 0]), null);
});

test("cena litra: wpisana albo koszt ÷ litry", () => {
  assert.equal(cenaLitra({ cenaPaliwa: 1.33, paliwoL: 10 }, 99), 1.33);
  assert.equal(cenaLitra({ paliwoL: 200 }, 360), 1.8);
  assert.equal(cenaLitra({ paliwoL: 0 }, 360), null);
  assert.equal(cenaLitra(undefined, 360), null);
});

test("Nego ma własną pozycję — w Kosztach siedzi w „oplaty” z notatką", () => {
  assert.equal(pozycjaKosztu({ category: "oplaty", note: "Import Total_26 2026-11 (Nego)" }), "nego");
  assert.equal(pozycjaKosztu({ category: "oplaty", note: "Import Total_26 2026-11 (E-Toll)" }), "etoll");
  assert.equal(pozycjaKosztu({ category: "oplaty" }), "etoll");
  assert.equal(pozycjaKosztu({ category: "wyplata", note: "nego" }), "wyplata");
});

test("lata do wyboru: od pierwszego roku danych, nowy rok dochodzi sam", () => {
  assert.deepEqual(lataAplikacji(TERAZ), [2024, 2025, 2026, 2027]);
});
