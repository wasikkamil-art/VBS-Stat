// Dane dla konta kierowcy — kopie utrzymywane przez serwer (audyt W1/W2, pakiet 4 etap B, 2026-12-10).
//
// Problem: panel kierowcy pobierał CAŁĄ kolekcję `frachty` (z cenami, klientami, linkami do zleceń)
// i CAŁY dokument `fleet/data` (rentowność, dokumenty firmowe, leasingi wszystkich aut). Zasada
// „kierowca nie widzi kwot" obowiązywała tylko na ekranie — z konsoli przeglądarki dało się odczytać
// wszystko. Reguły Firestore nie umieją ukryć pojedynczych pól dokumentu, więc kierowca dostaje
// osobne dokumenty, w których tych pól po prostu NIE MA:
//
//   kursyKierowcow/{frachtId}  — fracht okrojony do listy dozwolonych pól (bez kwot, bez zleceń)
//   kierowcyAuta/{uid}         — które auto ma kierowca + jego dane okrojone do tego, co pokazuje panel
//
// Zasada listy: BIAŁA lista. Nowe pole we frachcie nie trafia do kierowcy, dopóki ktoś go tu nie
// dopisze — odwrotnie niż przy czarnej liście, gdzie nowe pole z kwotą wyciekałoby po cichu.

const KOL_KURSY = "kursyKierowcow";
const KOL_AUTA = "kierowcyAuta";

// Pola frachtu, z których korzysta panel kierowcy (sprawdzone w DriverPanel, TripSummaryPanel,
// tripStats, frachtStatus, orderFormatters — 10.12.2026).
const POLA_KURSU = new Set([
  "vehicleId", "nrRef", "klient", "linkedFrachtId", "skad",
  "wagaLadunku", "wagaKg", "zaladunekTyp",
  "kmStart", "kmEnd", "kmLadowne", "kmPodjazd", "kmWszystkie",
  "tripFinalizedAt", "statusRozladunku", "statusRozladunkuManual", "_driverZaladowano",
]);
// Pola powtarzane dla kolejnych załadunków / rozładunków (z cyfrą 2–5 na końcu albo bez).
const WZOR_KURSU = /^(dataZaladunku|godzZaladunku|zaladunek(Adres|Firma|Geo|Kod|KodPocztowy|Miasto|Telefon)|dataRozladunku|godzRozladunku|rozladunek(Adres|Firma|Geo|Telefon)|dokod|dokodMiasto|dokodPocztowy|towar(Opis|IloscPalet|Palety))\d?$/;

// Kopia `bezKwot` z src/utils/orderFormatters.js — uwagi bywają pisane przez AI albo wklejane
// ze zlecenia i potrafią zawierać stawkę. Tniemy ją już tutaj, żeby do kierowcy w ogóle nie dotarła.
function bezKwot(tekst) {
  if (!tekst) return "";
  return String(tekst)
    .replace(/\d[\d\s.,]*\s*(?:EUR\b|EURO\b|€|PLN\b|zł(?![a-ząćęłńóśźż])|zl\b)/gi, "")
    .replace(/\b(?:fracht|stawka|cena|kwota|wartość|wartosc|frachtu)\s*[:=]?\s*\d[\d\s.,]*/gi, "")
    .replace(/\s*,\s*,/g, ",")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;])/g, "$1")
    .replace(/^[\s,;.-]+|[\s,;.-]+$/g, "")
    .trim();
}

/** Fracht okrojony do pól dla kierowcy. Bez `id` — ID jest w nazwie dokumentu. */
function kursBezKwot(f) {
  const out = {};
  for (const [k, v] of Object.entries(f || {})) {
    if (v === undefined) continue;
    if (POLA_KURSU.has(k) || WZOR_KURSU.test(k)) out[k] = v;
  }
  if (f && f.uwagi) out.uwagi = bezKwot(f.uwagi);
  return out;
}

// Pola pojazdu, z których korzysta panel kierowcy. Bez leasingu, wartości, numerów polis.
const POLA_AUTA = [
  "id", "plate", "plate2", "brand", "type", "year", "vin", "dimensions", "maxWeight",
  "equipment", "customEquipment", "currentKm", "lastOilServiceKm", "oilServiceEveryKm",
  "ocExpiry", "acExpiry", "gapExpiry", "inspectionExpiry", "udtExpiry", "udtNextDate",
  "tachoStart", "tachoCardStart", "spalanieNorma", "spalanieAlarm",
];

const maly = (s) => String(s || "").trim().toLowerCase();

function kierowcaMaAuto(auto, mail) {
  const m = maly(mail);
  return !!auto && !!m && (
    maly(auto.assignedDriver) === m
    || (auto.driverHistory || []).some((d) => d && !d.to && maly(d.email) === m)
  );
}

/** Pojazd okrojony dla kierowcy; z historii kierowców zostaje tylko jego własny aktywny wpis. */
function autoDlaKierowcy(auto, mail) {
  const out = {};
  for (const k of POLA_AUTA) if (auto[k] !== undefined) out[k] = auto[k];
  const moj = (auto.driverHistory || []).find((d) => d && !d.to && maly(d.email) === maly(mail));
  out.driverHistory = moj ? [{ name: moj.name || "", email: moj.email || "", from: moj.from || "" }] : [];
  return out;
}

const tenSam = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Odświeża kopię jednego frachtu. `po` = dane frachtu po zmianie albo null, gdy fracht skasowano.
 * Zapisuje tylko, gdy część widoczna dla kierowcy faktycznie się zmieniła.
 */
async function odswiezKurs(db, id, przed, po) {
  const ref = db.collection(KOL_KURSY).doc(id);
  if (!po) { await ref.delete(); return "usunięty"; }
  const nowy = kursBezKwot(po);
  if (przed && tenSam(kursBezKwot(przed), nowy)) return "bez zmian";
  await ref.set(nowy); // pełne nadpisanie — pole usunięte z frachtu znika też z kopii
  return "zapisany";
}

/**
 * Odświeża `kierowcyAuta/{uid}` dla wszystkich kont z rolą kierowca.
 * Konto bez auta dostaje dokument z `vehicleId: null` (reguły wtedy nie pokazują mu niczego).
 * Dokumenty kont, które przestały być kierowcami, są kasowane.
 */
async function odswiezAutaKierowcow(db) {
  const [flota, konta, obecne] = await Promise.all([
    db.doc("fleet/data").get(),
    db.collection("users").where("role", "==", "kierowca").get(),
    db.collection(KOL_AUTA).get(),
  ]);
  const auta = (flota.exists && Array.isArray(flota.data().fleetv2_vehicles)) ? flota.data().fleetv2_vehicles : [];
  const stare = new Map(obecne.docs.map((d) => [d.id, d.data()]));
  let zapisane = 0, usuniete = 0;
  const zywe = new Set();
  for (const k of konta.docs) {
    const mail = k.data().email || "";
    const auto = auta.find((a) => kierowcaMaAuto(a, mail)) || null;
    const nowy = { email: maly(mail), vehicleId: auto ? auto.id : null, pojazd: auto ? autoDlaKierowcy(auto, mail) : null };
    zywe.add(k.id);
    const byl = stare.get(k.id);
    if (byl && tenSam({ email: byl.email, vehicleId: byl.vehicleId, pojazd: byl.pojazd }, nowy)) continue;
    await db.collection(KOL_AUTA).doc(k.id).set({ ...nowy, updatedAt: new Date().toISOString() });
    zapisane++;
  }
  for (const id of stare.keys()) {
    if (!zywe.has(id)) { await db.collection(KOL_AUTA).doc(id).delete(); usuniete++; }
  }
  return { kierowcow: konta.size, zapisane, usuniete };
}

/** Jednorazowe zbudowanie (albo naprawa) wszystkich kopii. Bezpieczne do powtórzenia. */
async function odbudujWszystko(db) {
  const [frachty, kopie] = await Promise.all([db.collection("frachty").get(), db.collection(KOL_KURSY).get()]);
  const stare = new Map(kopie.docs.map((d) => [d.id, d.data()]));
  let zapisane = 0, usuniete = 0, batch = db.batch(), wPaczce = 0;
  const wyslij = async () => { if (wPaczce) { await batch.commit(); batch = db.batch(); wPaczce = 0; } };
  const zywe = new Set();
  for (const d of frachty.docs) {
    zywe.add(d.id);
    const nowy = kursBezKwot(d.data());
    if (stare.has(d.id) && tenSam(stare.get(d.id), nowy)) continue;
    batch.set(db.collection(KOL_KURSY).doc(d.id), nowy); zapisane++; wPaczce++;
    if (wPaczce >= 400) await wyslij();
  }
  for (const id of stare.keys()) {
    if (!zywe.has(id)) { batch.delete(db.collection(KOL_KURSY).doc(id)); usuniete++; wPaczce++; if (wPaczce >= 400) await wyslij(); }
  }
  await wyslij();
  const auta = await odswiezAutaKierowcow(db);
  return { frachtow: frachty.size, kursyZapisane: zapisane, kursyUsuniete: usuniete, auta };
}

module.exports = { KOL_KURSY, KOL_AUTA, kursBezKwot, autoDlaKierowcy, odswiezKurs, odswiezAutaKierowcow, odbudujWszystko, bezKwot };
