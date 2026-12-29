// Dokument bez rejestracji (np. świadectwo zgodności) trafia do auta po numerze VIN.
import test from "node:test";
import assert from "node:assert/strict";
import { pojazdPoVin, pojazdZDokumentu, czyjDokument } from "../../src/utils/dowodRejestracyjny.js";

// Bliźniacze auta z jednej dostawy: VIN-y różnią się 2 znakami (cyfra kontrolna + ostatnia).
const flota = [
  { id: "v7", plate: "WGM 7652V", vin: "ZCFCE72C1T5746021" },
  { id: "v8", plate: "WGM 7651V", vin: "ZCFCE72C3T5746022" },
  { id: "v9", plate: "WGM 7653V", vin: "ZCFCE72C8T5746534" },
  { id: "v2", plate: "STARE", vin: "ZCFCE72C8T5746534", archived: true },
  { id: "v1", plate: "WGM 0475M", vin: "" },
];

test("VIN: dokładne trafienie; archiwum i auta bez VIN-u pominięte", () => {
  const w = pojazdPoVin(flota, "zcfce72c8t5746534");
  assert.equal(w.pojazd.id, "v9");
  assert.equal(w.roznica, 0);
});

test("VIN: błąd odczytu 2 znaków (E→B, 5→S) dalej wskazuje właściwe auto", () => {
  const w = pojazdPoVin(flota, "ZCFCB72C8TS746534");
  assert.equal(w.pojazd.id, "v9");
  assert.equal(w.roznica, 2);
});

test("VIN: odczyt pasujący podobnie do dwóch bliźniaków nie jest zgadywany", () => {
  // 1 znak od v7 i 1 znak od v8 — nie wiadomo, które.
  assert.equal(pojazdPoVin(flota, "ZCFCE72C1T5746022"), null);
  // 1 znak od v7, ale tylko 2 od v8 — za blisko bliźniaka, nie zgadujemy.
  assert.equal(pojazdPoVin(flota, "ZCFCE72C1T5746027"), null);
  // 1 znak od v7, 3 znaki od v8 — jednoznaczne.
  assert.equal(pojazdPoVin(flota, "ZCFCE72C1T5746921").pojazd.id, "v7");
});

test("VIN: obcy numer, śmieci i zła długość to brak trafienia", () => {
  assert.equal(pojazdPoVin(flota, "WDB9634031L123456"), null);
  assert.equal(pojazdPoVin(flota, "ZCFCE72C8T574653"), null);
  assert.equal(pojazdPoVin(flota, null), null);
});

test("dokument: rejestracja ma pierwszeństwo, VIN działa, gdy jej nie ma", () => {
  assert.equal(pojazdZDokumentu(flota, { rejestracja: "WGM7652V", vin: "ZCFCE72C8T5746534" }).id, "v7");
  assert.equal(pojazdZDokumentu(flota, { rejestracja: "XX 00000", vin: "ZCFCE72C8T5746534" }), null);
  assert.equal(pojazdZDokumentu(flota, { rejestracja: null, vin: "ZCFCB72C8TS746534" }).id, "v9");
});

test("okno: VIN innego auta → wskazuje właściciela; VIN z błędem odczytu → to auto, z uwagą", () => {
  const obce = czyjDokument(flota[0], { vin: "ZCFCB72C8TS746534" }, flota);
  assert.equal(obce.zgodna, false);
  assert.equal(obce.wlasciciel.plate, "WGM 7653V");
  const swoje = czyjDokument(flota[2], { vin: "ZCFCB72C8TS746534" }, flota);
  assert.equal(swoje.zgodna, true);
  assert.equal(swoje.wlasciciel, null);
  assert.equal(swoje.vinPrawie.roznica, 2);
  const dokladne = czyjDokument(flota[2], { vin: "ZCFCE72C8T5746534" }, flota);
  assert.equal(dokladne.zgodna, true);
  assert.equal(dokladne.vinPrawie, null);
  // Bez listy aut działa jak dotąd: tylko dokładna zgodność z kartą.
  assert.equal(czyjDokument(flota[2], { vin: "ZCFCB72C8TS746534" }).zgodna, false);
});
