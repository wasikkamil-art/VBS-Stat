// Paliwo z kart → Koszty + arkusz: jedna suma ze wszystkich kart i żadnego liczenia podwójnie.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { planKosztowPaliwa, rekordyKosztow, brakujaceKarty, ostatniDzien } from "../../src/utils/kosztyPaliwa.js";
const { wpiszKoszt } = createRequire(import.meta.url)("../../functions/lib/arkuszKosztow.js");

const tx = (vehicleId, card, product, netEUR, liters) => ({ vehicleId, card, product, netEUR, liters });
const TXS = [tx("v1", "eurowag", "on", 100.1, 70), tx("v1", "e100", "on", 200.2, 140), tx("v1", "tankpool", "on", 50, 30), tx("v1", "e100", "adblue", 20, 25)];
const M = "2026-11";
const rek = (costs, txs = TXS) => rekordyKosztow(planKosztowPaliwa({ txs, costs, miesiac: M }), { miesiac: M, teraz: "t" });

test("sumuje wszystkie karty; diesel i AdBlue osobno, data = ostatni dzień miesiąca", () => {
  const [on, ab] = rek([]);
  assert.equal(on.amountEUR, 350.3); assert.equal(on.category, "paliwo"); assert.equal(on.liters, 240);
  assert.equal(ab.amountEUR, 20); assert.equal(ab.category, "inne"); assert.match(ab.note, /^AdBlue: 20,00 € · 25,00 L · 0,800 €\/L/);
  assert.equal(on.date, "2026-11-30"); assert.equal(ostatniDzien("2028-02"), "2028-02-29");
});

test("po zapisaniu drugi raz nie ma nic do dopisania", () => assert.deepEqual(rek(rek([])), []));

test("koszt z Excela liczy się jako wpisany, dopisuje się tylko brak", () => {
  const excel = [{ vehicleId: "v1", category: "paliwo", date: "2026-11-15", amountEUR: 300.3 }, { vehicleId: "v1", category: "inne", note: "AdBlue: 20 €", date: "2026-11-15", amountEUR: 20 }];
  const r = rek(excel);
  assert.equal(r.length, 1); assert.equal(r[0].amountEUR, 50); assert.equal(r[0].wKosztachPrzed, 300.3); assert.equal(r[0].liters, undefined);
});

test("AdBlue wpisany razem z dieslem → nic nie dopisuje, tylko „sprawdź”", () => {
  const p = planKosztowPaliwa({ txs: TXS, miesiac: M, costs: [{ vehicleId: "v1", category: "paliwo", date: "2026-11-30", amountEUR: 370.3 }] });
  assert.equal(p[0].stan, "sprawdz"); assert.deepEqual(p[0].doWpisania, []);
});

test("inny miesiąc, inne auto i zwykłe „inne” nie mylą się z paliwem", () => {
  const c = [{ vehicleId: "v1", category: "paliwo", date: "2026-10-31", amountEUR: 350.3 }, { vehicleId: "v3", category: "paliwo", date: "2026-11-30", amountEUR: 350.3 }, { vehicleId: "v1", category: "inne", note: "parking", date: "2026-11-30", amountEUR: 20 }];
  assert.equal(rek(c).length, 2);
});

test("ostrzega o karcie, której raportu nie ma", () =>
  assert.deepEqual(brakujaceKarty([tx("v1", "eurowag")], TXS), ["e100", "tankpool"]));

test("październik 2026: „Import Total_26” to też AdBlue, a BLIK poza kartami nie blokuje", () => {
  const imp = (category, amountEUR, note = "Import Total_26 2026-11") => ({ vehicleId: "v1", category, amountEUR, note, date: "2026-11-15" });
  const p = c => planKosztowPaliwa({ txs: TXS, costs: c, miesiac: M })[0];
  const blik = imp("paliwo", 296.39, "Import Total_26 2026-11 (BLIK, poza kartami)");
  assert.equal(p([imp("paliwo", 350.3), imp("inne", 31.1), blik]).stan, "wpisane");
  assert.equal(p([imp("paliwo", 350.3), imp("inne", 5)]).stan, "sprawdz");
  const [on] = rek([blik]); assert.equal(on.amountEUR, 350.3); assert.equal(on.wKosztachPrzed, 296.39);
});

// Arkusz w pamięci: jedna komórka, odczyt i zapis jak w Sheets API.
function arkusz({ tresc = "", wartosc = 0, notatka = "" }) {
  const s = { tresc, wartosc, notatka, zapisow: 0 };
  s.zadanie = async ({ url, method, data }) => {
    if (url.includes("B1%3AB400")) return { values: [["AUTO"], ["WGM 0475M"], ["Frachty"], ["Paliwo"], ["inne (dodaj komentarz)"]] };
    if (method === "PUT") { s.zapisow++; s.tresc = data.values[0][0]; s.wartosc = eval(s.tresc.slice(1).replace(/,/g, ".")); return {}; }
    if (method === "POST") { s.notatka = data.requests[0].updateCells.rows[0].values[0].note; return {}; }
    const u = s.tresc === "" ? undefined : String(s.tresc).startsWith("=") ? { formulaValue: s.tresc } : { numberValue: s.wartosc };
    return { sheets: [{ properties: { sheetId: 1 }, data: [{ rowData: [{ values: [{ userEnteredValue: u, effectiveValue: u && { numberValue: s.wartosc }, note: s.notatka }] }] }] }] };
  };
  return s;
}
const [ON, AB] = rek([]);
const wpisz = (a, koszt) => wpiszKoszt({ koszt, rejestracja: "WGM 0475M", zadanie: a.zadanie });

test("arkusz: pusta komórka Paliwo dostaje kwotę ze znakiem minus", async () => {
  const a = arkusz({}); const w = await wpisz(a, ON);
  assert.equal(w.komorka, "Total_26!M4"); assert.equal(a.wartosc, -350.3); assert.match(a.notatka, /Paliwo z kart/);
});
test("arkusz: wpisane ręcznie paliwo blokuje drugi wpis, komórka nietknięta", async () => {
  const a = arkusz({ tresc: -350.3, wartosc: -350.3 });
  await assert.rejects(wpisz(a, ON), /nie policzyć dwa razy/); assert.equal(a.zapisow, 0);
});
test("arkusz: AdBlue dopisuje się obok parkingu, ale nie drugi raz", async () => {
  const a = arkusz({ tresc: -10, wartosc: -10, notatka: "parking" });
  await wpisz(a, AB); assert.equal(a.wartosc, -30); assert.match(a.notatka, /parking\nFleetStat · AdBlue/);
  await assert.rejects(wpisz(a, AB), /jest już AdBlue/);
});
test("arkusz: koszt z faktury (skan) działa jak dotąd", async () => {
  const a = arkusz({ tresc: -10, wartosc: -10 });
  await wpisz(a, { zrodlo: "skan", category: "inne", amountEUR: 5, date: "2026-11-03", nrFaktury: "1" }); assert.equal(a.wartosc, -15);
});
