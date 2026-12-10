import test from "node:test";
import assert from "node:assert/strict";
import { kwota, godzinyNaMinuty, bruttoZGodzin } from "../../src/utils/wyplatyKierowcow.js";
import { sumaZlecen, zapiszZlecenia, zleceniaFrachtu } from "../../src/utils/zleceniaFrachtu.js";
import { vatOf, numOf, SKIP_PLATE, VAT } from "../../src/utils/fuelParsers.js";
import { sumByType } from "../../src/utils/czasPracy.js";

test("wypłaty: kwota — pusty wpis to pusty, nie zero", () => {
  assert.equal(kwota("4 706,92 zł"), 4706.92);
  assert.equal(kwota(""), "");
  assert.equal(kwota(null), "");
  assert.equal(kwota("abc"), "");
  assert.equal(kwota(-5), "", "ujemna kwota wypłaty nie przechodzi");
  assert.equal(kwota(0), 0);
});

test("wypłaty: godziny → minuty i brutto z godzin", () => {
  assert.equal(godzinyNaMinuty("20:30"), 1230);
  assert.equal(godzinyNaMinuty("20,5"), 1230);
  assert.equal(godzinyNaMinuty("20"), 1200);
  assert.equal(godzinyNaMinuty(""), "");
  assert.equal(godzinyNaMinuty("20:75"), "", "minuty powyżej 59 to błąd, nie liczba");
  assert.equal(bruttoZGodzin(1230, 31.4), 643.7);
});

test("zlecenia: fracht z dwoma zleceniami ma w cenaEur SUMĘ", () => {
  const f = zapiszZlecenia({ id: "x" }, [
    { nr: "A1", cenaEur: "1200", waluta: "EUR" },
    { nr: "B2", cenaEur: "800.50", waluta: "EUR" },
  ]);
  assert.equal(f.cenaEur, "2000.5");
  assert.equal(f.zlecenia.length, 2);
  assert.equal(f.nrZlecenia, "A1 + B2");
  assert.equal(sumaZlecen(zleceniaFrachtu(f)), 2000.5);
});

test("zlecenia: jedno zlecenie zostawia PUSTĄ tablicę (merge nie usuwa brakującego klucza)", () => {
  const f = zapiszZlecenia({ id: "x", zlecenia: [{ nr: "A" }, { nr: "B" }] }, [{ nr: "A1", cenaEur: "1200" }]);
  assert.deepEqual(f.zlecenia, []);
  assert.equal(f.cenaEur, "1200");
  assert.ok(!Object.values(f).includes(undefined), "żadnego undefined — Firestore odrzuca cały zapis");
});

test("paliwo: stawki VAT krajów z zasad i liczby z dwoma separatorami", () => {
  assert.equal(VAT.PL, 0.23); assert.equal(VAT.DE, 0.19); assert.equal(VAT.FR, 0.20);
  assert.equal(VAT.LU, 0.17); assert.equal(VAT.IT, 0.22);
  assert.equal(vatOf("DE", "on", "2026-05-05"), 0.19);
  assert.equal(numOf("1.234,56"), 1234.56);
  assert.equal(numOf("1,234.56"), 1234.56);
  assert.equal(numOf("376,66"), 376.66);
  assert.equal(numOf(""), null);
});

test("paliwo: karty okaziciela i obce rejestracje są pomijane", () => {
  for (const r of ["OKAZICIEL3", "TRUCK", "UNIVERSAL5570"]) assert.ok(SKIP_PLATE.test(r), r);
  assert.ok(!SKIP_PLATE.test("WGM0475M"));
});

test("czas pracy: suma aktywności przycina segmenty do okna", () => {
  const h = 3600000;
  const seg = [
    { type: "drive", startMs: 0, endMs: 4 * h },
    { type: "rest", startMs: 4 * h, endMs: 5 * h },
    { type: "drive", startMs: 5 * h, endMs: 9 * h },
  ];
  assert.deepEqual(sumByType(seg, 2 * h, 6 * h), { drive: 180, work: 0, avail: 0, rest: 60 });
});
