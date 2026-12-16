// Raport transakcji Eurowag z maila → `fuelTransactions/{YYYY-MM}/tx/{id}` (user, 16.12.2026:
// „po co mój adres, jak może być FS”). Woła to `wwReportInbound`, gdy załącznik jest raportem Eurowagu.
//
// Parser i klucz dedup są TE SAME co w zakładce Paliwo: `fuelParsers.mjs` obok to kopia
// `src/utils/fuelParsers.js` (functions wdraża się osobno i nie widzi `src/`). Zgodność pilnuje
// test `tests/unit/importPaliwa.test.mjs` — po zmianie parsera skopiuj plik ponownie.

const parsery = () => import("./fuelParsers.mjs");

// Nagłówek „From” sam w sobie da się podrobić, dlatego wymagamy też SPF albo DKIM z SendGrida,
// jeśli je podał. Sam adres funkcji chroni osobny sekret.
function nadawcaEurowag(fields) {
  const adres = (/<([^>]+)>/.exec(fields.from || "")?.[1] || fields.from || "").trim().toLowerCase();
  if (!/@([a-z0-9-]+\.)*eurowag\.com$/.test(adres)) return false;
  const spf = String(fields.SPF || "").toLowerCase(), dkim = String(fields.dkim || "").toLowerCase();
  return (!spf && !dkim) || spf === "pass" || /eurowag\.com\s*:\s*pass/.test(dkim);
}

async function rozpoznajEurowag(tresc) {
  const { csvToAoa, detectAndParse } = await parsery();
  const r = detectAndParse(csvToAoa(tresc));
  return r.kind === "eurowag" ? r.rows : null;
}

// Kurs NBP z dnia transakcji, dzień wolny → do 5 dni wstecz (jak `src/utils/nbp.js`).
function kursyNbp(pobierz = fetch) {
  const cache = new Map();
  return async (waluta, dzien) => {
    if (waluta === "PLN") return 1;
    const klucz = `${waluta}|${dzien}`;
    if (cache.has(klucz)) return cache.get(klucz);
    const d = new Date(dzien + "T12:00:00Z");
    for (let i = 0; i < 6; i++) {
      const r = await pobierz(`https://api.nbp.pl/api/exchangerates/rates/a/${waluta.toLowerCase()}/${d.toISOString().slice(0, 10)}/?format=json`);
      if (r.ok) {
        const mid = (await r.json())?.rates?.[0]?.mid;
        if (mid) { cache.set(klucz, mid); return mid; }
      }
      d.setUTCDate(d.getUTCDate() - 1);
    }
    return null;
  };
}

/**
 * Storno między raportami. Para (tankowanie + korekta) w JEDNYM pliku znosi się i nie wchodzi wcale,
 * ale gdy tankowanie zapisał już poprzedni raport, trzeba dopisać samą korektę — inaczej wycofane
 * tankowanie zostałoby w kosztach. `istnieje(id, miesiac)` mówi, co jest w bazie.
 */
function doZapisu(wszystkie, poStorno, istnieje, txId) {
  const zostaja = new Set(poStorno.map(t => t.id));
  const korekty = wszystkie.filter(t => t.storno && !zostaja.has(t.id)
    && istnieje(txId({ ...t, liters: Math.abs(t.liters), grossLocal: Math.abs(t.grossLocal) }), t.month));
  const widziane = new Set();
  return [...poStorno, ...korekty].filter(t => {
    if (istnieje(t.id, t.month) || widziane.has(t.id)) return false;
    widziane.add(t.id);
    return true;
  });
}

async function importujEurowag({ db, vehicles, rows, geokoduj, kurs = kursyNbp(), teraz = new Date().toISOString() }) {
  const { dopasujDoFloty, przeliczTransakcje, nettujStorno, txId, stationKey, stationQueries } = await parsery();
  const { mapped, skipped } = dopasujDoFloty(rows, vehicles);
  const wszystkie = [];
  for (const t of mapped) {
    const dzien = t.ts.slice(0, 10);
    const o = t.currency === "EUR" ? przeliczTransakcje(t, 1, 1)
      : przeliczTransakcje(t, await kurs(t.currency, dzien), await kurs("EUR", dzien));
    // Brak kursu = błąd całego importu. SendGrid ponowi dostarczenie, a zapisane już pozycje się nie zdublują.
    if (o.netEUR == null) throw new Error(`brak kursu NBP ${t.currency} z ${dzien}`);
    wszystkie.push(o);
  }
  const { rows: poStorno } = nettujStorno(wszystkie);
  const miesiace = [...new Set(wszystkie.map(t => t.month))].sort();
  const wBazie = new Set();
  for (const m of miesiace) {
    (await db.collection("fuelTransactions").doc(m).collection("tx").get()).docs.forEach(d => wBazie.add(`${m}/${d.id}`));
  }
  const nowe = doZapisu(wszystkie, poStorno, (id, m) => wBazie.has(`${m}/${id}`), txId);

  // Współrzędne stacji — z cache `fuelStations`; nową stację pytamy raz (Nominatim, max 1 zapytanie/s).
  const geo = new Map();
  for (const t of nowe) {
    const k = stationKey(t);
    if (geo.has(k)) continue;
    const ref = db.collection("fuelStations").doc(k);
    const snap = await ref.get();
    if (snap.exists) { geo.set(k, snap.data()); continue; }
    const g = geokoduj ? await geokoduj(stationQueries(t), t.country) : null;
    geo.set(k, g || {});
    // Nieudanego nie zapisujemy jako trwałej porażki — spróbuje jeszcze import z przeglądarki.
    if (g) await ref.set({ lat: g.lat, lng: g.lng, country: t.country || null, updatedAt: teraz }, { merge: true });
  }

  for (let i = 0; i < nowe.length; i += 400) {
    const batch = db.batch();
    for (const t of nowe.slice(i, i + 400)) {
      const g = geo.get(stationKey(t)) || {};
      batch.set(db.collection("fuelTransactions").doc(t.month).collection("tx").doc(t.id), {
        card: t.card, vehicleId: t.vehicleId, plate: t.plate, ts: t.ts, month: t.month,
        country: t.country || null, station: t.station || "", address: t.address || "",
        product: t.product, liters: t.liters, currency: t.currency,
        netLocal: t.netLocal, grossLocal: t.grossLocal, netEUR: t.netEUR, pricePerLNet: t.pricePerLNet,
        lat: g.lat ?? null, lng: g.lng ?? null, importedAt: teraz, importedBy: "mail:eurowag",
      });
    }
    await batch.commit();
  }
  const pominiete = [...new Set(skipped)];
  // Ślad przy miesiącu — zakładka Paliwo pokazuje z niego, kiedy przyszedł ostatni raport.
  for (const m of miesiace) {
    await db.collection("fuelTransactions").doc(m).set({ month: m, updatedAt: teraz,
      autoEurowag: { kiedy: teraz, nowych: nowe.filter(t => t.month === m).length, pominiete } }, { merge: true });
  }
  return { typ: "eurowag", imported: nowe.length, powtorzone: poStorno.length - nowe.filter(t => poStorno.includes(t)).length, pominiete, miesiace };
}

module.exports = { nadawcaEurowag, rozpoznajEurowag, importujEurowag, doZapisu, kursyNbp };
