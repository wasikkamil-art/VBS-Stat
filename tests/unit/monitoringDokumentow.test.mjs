import { test } from "node:test";
import assert from "node:assert/strict";
import { pozycjeAut, pozycjeKierowcow, pozycjeFirmowe, terminyDoPokazania, brakiWGrupach, licznikiMonitoringu, stanZDni } from "../../src/utils/monitoringDokumentow.js";

const dzis = new Date(2026, 11, 18).getTime();
const znajdz = (l, nazwa) => l.find(p => p.nazwa === nazwa);

test("progi: po terminie, do 30, 31–60, dalej", () => {
  assert.deepEqual([-1, 0, 30, 31, 60, 61].map(stanZDni), ["po", "blisko", "blisko", "dalej", "dalej", "ok"]);
});

test("auto: obowiązkowe bez daty to brak, nieobowiązkowe znikają", () => {
  const l = pozycjeAut([{ id: "v1", plate: "WGM 1", ocExpiry: "2027-02-13", inspectionExpiry: "2026-08-04", gasnicaExpiry: "2027-12-31" }], [], dzis);
  assert.equal(znajdz(l, "Przegląd techniczny").stan, "po");
  assert.equal(znajdz(l, "OC").stan, "dalej");
  assert.equal(znajdz(l, "Gaśnica 1").stan, "ok");
  assert.equal(znajdz(l, "Gaśnica 2").stan, "brak");
  assert.equal(znajdz(l, "Kalibracja tachografu").uwaga, "brak dokumentu");
  assert.equal(znajdz(l, "Dowód rejestracyjny").uwaga, "brak skanu");
  assert.equal(znajdz(l, "AC"), undefined);
  assert.equal(znajdz(l, "UDT windy"), undefined);
});

test("auto: UDT wymagane tylko z windą, OC przyczepy tylko z przyczepą", () => {
  const l = pozycjeAut([{ id: "v1", plate: "A", plate2: "P", equipment: ["winda"] }, { id: "v2", plate: "B" }], [], dzis);
  assert.equal(l.filter(p => p.nazwa === "UDT windy").length, 1);
  assert.equal(l.filter(p => p.nazwa === "OC przyczepy P").length, 1);
});

test("auto: tachograf — liczy się najpóźniejsza kalibracja, jeden wiersz", () => {
  const docs = [{ vehicleId: "v1", kind: "tachograf", expiryDate: "2027-01-07" }, { vehicleId: "v1", kind: "tachograf", expiryDate: "2029-01-07" }, { vehicleId: "v1", kind: "dowod" },
    { vehicleId: "v1", kind: "polisa", expiryDate: "2027-01-01" }, { vehicleId: "v1", kind: "upowaznienie", expiryDate: "2030-09-01" }];
  const l = pozycjeAut([{ id: "v1", plate: "A" }], docs, dzis, (k) => (k === "upowaznienie" ? "Upoważnienie" : ""));
  assert.equal(l.filter(p => p.nazwa === "Kalibracja tachografu").length, 1);
  assert.equal(znajdz(l, "Kalibracja tachografu").data, "2029-01-07");
  assert.equal(znajdz(l, "Dowód rejestracyjny"), undefined);
  assert.ok(znajdz(l, "Upoważnienie"));
  assert.equal(l.some(p => p.data === "2027-01-01"), false); // polisa ma termin w polu karty
});

test("auto: archiwum pominięte", () => {
  assert.equal(pozycjeAut([{ id: "v2", plate: "X", archived: true, ocExpiry: "2026-01-01" }], [], dzis).length, 0);
});

const kier = [
  { id: "k1", imie: "Jan", nazwisko: "A", status: "pracuje", cudzoziemiec: true, terminy: { a1: "2026-12-31", pobyt: "2026-09-13", prawoJazdy: "bezterminowo" } },
  { id: "k2", imie: "Piotr", nazwisko: "B", status: "pracuje", terminy: {} },
  { id: "k3", imie: "Stary", nazwisko: "C", status: "zakonczony", terminy: { a1: "2026-01-01" } },
];

test("kierowcy: terminy, braki, bezterminowe i zakończeni pominięci", () => {
  const l = pozycjeKierowcow(kier, null, dzis);
  const jan = l.filter(p => p.ktoId === "k1");
  assert.equal(jan.find(p => p.nazwa.startsWith("A1")).stan, "blisko");
  assert.equal(jan.find(p => p.nazwa.startsWith("Dokument pobytowy")).stan, "po");
  assert.equal(jan.some(p => p.nazwa === "Prawo jazdy"), false);
  assert.equal(jan.find(p => p.nazwa === "Paszport").stan, "brak");
  assert.equal(l.some(p => p.ktoId === "k3"), false);
  assert.equal(l.some(p => p.ktoId === "k2" && p.nazwa === "Paszport"), false); // nie cudzoziemiec
  assert.equal(l.some(p => p.nazwa === "Umowa" || p.nazwa === "Koniec umowy"), false); // bez skanów nic o umowach
});

test("kierowcy: umowa — koniec, brak i czas nieokreślony", () => {
  const docs = [
    { id: "u1", kierowcaId: "k1", kind: "umowa", od: "2026-01-01", do: "2026-12-31" },
    { id: "u2", kierowcaId: "k1", kind: "umowa", od: "2026-11-27", do: "2027-11-26" },
  ];
  let l = pozycjeKierowcow(kier, docs, dzis);
  assert.equal(l.find(p => p.ktoId === "k1" && p.nazwa === "Koniec umowy").data, "2027-11-26");
  assert.equal(l.find(p => p.ktoId === "k2" && p.nazwa === "Umowa").uwaga, "brak umowy w panelu");
  l = pozycjeKierowcow(kier, [...docs, { id: "u3", kierowcaId: "k2", kind: "umowa", od: "2024-01-01", do: "" }, { id: "u4", kierowcaId: "k1", kind: "umowa", od: "2027-01-01", do: "" }], dzis);
  assert.equal(l.some(p => p.nazwa === "Umowa" || p.nazwa === "Koniec umowy"), false);
  l = pozycjeKierowcow(kier, [{ id: "u5", kierowcaId: "k2", kind: "umowa", od: "2025-01-01", do: "2026-11-30" }], dzis);
  assert.equal(l.find(p => p.ktoId === "k2" && p.nazwa === "Umowa").uwaga, "ostatnia skończyła się 30.11.2026");
});

test("firma: bezterminowe pominięte, bez daty to brak", () => {
  const l = pozycjeFirmowe([{ id: "d1", label: "Licencja", bezterminowo: true }, { id: "d2", kind: "oc", label: "" }, { id: "d3", label: "OCP", insurer: "PZU", expiryDate: "2027-04-28" }], dzis, () => "OC");
  assert.equal(l.length, 2);
  assert.deepEqual([l[0].kto, l[0].stan], ["OC", "brak"]);
  assert.deepEqual([l[1].nazwa, l[1].stan], ["PZU", "ok"]);
});

test("lista terminów, grupy braków i liczniki", () => {
  const p = [...pozycjeAut([{ id: "v1", plate: "A", ocExpiry: "2027-02-13", inspectionExpiry: "2026-08-04", gasnicaExpiry: "2029-01-01" }], [], dzis), ...pozycjeKierowcow(kier, null, dzis)];
  const t = terminyDoPokazania(p);
  assert.equal(t[0].nazwa, "Przegląd techniczny");
  assert.equal(t.some(x => x.stan === "ok" || x.stan === "brak"), false);
  assert.equal(terminyDoPokazania(p, true).some(x => x.stan === "ok"), true);
  const g = brakiWGrupach(p);
  assert.equal(g[0].kto, "A");
  assert.equal(g.reduce((s, x) => s + x.braki.length, 0), licznikiMonitoringu(p).brak);
  assert.deepEqual([licznikiMonitoringu(p).po, licznikiMonitoringu(p).blisko, licznikiMonitoringu(p).dalej], [2, 1, 1]);
});
