// Raport Eurowag z maila: te same wyniki co import w przeglądarce, bez duplikatów i bez obcych nadawców.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
const { nadawcaEurowag, rozpoznajEurowag, importujEurowag } = createRequire(import.meta.url)("../../functions/lib/importPaliwa.js");
const plik = p => fs.readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

test("kopia parsera w functions jest identyczna z src", () =>
  assert.equal(plik("functions/lib/fuelParsers.mjs"), plik("src/utils/fuelParsers.js"), "cp src/utils/fuelParsers.js functions/lib/fuelParsers.mjs"));

const H = '"Usługa";"Data i godzina";"Tablica rejestracyjna";"Karta";"Artykuł";"Kwota netto";"Waluta";"Kwota brutto";"Ilość";"Jednostka ilości";"Kraj";"Lokalizacja";"Dokument nr.";"Drogomierz";"Stawka VAT"';
const w = (rej, ts, art, net, wal, bru, l, usl = "FUEL") => [usl, ts, rej, "1", art, net, wal, bru, l, "l", "PL", "Stacja; testowa", "", "", "23"].map(x => `"${x}"`).join(";");
const A = w("WGM0475M", "14.12.2026 08:15:00", "Diesel", "1 234,56", "PLN", "1 518,51", "301,25");
const STORNO = w("WGM0475M", "14.12.2026 08:15:00", "Diesel", "-1 234,56", "PLN", "-1 518,51", "-301,25");
const B = w("WGM0475M", "15.12.2026 09:00:00", "AdBlue", "40,00", "EUR", "49,20", "50");
const POJAZDY = [{ id: "v1", plate: "WGM 0475M" }, { id: "v2", plate: "TK 130EF", archived: true }];

function baza() {
  const d = new Map();
  const doc = p => ({ p, get: async () => ({ exists: d.has(p), data: () => d.get(p) }), set: async (x, o) => d.set(p, o?.merge ? { ...d.get(p), ...x } : x), collection: n => col(`${p}/${n}`) });
  const col = p => ({ doc: id => doc(`${p}/${id}`), get: async () => ({ docs: [...d.keys()].filter(k => k.startsWith(p + "/") && !k.slice(p.length + 1).includes("/")).map(k => ({ id: k.slice(p.length + 1) })) }) });
  return { d, db: { collection: col, batch: () => { const o = []; return { set: (r, x) => o.push([r.p, x]), commit: async () => o.forEach(([p, x]) => d.set(p, x)) }; } } };
}
const tx = b => [...b.d].filter(([k]) => k.includes("/tx/")).map(([, v]) => v);
const importuj = async (b, ...wiersze) => importujEurowag({ db: b.db, vehicles: POJAZDY, rows: await rozpoznajEurowag("﻿" + [H, ...wiersze].join("\n")),
  kurs: async x => (x === "PLN" ? 1 : 4), geokoduj: async () => ({ lat: 1, lng: 2 }), teraz: "2026-12-21T06:00:00Z" });

test("zapisuje paliwo i AdBlue w euro, pomija myto i obce rejestracje", async () => {
  const b = baza();
  const r = await importuj(b, A, B, w("WGM0475M", "14.12.2026 10:00:00", "Myto", "5", "EUR", "5", "1", "TOLL"), w("OBCY123", "14.12.2026 11:00:00", "Diesel", "10", "EUR", "12", "5"), w("TK130EF", "14.12.2026 12:00:00", "Diesel", "10", "EUR", "12", "5"));
  assert.equal(r.imported, 2); assert.deepEqual(r.pominiete, ["OBCY123", "TK130EF"]);
  const on = tx(b).find(t => t.product === "on");
  assert.equal(on.netEUR, 308.64); assert.equal(on.liters, 301.25); assert.equal(on.ts, "2026-12-14T08:15"); assert.equal(on.lat, 1);
  assert.equal(b.d.get("fuelTransactions/2026-12").autoEurowag.nowych, 2);
});
test("ten sam raport drugi raz = 0 nowych", async () => {
  const b = baza(); await importuj(b, A, B); const r = await importuj(b, A, B);
  assert.equal(r.imported, 0); assert.equal(r.powtorzone, 2); assert.equal(tx(b).length, 2);
});
test("korekta w tym samym pliku znosi się, w następnym odejmuje — i tylko raz", async () => {
  const b = baza(); await importuj(b, A, STORNO); assert.equal(tx(b).length, 0);
  for (const pliki of [[STORNO], [A, STORNO]]) {
    const c = baza(); await importuj(c, A); await importuj(c, ...pliki); await importuj(c, A, STORNO);
    assert.equal(tx(c).length, 2); assert.equal(tx(c).reduce((s, t) => s + t.netEUR, 0), 0);
  }
});
test("brak kursu przerywa import, zamiast zgubić tankowanie", async () => {
  const b = baza(); const rows = await rozpoznajEurowag([H, A].join("\n"));
  await assert.rejects(importujEurowag({ db: b.db, vehicles: POJAZDY, rows, kurs: async () => null }), /brak kursu/); assert.equal(tx(b).length, 0);
});
test("raport czasu pracy nie jest brany za paliwo", async () =>
  assert.equal(await rozpoznajEurowag("object;type;start;end\nWGM 0475M;drive;1;2"), null));
test("nadawca: tylko domena eurowag.com, z poprawnym SPF lub DKIM", () => {
  assert.ok(nadawcaEurowag({ from: "Eurowag <noreply@eurowag.com>", SPF: "pass" }));
  assert.ok(nadawcaEurowag({ from: "a@mail.eurowag.com", SPF: "softfail", dkim: "{@eurowag.com : pass}" }));
  assert.ok(!nadawcaEurowag({ from: "a@eurowag.com", SPF: "fail", dkim: "none" }));
  assert.ok(!nadawcaEurowag({ from: "a@eurowag.com.zly.pl", SPF: "pass" }));
  assert.ok(!nadawcaEurowag({ from: '"x@eurowag.com" <a@zly.pl>', SPF: "pass" }));
});

test("Tankpool: podgląd transakcji i faktura dają ten sam klucz; opłata serwisowa odpada", async () => {
  const { csvToAoa, detectAndParse, txId, tekstCsv } = await import("../../src/utils/fuelParsers.js");
  const ids = t => detectAndParse(csvToAoa(t)).rows.map(txId);
  const widok = "Kennzeichen;Tankstelle;Land;Tankmenge;Produkt;Datum;Vorläufiger Gesamtpreis\nWGM0507M;;;42,12 l;Diesel;05.11.2026 07:02:00;76,80 €\nVorgänge;;;42,12 l;;;76,80 €";
  const fv = "CountryISOCode;PlaceOfDeliveryName;ProductName;DateTime;Quantity;PriceTotalNet;CardLicenseTag;Deleted\nDE;Meppen;Diesel;2026-11-05 07:02:00;42,12;76,80;WGM0507M;false\nDE;;Servicepaket BASIC;2026-11-30 00:00:00;1,00;29,50;;false";
  assert.equal(ids(widok).length, 1); assert.deepEqual(ids(widok), ids(fv));
  assert.equal(tekstCsv(Uint8Array.from([0x4d, 0xfc])), "Mü"); assert.equal(tekstCsv(new TextEncoder().encode("Mü")), "Mü");
});
