// PaliwoTab — monitoring paliwa floty: co, gdzie, jaką kartą i za ile tankowali kierowcy.
//
// ŹRÓDŁO PRAWDY = RAPORTY KART PALIWOWYCH (Eurowag / E100 / Andamur). Paliwa NIE bierzemy
// z CAN pojazdu (decyzja 2026-07-24: czujnik bez kalibracji, niespójne jednostki między
// urządzeniami) — z Atlasa pochodzą wyłącznie km (kolekcja vehicleKmMonthly, CF
// monthlyOdometerSnapshot). Litry = dokument księgowy, km = licznik.
//
// Co robi:
//   1. IMPORT — user wrzuca 3 pliki miesięczne, parser rozpoznaje format po nagłówkach,
//      normalizuje (netto! FX przez NBP z dnia transakcji), deduplikuje i zapisuje do
//      fuelTransactions/{YYYY-MM}/tx/{id}. Ponowny import tego samego pliku = 0 nowych.
//   2. GEOKOD — raporty nie mają współrzędnych; nazwa stacji/adres → Nominatim, cache
//      w kolekcji fuelStations (każda stacja pytana raz w życiu, ~1 req/s).
//   3. WIDOK — panel (KPI, wnioski, ceny per kraj, spalanie) + mapa Leaflet z pinami.
//
// Wydzielone jako osobny lazy chunk — NIE puchnie App.jsx.

import { useState, useEffect, useMemo, useRef } from "react";
import { db } from "../firebase";
import { collection, doc, getDoc, getDocs, setDoc, writeBatch } from "firebase/firestore";
import { logAction } from "../utils/logAction";
import {
  CARDS, FLAG, SKIP_PLATE, VAT, norm, detectAndParse, stationQueries, stationKey,
  csvToAoa, tekstCsv, nettujStorno, dopasujDoFloty, przeliczTransakcje,
} from "../utils/fuelParsers";
import { planKosztowPaliwa, brakujaceKarty, rekordyKosztow, ostatniDzien } from "../utils/kosztyPaliwa";

const eur = n => (Number(n) || 0).toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
const p3 = n => (Number(n) || 0).toLocaleString("pl-PL", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const litr = n => Math.round(Number(n) || 0).toLocaleString("pl-PL") + " L";
// Escape danych z importu (nazwa stacji, rejestracja) przed wstawieniem do HTML
// „Wniosków" (render przez dangerouslySetInnerHTML) — obrona przed stored-XSS.
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ══════════════════════════════════════════════════════════════════
// NBP — kurs z dnia transakcji (dzień wolny → cofnij max 5 dni wstecz).
// Cache w pamięci; PLN = 1. Konwersja: netEUR = netLocal * rate(cur) / rate(EUR).
// ══════════════════════════════════════════════════════════════════
const fxCache = new Map();

async function nbpRate(code, isoDate) {
  const cur = String(code || "PLN").toUpperCase();
  if (cur === "PLN") return 1;
  const key = `${cur}|${isoDate}`;
  if (fxCache.has(key)) return fxCache.get(key);
  let d = new Date(isoDate + "T12:00:00Z");
  for (let i = 0; i < 6; i++) {
    const ds = d.toISOString().slice(0, 10);
    try {
      const r = await fetch(`https://api.nbp.pl/api/exchangerates/rates/a/${cur.toLowerCase()}/${ds}/?format=json`);
      if (r.ok) {
        const j = await r.json();
        const mid = j?.rates?.[0]?.mid;
        if (mid) { fxCache.set(key, mid); return mid; }
      }
    } catch { /* sieć — próbujemy dzień wcześniej */ }
    d = new Date(d.getTime() - 86400000);
  }
  fxCache.set(key, null);
  return null;
}

// ══════════════════════════════════════════════════════════════════
// GEOKOD stacji (Nominatim) z trwałym cache w kolekcji fuelStations.
// ══════════════════════════════════════════════════════════════════
async function geocodeStations(txs, onProgress) {
  const uniq = new Map();
  for (const t of txs) if (!uniq.has(stationKey(t))) uniq.set(stationKey(t), t);
  const result = new Map();
  let done = 0;
  for (const [key, t] of uniq) {
    const ref = doc(db, "fuelStations", key);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      result.set(key, snap.data());
    } else {
      let found = null;
      for (const q of stationQueries(t)) {
        try {
          // Hint krajem tylko gdy pochodzi z raportu (E100/Eurowag). Andamur ma country=null →
          // szukamy globalnie i kraj bierzemy z wyniku (addressdetails), zamiast zgadywać "ES".
          const cc = t.country ? `&countrycodes=${t.country.toLowerCase()}` : "";
          const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=1&q=${encodeURIComponent(q)}${cc}`);
          const j = await r.json();
          if (j?.[0]) {
            const geoCC = String(j[0].address?.country_code || "").toUpperCase() || null;
            found = { lat: +j[0].lat, lng: +j[0].lon, country: geoCC, query: q, match: String(j[0].display_name || "").slice(0, 120) };
            break;
          }
        } catch { /* następny kandydat */ }
        await new Promise(res => setTimeout(res, 1100));               // limit Nominatim: 1 req/s
      }
      const payload = found || { lat: null, lng: null, failed: true, station: t.station || t.address || "" };
      // country = z geokodu (autorytatywny), fallback do kraju z raportu, na końcu null.
      await setDoc(ref, { ...payload, country: found?.country || t.country || null, updatedAt: new Date().toISOString() }, { merge: true });
      result.set(key, payload);
      if (found) await new Promise(res => setTimeout(res, 1100));
    }
    done++;
    onProgress?.(done, uniq.size);
  }
  return result;
}

// ══════════════════════════════════════════════════════════════════
// KOMPONENT
// ══════════════════════════════════════════════════════════════════
// Jeden wiersz filtra: podpis wymiaru po lewej, kontrolki po prawej. Osobne wiersze
// (z separatorem) zamiast wszystkiego w jednym rzędzie — auto ≠ karta ≠ produkt ≠ kraj.
function FilterRow({ label, action, children }) {
  return (
    <div className="px-4 py-2.5">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[10.5px] uppercase tracking-wide text-gray-500 font-semibold">{label}</span>
        {action || null}
      </div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

export default function PaliwoTab({ vehicles = [], costs = [], onKosztyPaliwa = null, canEdit = false, showToast = () => {}, currentUser }) {
  const [months, setMonths] = useState([]);
  const [lata, setLata] = useState([]);
  const [month, setMonth] = useState("");
  const [txs, setTxs] = useState([]);
  const [kmMonthly, setKmMonthly] = useState({});
  const [loading, setLoading] = useState(true);

  const [showImport, setShowImport] = useState(false);
  const [importState, setImportState] = useState(null);   // {files, rows, dupes, phase, progress}

  const [fCars, setFCars] = useState(new Set());
  const [fCards, setFCards] = useState(new Set(Object.keys(CARDS)));
  const [product, setProduct] = useState("on");
  const [country, setCountry] = useState("all");
  const [labelMode, setLabelMode] = useState("price");
  const [kmEdit, setKmEdit] = useState({});

  // Trend cen miesiąc-do-miesiąca — opt-in. Świadomie NIE listener onSnapshot: jednorazowy
  // dociąg wszystkich miesięcy przy pierwszym otwarciu, cache w stanie (dyscyplina kosztów).
  const [showSummary, setShowSummary] = useState(false);
  const [doKosztow, setDoKosztow] = useState(null);     // { miesiac, brakKart, zapis } — panel zatwierdzania
  const [autoRaport, setAutoRaport] = useState(null);   // { kiedy, nowych, pominiete } | null
  const [pokazRanking, setPokazRanking] = useState(false);   // ranking stacji — wymaga całego roku
  const [tsvRecznie, setTsvRecznie] = useState(null);   // fallback, gdy schowek zablokowany
  const [tsvRankingu, setTsvRankingu] = useState(null);
  const [showTrend, setShowTrend] = useState(false);
  const [trendData, setTrendData] = useState(null);   // { [month]: tx[] } | null
  const [trendLoading, setTrendLoading] = useState(false);

  const mapRef = useRef(null);
  const mapObj = useRef(null);
  const layerRef = useRef(null);

  // Wybrany okres to albo miesiąc „2026-08", albo cały rok „2026" (4 znaki).
  const rokTryb = month.length === 4;

  const activeVehicles = useMemo(() => vehicles.filter(v => !v.archived), [vehicles]);
  const plateOf = id => activeVehicles.find(v => v.id === id)?.plate || vehicles.find(v => v.id === id)?.plate || id;

  // Kierowca przypisany do auta = aktywny wpis w driverHistory (bez `to`), w razie braku
  // ostatni historyczny. Część nazw jest wpisana z maila ("volodymyr.lukashuchuk") — pokazujemy
  // je po ludzku, bo ta tabela jest o kierowcach, nie o loginach.
  const prettyName = s => String(s || "").trim().replace(/@.*$/, "")
    .split(/[.\s_-]+/).filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
  // Kierowca w dniu tankowania — z driverHistory (from/to), a nie aktualny. Przy zmianie
  // kierowcy na aucie stare tankowania zostają przy tym, kto wtedy jeździł.
  const driverAt = (id, ts) => {
    const v = vehicles.find(x => x.id === id);
    const dzien = String(ts || "").slice(0, 10);
    const hist = v?.driverHistory || [];
    const h = hist.find(x => (!x.from || x.from <= dzien) && (!x.to || dzien < x.to))
      || hist.find(x => !x.to) || hist[hist.length - 1];
    return prettyName(h?.name || h?.email) || "—";
  };
  const driverOf = id => {
    const v = vehicles.find(x => x.id === id);
    const hist = v?.driverHistory || [];
    const d = hist.find(h => !h.to) || hist[hist.length - 1];
    return prettyName(d?.name || d?.email) || "—";
  };

  // ── Lista miesięcy ──
  useEffect(() => {
    (async () => {
      try {
        const snap = await getDocs(collection(db, "fuelTransactions"));
        const ms = snap.docs.map(d => d.id).sort().reverse();
        setMonths(ms);
        // Ostatni raport Eurowagu, który przyszedł sam mailem (zapisuje go CF `wwReportInbound`)
        setAutoRaport(snap.docs.map(d => d.data()?.autoEurowag).filter(x => x?.kiedy)
          .sort((a, b) => b.kiedy.localeCompare(a.kiedy))[0] || null);
        setLata([...new Set(ms.map(m => m.slice(0, 4)))].sort().reverse());
        setMonth(prev => prev || ms[0] || "");
      } catch (e) { console.warn("[Paliwo] months:", e); }
      setLoading(false);
    })();
  }, []);

  // ── Transakcje + km wybranego miesiąca ──
  useEffect(() => {
    if (!month) { setTxs([]); return; }
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        // Rok = doczytanie wszystkich jego miesięcy. Świadomie sekwencyjnie i tylko
        // na żądanie (user musi wybrać rok w selektorze) — dyscyplina kosztów odczytów.
        const okresy = month.length === 4
          ? months.filter(m => m.slice(0, 4) === month)
          : [month];
        const rows = [];
        const km = {};
        for (const m of okresy) {
          const snap = await getDocs(collection(db, "fuelTransactions", m, "tx"));
          snap.forEach(d => rows.push({ id: d.id, ...d.data() }));
          const kmDoc = await getDoc(doc(db, "vehicleKmMonthly", m));
          const vs = kmDoc.exists() ? (kmDoc.data().vehicles || {}) : {};
          // km całego roku = suma miesięcy; źródło „mieszane", gdy miesiące mają różne
          for (const [vid, o] of Object.entries(vs)) {
            const a = km[vid] = km[vid] || { km: 0, plate: o.plate, source: o.source, mies: 0, perM: {} };
            a.km += o.km || 0;
            if (o.km) { a.mies++; a.perM[m] = o.km; }
            if (a.source !== o.source) a.source = "mixed";
          }
        }
        if (!alive) return;
        setTxs(rows);
        setKmMonthly(km);
        setFCars(new Set([...new Set(rows.map(r => r.vehicleId))].filter(Boolean)));
      } catch (e) {
        console.warn("[Paliwo] load:", e);
        showToast("❌ Nie udało się wczytać danych paliwa");
      }
      if (alive) setLoading(false);
    })();
    return () => { alive = false; };
  }, [month, months]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Dociąg WSZYSTKICH miesięcy raz — potrzebny i trendowi, i rankingowi stacji.
  // Świadomie na żądanie (klik użytkownika), nie przy wejściu w zakładkę: to tyle
  // zapytań, ile miesięcy w bazie, a większość wizyt dotyczy jednego miesiąca.
  useEffect(() => {
    if ((!showTrend && !pokazRanking) || trendData || trendLoading || !months.length) return;
    let alive = true;
    (async () => {
      setTrendLoading(true);
      try {
        const byMonth = {};
        for (const m of months) {
          const snap = await getDocs(collection(db, "fuelTransactions", m, "tx"));
          byMonth[m] = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        }
        if (alive) setTrendData(byMonth);
      } catch (e) {
        console.warn("[Paliwo] trend:", e);
        showToast("❌ Nie udało się wczytać wszystkich miesięcy");
      }
      if (alive) setTrendLoading(false);
    })();
    return () => { alive = false; };
  }, [showTrend, pokazRanking, months]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Filtrowanie ──
  const filtered = useMemo(() => txs.filter(t =>
    (fCars.size === 0 || fCars.has(t.vehicleId)) &&
    fCards.has(t.card) && t.product === product &&
    (country === "all" || t.country === country)
  ), [txs, fCars, fCards, product, country]);

  const totals = useMemo(() => {
    const l = filtered.reduce((s, t) => s + (t.liters || 0), 0);
    const e = filtered.reduce((s, t) => s + (t.netEUR || 0), 0);
    return { l, e, n: filtered.length, avg: l ? e / l : 0 };
  }, [filtered]);

  const byCountry = useMemo(() => {
    const m = {};
    for (const t of filtered) {
      const o = m[t.country] = m[t.country] || { l: 0, e: 0, n: 0 };
      o.l += t.liters; o.e += t.netEUR; o.n++;
    }
    return Object.entries(m).map(([cc, o]) => ({ cc, ...o, p: o.l ? o.e / o.l : 0 }))
      .sort((a, b) => b.l - a.l);
  }, [filtered]);

  const byVehicle = useMemo(() => {
    const m = {};
    for (const t of filtered) {
      const o = m[t.vehicleId] = m[t.vehicleId] || { l: 0, e: 0, n: 0, mies: new Set(), perM: {} };
      o.l += t.liters; o.e += t.netEUR; o.n++;
      if (t.month) {
        o.mies.add(t.month);
        const pm = o.perM[t.month] = o.perM[t.month] || { l: 0, e: 0 };
        pm.l += t.liters; pm.e += t.netEUR;
      }
    }
    return Object.entries(m).map(([vid, o]) => {
      const kmRec = kmMonthly[vid];
      const km = kmRec?.km || null;

      // Spalanie i €/km liczymy TYLKO z miesięcy, które mają jednocześnie km i tankowania.
      // W widoku rocznym litry są z całego roku, a km bywają z części miesięcy (sierpień
      // 2026 nie ma ich wcale) — dzielenie wprost zawyżałoby spalanie o brakujące miesiące.
      const perM = kmRec?.perM || (km ? { [month]: km } : {});
      const kryte = Object.keys(perM).filter(mm => o.mies.has(mm));
      const kmKryte = kryte.reduce((a2, mm) => a2 + perM[mm], 0);
      const lKryte = kryte.reduce((a2, mm) => a2 + (o.perM[mm]?.l || 0), 0);
      const eKryte = kryte.reduce((a2, mm) => a2 + (o.perM[mm]?.e || 0), 0);

      return { vid, l: o.l, e: o.e, n: o.n, km, kmSource: kmRec?.source || null,
        mcTx: o.mies.size, mcKm: kryte.length, kmPelne: kryte.length >= o.mies.size,
        lKryte, eKryte, kmKryte,
        l100: kmKryte ? lKryte / kmKryte * 100 : null,
        eurKm: kmKryte ? eKryte / kmKryte : null };
    }).sort((a, b) => b.l - a.l);
  }, [filtered, kmMonthly, month]);

  // ── RANKING STACJI — materiał do rozmowy z opiekunem karty ────────────────
  // Gdzie realnie zostawiamy pieniądze w skali ROKU (nie miesiąca — jeden miesiąc
  // to za mała próbka, żeby prosić o rabat). Cena pokazana dwojako: za wybrany
  // miesiąc i za cały rok, bo opiekun pyta „ile u nas tankujecie" i „po ile".
  //
  // Filtry widoku (karta, produkt, kraj, auta) OBOWIĄZUJĄ — zestawienie dla opiekuna
  // Eurowagu ma zawierać stacje Eurowagu, a nie całą flotę wszystkich kart.
  const rankingStacji = useMemo(() => {
    if (!trendData) return null;
    const rok = month.slice(0, 4);
    const mcBiezacy = rokTryb ? null : month;
    const pasuje = t => (fCars.size === 0 || fCars.has(t.vehicleId)) && fCards.has(t.card)
      && t.product === product && (country === "all" || t.country === country);

    const st = {};
    let litrowRazem = 0;
    for (const [m, lista] of Object.entries(trendData)) {
      if (m.slice(0, 4) !== rok) continue;
      for (const t of lista) {
        if (!pasuje(t) || !(t.liters > 0)) continue;
        const nazwa = (t.station || t.address || "—").trim();
        const k = `${t.country || "??"}|${nazwa.toLowerCase()}`;
        const o = st[k] = st[k] || { nazwa, cc: t.country || "??", l: 0, e: 0, n: 0, lM: 0, eM: 0, nM: 0,
          lat: null, lng: null, stationKey: stationKey(t) };
        if (o.lat == null && t.lat != null) { o.lat = t.lat; o.lng = t.lng; }
        o.l += t.liters; o.e += t.netEUR || 0; o.n++;
        litrowRazem += t.liters;
        if (mcBiezacy && m === mcBiezacy) { o.lM += t.liters; o.eM += t.netEUR || 0; o.nM++; }
      }
    }
    const lista = Object.values(st)
      .map(o => ({ ...o, cena: o.l ? o.e / o.l : 0, cenaM: o.lM ? o.eM / o.lM : null,
        udzial: litrowRazem ? o.l / litrowRazem * 100 : 0 }))
      .sort((a, b) => b.l - a.l);
    return { rok, lista, top: lista.slice(0, 10), litrowRazem,
      cenaRoku: lista.reduce((a, o) => a + o.e, 0) / (litrowRazem || 1) };
  }, [trendData, month, rokTryb, fCars, fCards, product, country]);

  const kopiujRanking = async () => {
    if (!rankingStacji) return;
    const naglowek = ["Stacja", "Kraj", `Tankowań ${rankingStacji.rok}`,
      `Litry ${rankingStacji.rok}`, `Śr. cena netto EUR/L ${rankingStacji.rok}`];
    if (!rokTryb) naglowek.push(`Tankowań ${monthLabel(month)}`, `Cena netto EUR/L ${monthLabel(month)}`);
    const wiersze = [naglowek, ...rankingStacji.top.map(o => {
      const r = [o.nazwa, o.cc, String(o.n), o.l.toFixed(0), o.cena.toFixed(3)];
      if (!rokTryb) r.push(String(o.nM), o.cenaM ? o.cenaM.toFixed(3) : "");
      return r;
    })];
    const tsv = wiersze.map(r => r.join("\t")).join("\n");
    try {
      await navigator.clipboard.writeText(tsv);
      setTsvRankingu(null);
      showToast("✅ Ranking skopiowany — wklej do maila do opiekuna");
    } catch { setTsvRankingu(tsv); showToast("⚠️ Schowek zablokowany — skopiuj z pola pod tabelą"); }
  };

  // ── Podsumowanie miesiąca do Total_26 i do kosztów ────────────────────────
  // Świadomie liczone z `txs`, a NIE z `filtered`: zestawienie kosztowe musi objąć
  // oba produkty, wszystkie karty i wszystkie auta niezależnie od tego, co user
  // ustawił w filtrach widoku. Filtr na widoku zaniżyłby kwotę wpisywaną do arkusza.
  const podsumowanieMc = useMemo(() => {
    const auta = {};
    const karty = {};
    let storno = 0;
    for (const t of txs) {
      const a = auta[t.vehicleId] = auta[t.vehicleId] || { on: { l: 0, e: 0 }, adblue: { l: 0, e: 0 }, n: 0 };
      const k = t.product === "adblue" ? a.adblue : a.on;
      k.l += t.liters || 0;
      k.e += t.netEUR || 0;
      a.n++;
      const c = karty[t.card] = karty[t.card] || { e: 0, n: 0 };
      c.e += t.netEUR || 0; c.n++;
      if ((t.netEUR || 0) < 0) storno++;
    }
    const wiersze = Object.entries(auta)
      .map(([vid, o]) => ({ vid, ...o, razem: o.on.e + o.adblue.e }))
      .sort((a, b) => b.razem - a.razem);
    const suma = wiersze.reduce((s2, w) => ({
      onL: s2.onL + w.on.l, onE: s2.onE + w.on.e,
      abL: s2.abL + w.adblue.l, abE: s2.abE + w.adblue.e, razem: s2.razem + w.razem,
    }), { onL: 0, onE: 0, abL: 0, abE: 0, razem: 0 });
    return {
      wiersze, suma, storno,
      karty: Object.entries(karty).map(([card, o]) => ({ card, ...o })).sort((a, b) => b.e - a.e),
    };
  }, [txs]);

  // ── Suma z kart → Koszty + arkusz Total_26 ──
  const planKosztow = useMemo(() => (doKosztow && doKosztow.miesiac === month
    ? planKosztowPaliwa({ txs, costs, miesiac: month }) : null), [doKosztow, month, txs, costs]);
  const miesiacZamkniety = !rokTryb && !!month && new Date().toLocaleDateString("sv-SE") > ostatniDzien(month);

  const otworzDoKosztow = async () => {
    const [r, m] = month.split("-").map(Number);
    const poprzedni = m === 1 ? `${r - 1}-12` : `${r}-${String(m - 1).padStart(2, "0")}`;
    try {
      const snap = await getDocs(collection(db, "fuelTransactions", poprzedni, "tx"));
      setDoKosztow({ miesiac: month, brakKart: brakujaceKarty(txs, snap.docs.map(d => d.data())), zapis: false });
    } catch (e) { showToast("❌ Nie udało się sprawdzić poprzedniego miesiąca: " + (e?.message || "")); }
  };

  const wpiszDoKosztow = async () => {
    const rekordy = rekordyKosztow(planKosztow, { miesiac: month, nazwaKarty: k => CARDS[k]?.name || k,
      dodal: currentUser?.email || "", teraz: new Date().toISOString() });
    if (!rekordy.length) return;
    setDoKosztow(d => ({ ...d, zapis: true }));
    try {
      await onKosztyPaliwa(rekordy);
      showToast(`✅ Paliwo za ${monthLabel(month)} wpisane do Kosztów (${rekordy.length} poz.)`);
    } catch (e) {
      console.error("[Paliwo] koszty:", e);
      showToast("❌ " + (e?.message || "Nie zapisano"));
    }
    setDoKosztow(d => (d ? { ...d, zapis: false } : d));
  };

  // TSV — wkleja się wprost do arkusza jako tabela, nie jako jedna komórka
  const kopiujPodsumowanie = async () => {
    const wier = [
      ["Pojazd", "Litry ON", "ON netto EUR", "Litry AdBlue", "AdBlue netto EUR", "Razem EUR"],
      ...podsumowanieMc.wiersze.map(w => [plateOf(w.vid),
        w.on.l.toFixed(2), w.on.e.toFixed(2), w.adblue.l.toFixed(2), w.adblue.e.toFixed(2), w.razem.toFixed(2)]),
      ["RAZEM", podsumowanieMc.suma.onL.toFixed(2), podsumowanieMc.suma.onE.toFixed(2),
        podsumowanieMc.suma.abL.toFixed(2), podsumowanieMc.suma.abE.toFixed(2), podsumowanieMc.suma.razem.toFixed(2)],
    ];
    const tsv = wier.map(r => r.join("\t")).join("\n");
    try {
      await navigator.clipboard.writeText(tsv);
      setTsvRecznie(null);
      showToast("✅ Podsumowanie skopiowane — wklej do arkusza");
      return;
    } catch { /* brak https albo zgody na schowek — niżej pole do zaznaczenia */ }
    // Świadomie NIE window.prompt: bywa zablokowany i wtedy user nie dostaje NIC.
    setTsvRecznie(tsv);
    showToast("⚠️ Przeglądarka nie dała dostępu do schowka — zaznacz i skopiuj z pola pod tabelą");
  };

  // ── Trend cen: per miesiąc → per kraj (średnia ważona litrami) + średnia flotowa ──
  // Respektuje filtr PRODUKTU i KART; po autach jest fleet-wide (ceny to kwestia kraju/karty,
  // nie konkretnego auta — a filtr aut i tak dotyczy tylko bieżącego miesiąca).
  const trend = useMemo(() => {
    if (!trendData) return null;
    const monthsAsc = Object.keys(trendData).sort();
    const perMonth = {};
    for (const m of monthsAsc) {
      const byCC = {}; let fl = 0, fe = 0;
      for (const t of trendData[m]) {
        if (!fCards.has(t.card) || t.product !== product || t.netEUR == null) continue;
        const o = byCC[t.country] = byCC[t.country] || { l: 0, e: 0, n: 0 };
        o.l += t.liters || 0; o.e += t.netEUR || 0; o.n++;
        fl += t.liters || 0; fe += t.netEUR || 0;
      }
      perMonth[m] = { byCC, fleet: { l: fl, e: fe } };
    }
    const countries = [...new Set(monthsAsc.flatMap(m => Object.keys(perMonth[m].byCC)))].sort();
    return { monthsAsc, perMonth, countries };
  }, [trendData, fCards, product]);

  // ── Wnioski (te same reguły co w makiecie, liczone z danych) ──
  const insights = useMemo(() => {
    const out = [];
    if (!filtered.length) return out;
    const big = byCountry.filter(c => c.l >= 100).sort((a, b) => a.p - b.p);
    if (big.length > 1) {
      const cheap = big[0];
      const ranked = big.map(c => ({ ...c, imp: c.l * (c.p - cheap.p) })).sort((a, b) => b.imp - a.imp);
      const top = ranked[0];
      if (top.imp > 0) {
        out.push(["🔴", `Największa dźwignia: <b>${top.cc}</b> — ${litr(top.l)} po <b>${p3(top.p)} €/L</b> `
          + `(${Math.round(top.l / totals.l * 100)}% litrów), o ${p3(top.p - cheap.p)} €/L drożej niż najtańszy `
          + `<b>${cheap.cc} ${p3(cheap.p)}</b>. Nadpłata vs ${cheap.cc}: <b>${eur(top.imp)}</b>.`]);
        const move = Math.min(300, Math.round(top.l * 0.25));
        out.push(["💡", `Gdyby <b>${move} L</b> z ${top.cc} udało się zatankować w ${cheap.cc} — `
          + `<b>−${eur(move * (top.p - cheap.p))}</b> na tej samej ilości paliwa.`]);
      }
    }
    // karta droższa od alternatywy w tym samym kraju
    const perCC = {};
    for (const t of filtered) {
      const c = perCC[t.country] = perCC[t.country] || {};
      const o = c[t.card] = c[t.card] || { l: 0, e: 0 };
      o.l += t.liters; o.e += t.netEUR;
    }
    let best = null;
    for (const [cc, cards] of Object.entries(perCC)) {
      const arr = Object.entries(cards).filter(([, o]) => o.l >= 40)
        .map(([k, o]) => ({ k, p: o.e / o.l, l: o.l })).sort((a, b) => a.p - b.p);
      if (arr.length < 2) continue;
      const gain = (arr[arr.length - 1].p - arr[0].p) * arr[arr.length - 1].l;
      if (!best || gain > best.gain) best = { cc, cheap: arr[0], exp: arr[arr.length - 1], gain };
    }
    if (best) out.push(["💳", `W <b>${best.cc}</b> karta <b>${CARDS[best.exp.k].name}</b> jest droższa od `
      + `<b>${CARDS[best.cheap.k].name}</b> o ${p3(best.exp.p - best.cheap.p)} €/L — na ${litr(best.exp.l)} `
      + `to <b>${eur(best.gain)}</b> różnicy.`]);
    // najgorsze pojedyncze tankowanie względem średniej kraju
    const ccAvg = Object.fromEntries(byCountry.map(c => [c.cc, c.p]));
    const dev = filtered.map(t => ({ t, d: (t.pricePerLNet || 0) - (ccAvg[t.country] || 0) }))
      .sort((a, b) => b.d - a.d)[0];
    if (dev && dev.d > 0.05) out.push(["⚠️", `Najgorsze tankowanie: <b>${dev.t.ts.slice(8, 10)}.${dev.t.ts.slice(5, 7)}</b> `
      + `${esc(dev.t.plate)}, ${esc(dev.t.station)} (${esc(dev.t.country)}) — ${p3(dev.t.pricePerLNet)} €/L, o <b>+${p3(dev.d)}</b> `
      + `powyżej średniej kraju. Koszt odchyłki: ${eur(dev.d * dev.t.liters)}.`]);
    // spalanie — kto odstaje (vs ŚREDNIA POZOSTAŁYCH, nie vs minimum)
    if (product === "on" && country === "all") {
      const sp = byVehicle.filter(v => v.l100).sort((a, b) => b.l100 - a.l100);
      if (sp.length > 1) {
        const w = sp[0], rest = sp.slice(1);
        const avg = rest.reduce((a, x) => a + x.l100, 0) / rest.length;
        if (w.l100 > avg) {
          const over = (w.l100 - avg) / 100 * w.km;
          out.push(["⛽", `Spalanie: <b>${esc(plateOf(w.vid))} ${w.l100.toFixed(1)} L/100</b> vs średnia pozostałych `
            + `${avg.toFixed(1)} (${rest.map(x => `${esc(plateOf(x.vid))} ${x.l100.toFixed(1)}`).join(" · ")}). `
            + `Nadwyżka na jego ${Math.round(w.km).toLocaleString("pl-PL")} km: `
            + `<b>${Math.round(over)} L ≈ ${eur(over * (w.e / w.l))}</b>.`]);
        }
      }
      const noKm = byVehicle.filter(v => !v.km);
      if (noKm.length) out.push(["📐", `Brak km za ten miesiąc: ${noKm.map(v => esc(plateOf(v.vid))).join(", ")} — `
        + `spalanie nieliczone. Wpisz km z raportu w tabeli poniżej.`]);
      const ad = txs.filter(t => t.product === "adblue" && (fCars.size === 0 || fCars.has(t.vehicleId)));
      if (ad.length) {
        const al = ad.reduce((s, t) => s + t.liters, 0), ae = ad.reduce((s, t) => s + t.netEUR, 0);
        out.push(["🧪", `AdBlue osobno: <b>${litr(al)}</b> za ${eur(ae)} (${p3(ae / al)} €/L), ${ad.length} transakcji `
          + `— ${(al / totals.l * 100).toFixed(1)}% litrów diesla.`]);
      }
    }
    return out;
  }, [filtered, byCountry, byVehicle, totals, product, country, txs, fCars]); // eslint-disable-line react-hooks/exhaustive-deps

  // ══════════════════════════════════════════════════════════════════
  // MAPA
  // ══════════════════════════════════════════════════════════════════
  useEffect(() => {
    const L = window.L;
    if (!L || !mapRef.current || mapObj.current) return;
    const m = L.map(mapRef.current, { zoomControl: true }).setView([48.5, 8], 5);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
      { attribution: "© OpenStreetMap", maxZoom: 19 }).addTo(m);
    layerRef.current = L.layerGroup().addTo(m);
    m.on("zoomend", () => {
      const el = mapRef.current;
      if (el) el.classList.toggle("paliwo-nolbl", m.getZoom() < 6);
    });
    mapObj.current = m;
    setTimeout(() => m.invalidateSize(), 120);
    return () => { try { m.remove(); } catch { /* noop */ } mapObj.current = null; };
  }, []);

  useEffect(() => {
    const L = window.L, m = mapObj.current, layer = layerRef.current;
    if (!L || !m || !layer) return;
    layer.clearLayers();
    // JEDNA PINEZKA NA STACJĘ, nie na transakcję. Wcześniej każde tankowanie było osobnym
    // punktem, a powtórzenia w tym samym miejscu rozrzucało się losowo do ~5 km, żeby się nie
    // zasłaniały — przy jednym miesiącu niewidoczne, przy całym roku 11 wizyt na jednej stacji
    // robiło się kilkanaście pinezek w różnych miejscach (zgłoszone 17.09.2026).
    const pts = filtered.filter(t => t.lat && t.lng);
    const grupy = new Map();
    for (const t of pts) {
      const k = stationKey(t);
      const g = grupy.get(k) || { klucz: k, station: t.station || t.address || "—", country: t.country,
        lat: t.lat, lng: t.lng, l: 0, e: 0, n: 0, txids: new Set(), karty: new Set(),
        auta: new Set(), produkty: new Set(), od: t.ts, do: t.ts, tx: [] };
      g.l += t.liters; g.e += t.netEUR || 0; g.n++;
      g.tx.push(t);
      g.txids.add(t.id); g.karty.add(t.card); g.auta.add(t.plate);
      g.produkty.add(t.product === "on" ? "Diesel" : "AdBlue");
      if (t.ts < g.od) g.od = t.ts;
      if (t.ts > g.do) g.do = t.ts;
      grupy.set(k, g);
    }
    const lista = [...grupy.values()].map(g => ({ ...g, cena: g.l ? g.e / g.l : 0 }));

    // Rozsuwamy TYLKO różne stacje, które wypadły w tym samym punkcie siatki — i o ~400 m,
    // a nie o kilka kilometrów. Ta sama stacja nigdy się już nie rozjeżdża.
    const kolizje = {};
    for (const g of lista) {
      const k = `${g.lat.toFixed(3)},${g.lng.toFixed(3)}`;
      const n = (kolizje[k] = (kolizje[k] || 0) + 1) - 1;
      const lat = g.lat + (n ? 0.004 * Math.cos(n * 2.2) : 0);
      const lng = g.lng + (n ? 0.005 * Math.sin(n * 2.2) : 0);
      const karta = g.karty.size === 1 ? [...g.karty][0] : null;
      const color = karta ? (CARDS[karta]?.color || "#666") : "#6e6e73";   // szary = kilka kart

      // Pinezka z dystrybutorem. Wielkość = SUMA LITRÓW na stacji (tak jak przy kółkach —
      // decyzja usera 18.09: „ilość litrów zostaje bez zmian"); liczba tankowań idzie do
      // etykiety jako ×N. Pierwiastek, żeby 600 L nie zasłaniało regionu; 22–50 px.
      const w = Math.round(Math.max(22, Math.min(50, 16 + Math.sqrt(g.l) * 1.4)));
      const h = Math.round(w * 1.5);
      const ikona = L.divIcon({
        className: "paliwo-pinezka",
        iconSize: [w, h], iconAnchor: [w / 2, h],
        popupAnchor: [0, -h + 4], tooltipAnchor: [0, -h + 2],
        html: `<svg width="${w}" height="${h}" viewBox="0 0 24 36" style="display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))">`
          + `<path d="M12 .8C5.8.8.8 5.8.8 12c0 8.6 11.2 23 11.2 23S23.2 20.6 23.2 12C23.2 5.8 18.2.8 12 .8z" fill="${color}" stroke="#fff" stroke-width="1.6"/>`
          + `<rect x="7.2" y="6.4" width="7" height="11.4" rx="1.1" fill="#fff"/>`
          + `<rect x="8.6" y="8" width="4.2" height="3.2" rx=".5" fill="${color}"/>`
          + `<path d="M14.2 9.6h1.6c.6 0 1 .4 1 1v4.6c0 .7.5 1.2 1.1 1.2s1.1-.5 1.1-1.2V9.8l-1.9-2" fill="none" stroke="#fff" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>`
          + `</svg>`,
      });
      // Mniejsze pinezki NAD większymi — duża i tak wystaje spod małej, odwrotnie mała by znikła
      const mk = L.marker([lat, lng], { icon: ikona, zIndexOffset: -Math.round(g.l), riseOnHover: true }).addTo(layer);
      // Popup = tabela tankowań na tej stacji. Rozmiar: 300–380 px szerokości, a przy
      // wielu wierszach przewijanie od ~9 pozycji (maxHeight) — tak, żeby cała tabela
      // mieściła się obok pinezki i nie zasłaniała połowy mapy przy stacji ×11.
      const naj = [...g.tx].sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
      const td = "padding:3px 6px;border-top:1px solid #f2f2f7;white-space:nowrap";
      const wiersze = naj.map(t => `<tr>`
        + `<td style="${td};color: #6e6e73">${String(t.ts).slice(8, 10)}.${String(t.ts).slice(5, 7)}${rokTryb ? "." + String(t.ts).slice(2, 4) : ""}</td>`
        + `<td style="${td}"><b>${esc(t.plate)}</b><div style="font-size:11px;color: #86868b">${esc(driverAt(t.vehicleId, t.ts))}</div></td>`
        + `<td style="${td};text-align:right">${Math.round(t.liters)} L</td>`
        + `<td style="${td};text-align:right"><b>${eur(t.netEUR)}</b><div style="font-size:11px;color: #86868b">${p3(t.pricePerLNet)} €/L</div></td>`
        + `</tr>`).join("");
      mk.bindPopup(
        `<div style="font:13px/1.45 -apple-system,sans-serif">`
        + `<div style="font-weight:600;font-size:14px">${FLAG[g.country] || ""} ${esc(g.station)}</div>`
        + `<div style="color: #6e6e73;font-size:12px;margin:2px 0 8px">`
        + `${[...g.karty].map(k2 => CARDS[k2]?.name || k2).join(", ")} · ${[...g.produkty].join(", ")}</div>`
        + `<div style="display:flex;gap:14px;margin-bottom:8px;font-size:12.5px">`
        + `<div><b>${g.n}×</b> <span style="color: #86868b">tankowań</span></div>`
        + `<div><b>${Math.round(g.l).toLocaleString("pl-PL")} L</b></div>`
        + `<div><b>${eur(g.e)}</b></div>`
        + `<div style="color: #86868b">śr. <b style="color:#1d1d1f">${p3(g.cena)}</b> €/L</div></div>`
        + `<div style="max-height:260px;overflow-y:auto;border:1px solid #f2f2f7;border-radius:8px">`
        + `<table style="width:100%;border-collapse:collapse;font-size:12.5px">`
        + `<thead><tr style="position:sticky;top:0;background:#f9f9fb;color: #86868b;font-size:10.5px;text-transform:uppercase;letter-spacing:.03em">`
        + `<th style="padding:4px 6px;text-align:left">Data</th><th style="padding:4px 6px;text-align:left">Kto</th>`
        + `<th style="padding:4px 6px;text-align:right">Litry</th><th style="padding:4px 6px;text-align:right">Za ile</th></tr></thead>`
        + `<tbody>${wiersze}</tbody></table></div>`
        + `</div>`,
        // 340 px: „Volodymyr Lukashuchuk" mieści się w jednej linii, więc wiersz ma ~32 px
        // i w oknie 260 px widać ~7 tankowań. Górny margines 70 px — pod przełącznikiem
        // „Etykiety" w rogu mapy, który inaczej zasłaniał tytuł stacji.
        { minWidth: 340, maxWidth: 400, autoPanPaddingTopLeft: [20, 70], autoPanPaddingBottomRight: [20, 20] });
      if (labelMode !== "none") {
        const txt = labelMode === "price" ? p3(g.cena) : `${Math.round(g.l)} L`;
        mk.bindTooltip(
          `<span style="background:#fff;border:1.5px solid ${color};border-radius:8px;padding:1px 5px;`
          + `font:600 11px/1.5 -apple-system,sans-serif;color: #1d1d1f;white-space:nowrap;`
          + `box-shadow:0 1px 4px rgba(0,0,0,.18)">${txt}${g.n > 1 ? `<span style="color: #86868b"> ×${g.n}</span>` : ""}</span>`,
          { permanent: true, direction: "top", offset: [0, -4], className: "paliwo-pin" });
      }
      mk._txids = g.txids;
      mk._stationKey = g.klucz;
    }
    if (lista.length) {
      try { m.fitBounds(L.latLngBounds(lista.map(g => [g.lat, g.lng])).pad(0.12)); } catch { /* noop */ }
    }
    const el = mapRef.current;
    if (el) el.classList.toggle("paliwo-nolbl", m.getZoom() < 6);
    // driverAt zależy tylko od `vehicles` — dodanie samej funkcji przebudowywałoby
    // wszystkie pinezki przy każdym renderze
  }, [filtered, labelMode, rokTryb, vehicles]); // eslint-disable-line react-hooks/exhaustive-deps

  // Skok do stacji na mapie — z listy tankowań albo z rankingu stacji.
  // Zoom 13, nie 9: przy 9 widać region wielkości 100 km, czyli NIE widać, gdzie
  // stacja stoi. Brak współrzędnych kończył się wcześniej cichym niczym — teraz toast,
  // bo user klika i ma prawo wiedzieć, dlaczego nic się nie stało.
  const flyTo = t => {
    const m = mapObj.current;
    if (!m) return;
    if (!t.lat || !t.lng) {
      showToast(`📍 ${t.station || "Ta stacja"} nie ma jeszcze współrzędnych — nie pokażę jej na mapie`);
      return;
    }
    mapRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    // Szukamy pinezki po id transakcji, a gdy się nie znajdzie — po stacji. Popup dopiero
    // po dolocie (otwierany w trakcie animacji Leaflet zamyka), ale z zapasem czasowym:
    // gdy mapa już stoi w tym miejscu, `moveend` nie przychodzi i popup by się nie otworzył.
    const klucz = t.stationKey || stationKey(t);
    let otwarte = false;
    const otworz = () => {
      if (otwarte) return;
      otwarte = true;
      let cel = null;
      layerRef.current?.eachLayer(l => { if (!cel && t.id && l._txids?.has(t.id)) cel = l; });
      if (!cel) layerRef.current?.eachLayer(l => { if (!cel && l._stationKey === klucz) cel = l; });
      cel?.openPopup();
    };
    m.once("moveend", otworz);                       // najpierw nasłuch, potem lot
    m.flyTo([t.lat, t.lng], 13, { duration: 0.8 });
    setTimeout(otworz, 1100);
  };

  // ══════════════════════════════════════════════════════════════════
  // IMPORT
  // ══════════════════════════════════════════════════════════════════
  const handleFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setImportState({ phase: "parsing", files: files.map(f => f.name) });
    try {
      const XLSX = window.XLSX || await new Promise((res, rej) => {
        const s = document.createElement("script");
        s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
        s.onload = () => res(window.XLSX);
        s.onerror = () => rej(new Error("Nie udało się wczytać biblioteki XLSX"));
        document.head.appendChild(s);
      });

      // Kraje stacji Andamur znane z wcześniejszych geokodów (żeby VAT był poprawny)
      const stationCountry = {};
      try {
        const cached = await getDocs(collection(db, "fuelStations"));
        cached.forEach(d => {
          const x = d.data();
          if (x.station && x.country) stationCountry[String(x.station).toLowerCase()] = x.country;
        });
      } catch { /* brak cache = domyślne */ }

      let raw = [];
      const detected = [];
      for (const f of files) {
        let kind = null, rows = [];
        if (/\.csv$/i.test(f.name)) {
          // CSV własnym parserem, NIE przez XLSX: jego zgadywanie formatu potrafi
          // zjeść przecinek dziesiętny (376,66 → 37666) i pogubić wiersze.
          const r = detectAndParse(csvToAoa(tekstCsv(await f.arrayBuffer())), stationCountry);
          kind = r.kind; rows = r.rows;
        } else {
          const wb = XLSX.read(await f.arrayBuffer(), { type: "array", cellDates: true });
          // Jeden skoroszyt może zbierać raporty KILKU kart (wygodny plik zbiorczy na
          // miesięczny import). Dawniej pętla robiła `break` na pierwszym arkuszu z
          // transakcjami — chroniło to przed skoroszytem, w którym te same transakcje
          // leżą dwa razy (np. arkusz szczegółowy + przestawny), ale przy pliku zbiorczym
          // wczytywała się tylko jedna karta. Teraz bierzemy KAŻDY rodzaj karty, ale
          // każdy tylko RAZ — ochrona przed duplikatem zostaje, zbiorczy plik działa.
          const widzianeKarty = new Set();
          for (const sn of wb.SheetNames) {
            const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: "" });
            const r = detectAndParse(aoa, stationCountry);
            if (!r.kind) continue;
            if (!kind) kind = r.kind;
            if (!r.rows.length || widzianeKarty.has(r.kind)) continue;
            widzianeKarty.add(r.kind);
            rows = rows.concat(r.rows);
          }
          if (widzianeKarty.size > 1) kind = [...widzianeKarty].join(" + ");
        }
        detected.push({ name: f.name, kind, count: rows.length });
        raw = raw.concat(rows);
      }
      if (!raw.length) {
        setImportState({ phase: "error", detected, msg: "Nie rozpoznałem żadnych transakcji. Czy to raporty Eurowag / E100 / Andamur?" });
        return;
      }

      // Storno (kwota ujemna) kasuje pasujące tankowanie z tego samego importu.
      // Bez tego korekta wchodziła jako kolejne tankowanie — patrz nettujStorno.
      const netto = nettujStorno(raw);
      raw = netto.rows;

      // Dopasowanie do floty + odrzucenie obcych rejestracji
      const { mapped: naszeAuta, skipped } = dopasujDoFloty(raw, vehicles);
      let mapped = naszeAuta;

      // FX → netto EUR (NBP z dnia transakcji)
      setImportState({ phase: "fx", detected, total: mapped.length });
      const fxMissing = [];
      const przeliczone = [];
      for (const t of mapped) {
        const day = t.ts.slice(0, 10);
        const [rc, re] = t.currency === "EUR" ? [1, 1]
          : await Promise.all([nbpRate(t.currency, day), nbpRate("EUR", day)]);
        const o = przeliczTransakcje(t, rc, re);
        if (o.netEUR == null) fxMissing.push(`${t.currency} ${day}`);
        przeliczone.push(o);
      }
      mapped = przeliczone;
      mapped = mapped.filter(t => t.netEUR != null);

      // Dedup względem bazy — per miesiąc, żeby nie czytać całej kolekcji
      setImportState({ phase: "dedup", detected, total: mapped.length });
      const byMonth = {};
      for (const t of mapped) (byMonth[t.month] = byMonth[t.month] || []).push(t);
      const existing = new Set();
      for (const m of Object.keys(byMonth)) {
        const snap = await getDocs(collection(db, "fuelTransactions", m, "tx"));
        snap.forEach(d => existing.add(`${m}/${d.id}`));
      }
      const fresh = mapped.filter(t => !existing.has(`${t.month}/${t.id}`));
      const dupes = mapped.length - fresh.length;

      setImportState({
        phase: "preview", detected, fresh, dupes, skipped: [...new Set(skipped)], fxMissing: [...new Set(fxMissing)],
        storno: netto.sparowane,
        stornoOsierocone: netto.osierocone
          .filter(t => !SKIP_PLATE.test(norm(t.plateRaw)))
          .map(t => `${t.ts.slice(0, 10)} ${t.plateRaw} ${t.product} ${Math.abs(t.grossLocal).toFixed(2)} ${t.currency}`),
        summary: Object.entries(byMonth).map(([m, arr]) => ({
          month: m, n: arr.length,
          liters: arr.filter(t => t.product === "on").reduce((s, t) => s + t.liters, 0),
          eur: arr.reduce((s, t) => s + (t.netEUR || 0), 0),
        })).sort((a, b) => a.month.localeCompare(b.month)),
      });
    } catch (e) {
      console.error("[Paliwo] import:", e);
      setImportState({ phase: "error", msg: e?.message || "Błąd parsowania" });
    }
  };

  const confirmImport = async () => {
    const st = importState;
    if (!st?.fresh?.length) return;
    try {
      setImportState({ ...st, phase: "geocoding", progress: [0, 0] });
      const geo = await geocodeStations(st.fresh, (d, tot) =>
        setImportState(s => ({ ...s, phase: "geocoding", progress: [d, tot] })));

      setImportState(s => ({ ...s, phase: "saving" }));
      const monthsTouched = new Set();
      for (let i = 0; i < st.fresh.length; i += 400) {
        const batch = writeBatch(db);
        for (const t of st.fresh.slice(i, i + 400)) {
          const g = geo.get(stationKey(t)) || {};
          monthsTouched.add(t.month);
          // Andamur nie ma kraju w raporcie → bierzemy kraj z geokodu (autorytatywny) i przeliczamy
          // netto właściwym VAT. Waluta Andamura = EUR, więc netEUR = netLocal.
          let country = t.country, netLocal = t.netLocal, netEUR = t.netEUR, pricePerLNet = t.pricePerLNet;
          if (t.card === "andamur" && g.country) {
            country = g.country;
            netLocal = t.grossLocal / (1 + (VAT[country] ?? 0.21));
            netEUR = netLocal;
            pricePerLNet = t.liters ? netLocal / t.liters : t.pricePerLNet;
          }
          batch.set(doc(db, "fuelTransactions", t.month, "tx", t.id), {
            card: t.card, vehicleId: t.vehicleId, plate: t.plate, ts: t.ts, month: t.month,
            country: country || null, station: t.station || "", address: t.address || "",
            product: t.product, liters: t.liters, currency: t.currency,
            netLocal, grossLocal: t.grossLocal, netEUR,
            pricePerLNet, lat: g.lat ?? null, lng: g.lng ?? null,
            importedAt: new Date().toISOString(), importedBy: currentUser?.email || null,
          });
        }
        await batch.commit();
      }
      for (const m of monthsTouched) {
        await setDoc(doc(db, "fuelTransactions", m), { month: m, updatedAt: new Date().toISOString() }, { merge: true });
      }
      logAction("import", "fuelTransactions", { count: st.fresh.length, months: [...monthsTouched] });
      showToast(`✅ Zaimportowano ${st.fresh.length} tankowań${st.dupes ? ` (pominięto ${st.dupes} duplikatów)` : ""}`);
      setTrendData(null);   // świeży miesiąc → unieważnij cache trendu, doliczy się przy otwarciu
      setImportState(null);
      setShowImport(false);
      const ms = [...new Set([...months, ...monthsTouched])].sort().reverse();
      setMonths(ms);
      setMonth(m => (monthsTouched.has(m) ? m : [...monthsTouched].sort().reverse()[0]) || m);
      // wymuś przeładowanie widoku wybranego miesiąca
      const target = [...monthsTouched].sort().reverse()[0];
      if (target) {
        const snap = await getDocs(collection(db, "fuelTransactions", target, "tx"));
        setTxs(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      }
    } catch (e) {
      console.error("[Paliwo] save:", e);
      showToast("❌ Zapis nie udał się: " + (e?.message || ""));
      setImportState(s => ({ ...s, phase: "preview" }));
    }
  };

  // ── Ręczne km z raportu panelu (źródło nadrzędne, CF tego nie nadpisze) ──
  const saveKm = async (vid) => {
    if (rokTryb) { showToast("❌ km wpisuje się w konkretnym miesiącu, nie w widoku rocznym"); return; }
    const val = parseFloat(String(kmEdit[vid] ?? "").replace(",", "."));
    if (!isFinite(val) || val <= 0) { showToast("❌ Podaj km jako liczbę"); return; }
    try {
      const cur = (await getDoc(doc(db, "vehicleKmMonthly", month))).data() || {};
      const vs = { ...(cur.vehicles || {}) };
      vs[vid] = { ...(vs[vid] || {}), km: Math.round(val * 100) / 100, plate: plateOf(vid),
        source: "report", note: "wpisane ręcznie z raportu panelu", updatedBy: currentUser?.email || null };
      await setDoc(doc(db, "vehicleKmMonthly", month), { month, vehicles: vs, updatedAt: new Date().toISOString() }, { merge: true });
      setKmMonthly(vs);
      setKmEdit(p => ({ ...p, [vid]: "" }));
      logAction("update", "vehicleKmMonthly", { month, vehicleId: vid, km: val });
      showToast("✅ km zapisane");
    } catch (e) { showToast("❌ " + (e?.message || "Nie zapisano")); }
  };

  const toggle = (setter, set, key) => {
    const next = new Set(set);
    next.has(key) ? next.delete(key) : next.add(key);
    setter(next);
  };

  const chip = (active, onClick, label, color) => (
    <button key={label} onClick={onClick}
      className="px-3 py-1.5 rounded-full text-xs font-medium border transition-all"
      style={active
        ? { background: color || "#0071e3", borderColor: color || "#0071e3", color: "#fff" }
        : { background: "#fafafa", borderColor: "#e5e5ea", color: "#6e6e73" }}>
      {label}
    </button>
  );

  const monthLabel = m => {
    if (!m) return "—";
    if (m.length === 4) return `cały rok ${m}`;
    const NM = ["styczeń","luty","marzec","kwiecień","maj","czerwiec","lipiec","sierpień","wrzesień","październik","listopad","grudzień"];
    return `${NM[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
  };

  return (
    <div className="space-y-4">
      <style>{`
        .paliwo-nolbl .leaflet-tooltip.paliwo-pin { display: none; }
        .leaflet-tooltip.paliwo-pin { background: transparent; border: 0; box-shadow: none; padding: 0; }
        .leaflet-tooltip.paliwo-pin::before { display: none; }
        .paliwo-pinezka { background: transparent; border: 0; }
      `}</style>

      {/* ── Nagłówek ── */}
      <div className="bg-white rounded-2xl border border-gray-100 p-4 flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[180px]">
          <div className="text-[11px] uppercase tracking-wide text-gray-500">VBS Transport · flota</div>
          <h2 className="text-lg font-semibold text-gray-900">⛽ Paliwo</h2>
        </div>
        <select value={month} onChange={e => setMonth(e.target.value)}
          className="px-3 py-2 rounded-xl border border-gray-200 bg-gray-50 text-sm">
          {months.length === 0 && <option value="">brak danych</option>}
          {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          {lata.length > 0 && <option disabled>──────────</option>}
          {lata.map(r => (
            <option key={r} value={r}>
              {monthLabel(r)} ({months.filter(m => m.slice(0, 4) === r).length} mc)
            </option>
          ))}
        </select>
        {months.length > 0 && (
          <button onClick={() => setShowTrend(s => !s)}
            className="px-4 py-2 rounded-xl text-sm font-medium border transition-all"
            style={showTrend
              ? { background: "#0071e3", borderColor: "#0071e3", color: "#fff" }
              : { background: "#fff", borderColor: "#e5e5ea", color: "#1d1d1f" }}>
            📊 Trend cen
          </button>
        )}
        {txs.length > 0 && (
          <button onClick={() => setShowSummary(v => !v)}
            className="px-4 py-2 rounded-xl text-sm font-medium border transition-all"
            style={showSummary
              ? { background: "#0071e3", borderColor: "#0071e3", color: "#fff" }
              : { background: "#fff", borderColor: "#e5e5ea", color: "#1d1d1f" }}>
            📋 Podsumowanie {rokTryb ? "roku" : "miesiąca"}
          </button>
        )}
        {canEdit && (
          <button onClick={() => { setShowImport(true); setImportState(null); }}
            className="px-4 py-2 rounded-xl text-sm font-medium text-white"
            style={{ background: "#0071e3" }}>
            📥 Importuj raporty kart
          </button>
        )}
      </div>

      {/* Raport Eurowagu przychodzi sam raz w tygodniu; brak przez 2 tygodnie = coś przestało działać */}
      {autoRaport && (() => {
        const dni = Math.floor((Date.now() - new Date(autoRaport.kiedy).getTime()) / 86400000);
        const dawno = dni > 14;
        return (
          <div className={`rounded-xl px-4 py-2 text-xs ${dawno ? "bg-amber-50 text-amber-800" : "bg-gray-50 text-gray-600"}`}>
            {dawno ? "⚠️ Od " + dni + " dni nie przyszedł raport Eurowag" : "📬 Ostatni raport Eurowag z maila"}: {new Date(autoRaport.kiedy).toLocaleDateString("pl-PL")}
            {autoRaport.pominiete?.length > 0 && <> · pominięte rejestracje: <b>{autoRaport.pominiete.join(", ")}</b></>}
          </div>
        );
      })()}

      {/* ── IMPORT ── */}
      {showImport && (
        <div className="bg-white rounded-2xl border border-gray-100 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-gray-900">📥 Import raportów kart paliwowych</h3>
            <button onClick={() => { setShowImport(false); setImportState(null); }}
              className="text-sm text-gray-500 hover:text-gray-600">Zamknij ✕</button>
          </div>
          <p className="text-xs text-gray-500 leading-relaxed">
            Wrzuć raporty miesięczne — <b>Eurowag</b> (EW_Export), <b>E100</b> (transaction-…), <b>Tankpool</b> (transaktionen-…) i <b>Andamur</b> (MOJE ZUŻYCIE).
            Można wszystkie naraz; format rozpoznaję po nagłówkach. Kwoty przeliczam na <b>netto w EUR</b> kursem NBP z dnia
            transakcji. Ten sam plik wgrany dwa razy nie zrobi duplikatów.
          </p>
          <input type="file" multiple accept=".xlsx,.xls,.csv"
            onChange={e => handleFiles(e.target.files)}
            className="block w-full text-sm text-gray-600 file:mr-3 file:px-4 file:py-2 file:rounded-xl file:border-0 file:text-sm file:font-medium file:bg-blue-50 file:text-blue-700" />

          {importState?.phase === "parsing" && <div className="text-sm text-gray-500">⏳ Czytam pliki…</div>}
          {importState?.phase === "fx" && <div className="text-sm text-gray-500">💱 Pobieram kursy NBP z dni transakcji ({importState.total} pozycji)…</div>}
          {importState?.phase === "dedup" && <div className="text-sm text-gray-500">🔍 Sprawdzam duplikaty…</div>}
          {importState?.phase === "geocoding" && (
            <div className="text-sm text-gray-500">
              📍 Geokoduję stacje {importState.progress?.[0]}/{importState.progress?.[1]} — nowe pytam Nominatim (1/s), znane biorę z cache…
            </div>
          )}
          {importState?.phase === "saving" && <div className="text-sm text-gray-500">💾 Zapisuję…</div>}
          {importState?.phase === "error" && (
            <div className="text-sm text-red-700 bg-red-50 rounded-xl p-3">❌ {importState.msg}</div>
          )}

          {importState?.detected && (
            <div className="text-xs text-gray-600 space-y-1">
              {importState.detected.map(d => (
                <div key={d.name}>
                  {d.kind ? `✅ ${CARDS[d.kind]?.name || d.kind}` : "❓ nierozpoznany"} — {d.name} ({d.count} transakcji)
                </div>
              ))}
            </div>
          )}

          {importState?.phase === "preview" && (
            <div className="space-y-3">
              <div className="rounded-xl border border-gray-100 overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-[11px] uppercase tracking-wide text-gray-500">
                    <tr><th className="text-left px-3 py-2">Miesiąc</th><th className="text-right px-3 py-2">Transakcji</th>
                      <th className="text-right px-3 py-2">Litry ON</th><th className="text-right px-3 py-2">Netto</th></tr>
                  </thead>
                  <tbody>
                    {importState.summary.map(s => (
                      <tr key={s.month} className="border-t border-gray-100">
                        <td className="px-3 py-2">{monthLabel(s.month)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{s.n}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{litr(s.liters)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{eur(s.eur)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="text-xs text-gray-600 space-y-1">
                <div>➕ Nowych do zapisania: <b>{importState.fresh.length}</b>
                  {importState.dupes > 0 && <> · 🔁 duplikatów pominiętych: <b>{importState.dupes}</b></>}</div>
                {importState.skipped?.length > 0 && (
                  <div>⏭️ Pominięte rejestracje (poza flotą): {importState.skipped.join(", ")}</div>
                )}
                {importState.fxMissing?.length > 0 && (
                  <div className="text-amber-700">⚠️ Brak kursu NBP dla: {importState.fxMissing.join(", ")} — te pozycje pominięte.</div>
                )}
                {importState.storno > 0 && (
                  <div>↩️ Storno rozliczone: <b>{importState.storno}</b> — korekta i wycofane tankowanie wypadły z importu.</div>
                )}
                {importState.stornoOsierocone?.length > 0 && (
                  <div className="text-amber-700">
                    ⚠️ Storno bez pary w pliku ({importState.stornoOsierocone.length}) — wejdą jako pozycje ujemne i odejmą
                    tankowania z wcześniejszych importów: {importState.stornoOsierocone.join(" · ")}
                  </div>
                )}
              </div>
              <button onClick={confirmImport} disabled={!importState.fresh.length}
                className="px-4 py-2 rounded-xl text-sm font-medium text-white disabled:opacity-40"
                style={{ background: "#0071e3" }}>
                Zapisz {importState.fresh.length} tankowań →
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── PODSUMOWANIE MIESIĄCA — liczby do Total_26 i do kosztów ── */}
      {showSummary && (
        <div className="bg-white rounded-2xl border border-gray-100 p-4">
          <div className="flex items-start justify-between mb-3 gap-2">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-gray-500 font-semibold">
                📋 Podsumowanie — {monthLabel(month)}, netto EUR
              </div>
              <div className="text-[11px] text-gray-500">
                Wszystkie karty i oba produkty, <b>niezależnie od filtrów widoku</b>. Kursy NBP z dnia transakcji.
                {rokTryb && <> Suma <b>{months.filter(m => m.slice(0, 4) === month).length} miesięcy</b> tego roku.</>}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onKosztyPaliwa && !rokTryb && (
                <button onClick={otworzDoKosztow} disabled={!miesiacZamkniety}
                  title={miesiacZamkniety ? "" : "Dostępne po zakończeniu miesiąca, gdy są raporty wszystkich kart"}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-200 text-gray-800 disabled:opacity-50">
                  💳 Wpisz do Kosztów
                </button>
              )}
              <button onClick={kopiujPodsumowanie}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-white" style={{ background: "#0071e3" }}>
                📋 Kopiuj tabelę
              </button>
              <button onClick={() => setShowSummary(false)} className="text-sm text-gray-500 hover:text-gray-600">Zwiń ✕</button>
            </div>
          </div>

          <div className="rounded-xl border border-gray-100 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-[11px] uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="text-left px-3 py-2">Pojazd</th>
                  <th className="text-right px-3 py-2">Litry ON</th>
                  <th className="text-right px-3 py-2">ON netto</th>
                  <th className="text-right px-3 py-2">Litry AdBlue</th>
                  <th className="text-right px-3 py-2">AdBlue netto</th>
                  <th className="text-right px-3 py-2">Razem</th>
                </tr>
              </thead>
              <tbody>
                {podsumowanieMc.wiersze.map(w => (
                  <tr key={w.vid} className="border-t border-gray-100">
                    <td className="px-3 py-2 font-medium text-gray-900">{plateOf(w.vid)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{litr(w.on.l)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{eur(w.on.e)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-gray-500">{w.adblue.l ? litr(w.adblue.l) : "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-gray-500">{w.adblue.e ? eur(w.adblue.e) : "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold">{eur(w.razem)}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-gray-200 bg-gray-50 font-semibold">
                  <td className="px-3 py-2">RAZEM</td>
                  <td className="px-3 py-2 text-right tabular-nums">{litr(podsumowanieMc.suma.onL)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{eur(podsumowanieMc.suma.onE)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{litr(podsumowanieMc.suma.abL)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{eur(podsumowanieMc.suma.abE)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{eur(podsumowanieMc.suma.razem)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {planKosztow && (
            <div className="mt-3 rounded-xl border border-gray-200 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-semibold text-gray-900">💳 Do Kosztów i arkusza Total_26 — {monthLabel(month)}</div>
                <button onClick={() => setDoKosztow(null)} className="text-xs text-gray-500">Zamknij ✕</button>
              </div>
              {doKosztow.brakKart.length > 0 && (
                <div className="text-xs text-amber-800 bg-amber-50 rounded-lg p-2">
                  ⚠️ W tym miesiącu nie ma tankowań z kart: <b>{doKosztow.brakKart.map(k => CARDS[k]?.name || k).join(", ")}</b>, a miesiąc wcześniej były.
                  Jeśli raport nie jest wgrany, suma będzie za niska.
                </div>
              )}
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-gray-500">
                    <tr><th className="text-left py-1 pr-3">Pojazd</th><th className="text-right py-1 pr-3">Paliwo z kart</th><th className="text-right py-1 pr-3">już w Kosztach</th>
                      <th className="text-right py-1 pr-3">AdBlue z kart</th><th className="text-right py-1 pr-3">już w Kosztach</th><th className="text-left py-1">Co zrobię</th></tr>
                  </thead>
                  <tbody>
                    {planKosztow.map(w => (
                      <tr key={w.vid} className="border-t border-gray-100">
                        <td className="py-1.5 pr-3 font-medium text-gray-900 whitespace-nowrap">{plateOf(w.vid)}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums whitespace-nowrap">{eur(w.on.kwota)}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-gray-500 whitespace-nowrap">{w.on.wKosztach ? eur(w.on.wKosztach) : "—"}{w.on.poza ? <div>+ {eur(w.on.poza)} poza kartami</div> : null}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums whitespace-nowrap">{w.adblue.kwota ? eur(w.adblue.kwota) : "—"}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-gray-500 whitespace-nowrap">{w.adblue.wKosztach ? eur(w.adblue.wKosztach) : "—"}</td>
                        <td className="py-1.5 text-gray-700">
                          {w.stan === "wpisane" ? "✅ już wpisane"
                            : w.stan === "sprawdz" ? <span className="text-amber-800">⚠️ Koszty nie zgadzają się z kartami — sprawdź, nic nie dopisuję</span>
                            : w.doWpisania.map(d => `${d.produkt === "adblue" ? "AdBlue" : "Paliwo"} ${d.bylo ? "dopłata " : ""}${eur(d.kwota)}`).join(" · ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {planKosztow.some(w => w.doWpisania.length) ? (
                <button onClick={wpiszDoKosztow} disabled={doKosztow.zapis}
                  className="px-4 py-2 rounded-xl text-sm font-medium text-white disabled:opacity-40" style={{ background: "#0071e3" }}>
                  {doKosztow.zapis ? "Zapisuję…" : `Zapisz ${eur(planKosztow.flatMap(w => w.doWpisania).reduce((s, d) => s + d.kwota, 0))} →`}
                </button>
              ) : <div className="text-xs text-gray-500">Nie ma nic do dopisania.</div>}
            </div>
          )}

          {/* Kontrola sum — do zestawienia z fakturami dostawców */}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-gray-500">
            <span className="font-semibold uppercase tracking-wide text-gray-500">Kontrola per karta:</span>
            {podsumowanieMc.karty.map(k => (
              <span key={k.card}>
                <b style={{ color: CARDS[k.card]?.color }}>{CARDS[k.card]?.name || k.card}</b> {eur(k.e)} ({k.n} tx)
              </span>
            ))}
          </div>
          {podsumowanieMc.storno > 0 && (
            <div className="mt-1 text-[11px] text-amber-700">
              ↩️ W miesiącu jest {podsumowanieMc.storno} {podsumowanieMc.storno === 1 ? "pozycja ujemna" : "pozycji ujemnych"} (storno z wcześniejszego importu) — kwoty są już o nie pomniejszone.
            </div>
          )}
          {tsvRecznie && (
            <textarea readOnly value={tsvRecznie} rows={podsumowanieMc.wiersze.length + 3}
              onFocus={e => e.target.select()}
              ref={el => el && el.select()}
              className="mt-3 w-full text-[11px] font-mono border border-gray-200 rounded-lg p-2 bg-gray-50" />
          )}
          <div className="mt-2 text-[11px] text-gray-500 leading-relaxed">
            Kwoty netto: Eurowag ma netto w raporcie, E100 i Andamur przeliczamy z brutto stawką VAT kraju tankowania.
            <b> W Total_26 koszty wpisujemy ze znakiem minus.</b> Opłaty drogowe są osobno — w Analizy → Opłaty drogowe.
          </div>
        </div>
      )}

      {/* ── TREND CEN miesiąc-do-miesiąca ── */}
      {showTrend && (
        <div className="bg-white rounded-2xl border border-gray-100 p-4">
          <div className="flex items-start justify-between mb-3 gap-2">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-gray-500 font-semibold">📊 Trend cen netto €/L — miesiąc do miesiąca</div>
              <div className="text-[11px] text-gray-500">
                {product === "on" ? "Diesel" : "AdBlue"} · średnia ważona litrami · karty:{" "}
                {fCards.size === Object.keys(CARDS).length ? "wszystkie" : [...fCards].map(k => CARDS[k]?.name || k).join(", ")}
              </div>
            </div>
            <button onClick={() => setShowTrend(false)} className="text-sm text-gray-500 hover:text-gray-600 shrink-0">Zwiń ✕</button>
          </div>

          {trendLoading && <div className="text-sm text-gray-500 py-3">⏳ Wczytuję wszystkie miesiące…</div>}
          {!trendLoading && trend && trend.monthsAsc.length < 2 && (
            <div className="text-sm text-gray-500 py-2">
              Potrzeba co najmniej 2 miesięcy w bazie, żeby pokazać trend. Zaimportuj kolejny miesiąc raportami kart.
            </div>
          )}
          {!trendLoading && trend && trend.monthsAsc.length >= 2 && (() => {
            const { monthsAsc, perMonth, countries } = trend;
            const NMS = ["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"];
            const shortM = m => `${NMS[+m.slice(5, 7) - 1]} '${m.slice(2, 4)}`;
            const cell = (m, cc) => { const o = perMonth[m].byCC[cc]; return o && o.l ? o.e / o.l : null; };
            const fleet = m => { const f = perMonth[m].fleet; return f.l ? f.e / f.l : null; };
            const lastDelta = arr => {
              const i = arr.length - 1;
              return (arr[i] != null && arr[i - 1] != null) ? arr[i] - arr[i - 1] : null;
            };
            const dcol = d => d == null ? "#c7c7cc" : d < 0 ? "#16a34a" : d > 0 ? "#dc2626" : "#6e6e73";
            return (
              <div className="overflow-x-auto">
                <table className="w-full text-[12.5px] min-w-[440px]">
                  <thead className="text-[10.5px] uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="text-left pb-1.5">Kraj</th>
                      {monthsAsc.map(m => <th key={m} className="text-right pb-1.5 px-2">{shortM(m)}</th>)}
                      <th className="text-right pb-1.5 pl-2">Δ ost.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {countries.map(cc => {
                      const vals = monthsAsc.map(m => cell(m, cc));
                      const nums = vals.filter(v => v != null);
                      const mn = Math.min(...nums), mx = Math.max(...nums);
                      const d = lastDelta(vals);
                      return (
                        <tr key={cc} className="border-t border-gray-100">
                          <td className="py-1 whitespace-nowrap">{FLAG[cc] || ""} {cc}</td>
                          {vals.map((v, i) => {
                            const o = perMonth[monthsAsc[i]].byCC[cc];
                            return (
                              <td key={i} className="py-1 px-2 text-right tabular-nums font-semibold align-bottom"
                                style={{ color: v == null ? "#c7c7cc" : (nums.length > 1 && v === mn) ? "#15803d" : (nums.length > 1 && v === mx) ? "#b91c1c" : "#1d1d1f" }}>
                                {v == null ? "—" : p3(v)}
                                <span className="block text-[9.5px] text-gray-300 font-normal">{o ? Math.round(o.l) + " L" : ""}</span>
                              </td>
                            );
                          })}
                          <td className="py-1 pl-2 text-right tabular-nums align-bottom" style={{ color: dcol(d) }}>
                            {d == null ? "—" : (d > 0 ? "+" : "") + p3(d)}
                          </td>
                        </tr>
                      );
                    })}
                    {(() => {
                      const fv = monthsAsc.map(m => fleet(m));
                      const d = lastDelta(fv);
                      return (
                        <tr className="border-t-2 border-gray-200 bg-gray-50">
                          <td className="py-1.5 font-semibold whitespace-nowrap">🚚 Flota</td>
                          {fv.map((v, i) => (
                            <td key={i} className="py-1.5 px-2 text-right tabular-nums font-semibold">{v == null ? "—" : p3(v)}</td>
                          ))}
                          <td className="py-1.5 pl-2 text-right tabular-nums font-semibold" style={{ color: dcol(d) }}>
                            {d == null ? "—" : (d > 0 ? "+" : "") + p3(d)}
                          </td>
                        </tr>
                      );
                    })()}
                  </tbody>
                </table>
                <div className="text-[11px] text-gray-500 mt-2 leading-relaxed">
                  €/L <b>netto</b>, średnia ważona litrami. <b className="text-green-700">Zielony</b> = najtańszy miesiąc w wierszu,
                  {" "}<b className="text-red-700">czerwony</b> = najdroższy. <b>Δ ost.</b> = zmiana między dwoma ostatnimi miesiącami z danymi
                  (spadek = zielony). Litry pod ceną = wielkość próbki — mała próbka (np. 1 tankowanie) to cena mniej wiarygodna.
                  Trend obejmuje <b>całą flotę</b> (filtr aut nie zawęża tej tabeli celowo).
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* ── WIDOK: panel + mapa ── */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(340px,400px)_1fr] gap-4">
        {/* PANEL */}
        <div className="space-y-4">
          {/* Filtry — KAŻDY WYMIAR OSOBNO (auta / karty / produkt / kraj), bo to są
              cztery różne pytania i chipy obok siebie zlewały się w jedną kaszę. */}
          <div className="bg-white rounded-2xl border border-gray-100 divide-y divide-gray-100">
            {(() => {
              const allCars = [...new Set(txs.map(t => t.vehicleId))].filter(Boolean);
              const allOn = fCars.size === allCars.length;
              return (
                <FilterRow label="Auto" action={allCars.length > 1 && (
                  <button onClick={() => setFCars(new Set(allOn ? [] : allCars))}
                    className="text-[11px] text-blue-600 hover:underline">
                    {allOn ? "wyczyść" : "wszystkie"}
                  </button>
                )}>
                  {allCars.map(vid => chip(fCars.has(vid), () => toggle(setFCars, fCars, vid), plateOf(vid)))}
                </FilterRow>
              );
            })()}

            <FilterRow label="Karta paliwowa" action={fCards.size < Object.keys(CARDS).length && (
              <button onClick={() => setFCards(new Set(Object.keys(CARDS)))}
                className="text-[11px] text-blue-600 hover:underline">wszystkie</button>
            )}>
              {Object.entries(CARDS).map(([k, v]) =>
                chip(fCards.has(k), () => toggle(setFCards, fCards, k), v.name, v.color))}
            </FilterRow>

            <FilterRow label="Produkt">
              {chip(product === "on", () => setProduct("on"), "Diesel")}
              {chip(product === "adblue", () => setProduct("adblue"), "AdBlue")}
            </FilterRow>

            <FilterRow label="Kraj" action={country !== "all" && (
              <button onClick={() => setCountry("all")}
                className="text-[11px] text-blue-600 hover:underline">wszystkie</button>
            )}>
              <select value={country} onChange={e => setCountry(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-xl border border-gray-200 bg-gray-50 text-xs">
                <option value="all">Wszystkie kraje</option>
                {[...new Set(txs.filter(t => t.product === product).map(t => t.country))].filter(Boolean).sort()
                  .map(cc => <option key={cc} value={cc}>{FLAG[cc] || ""} {cc}</option>)}
              </select>
            </FilterRow>
          </div>

          {/* KPI */}
          <div className="grid grid-cols-2 gap-2">
            {[[litr(totals.l), product === "on" ? "litry diesla" : "litry AdBlue"],
              [eur(totals.e), "koszt netto"],
              [totals.l ? p3(totals.avg) + " €/L" : "—", "średnia cena"],
              [String(totals.n), "tankowań"]].map(([a, b]) => (
              <div key={b} className="bg-white rounded-2xl border border-gray-100 p-3">
                <div className="text-lg font-semibold text-gray-900 tracking-tight">{a}</div>
                <div className="text-[10.5px] uppercase tracking-wide text-gray-500">{b}</div>
              </div>
            ))}
          </div>

          {/* ── RANKING STACJI — do rozmowy z opiekunem karty ── */}
          <div className="bg-white rounded-2xl border border-gray-100 p-4">
            <div className="flex items-start justify-between gap-2 mb-1">
              <div>
                <div className="text-[11px] uppercase tracking-wide text-gray-500 font-semibold">
                  🏪 Gdzie tankujemy najwięcej
                </div>
                <div className="text-[11px] text-gray-500">
                  {rankingStacji
                    ? <>10 stacji z największym wolumenem w {rankingStacji.rok} — materiał do rozmowy o rabacie</>
                    : <>Ranking liczy się z całego roku, więc wymaga dociągnięcia wszystkich miesięcy</>}
                </div>
              </div>
              {rankingStacji && (
                <button onClick={kopiujRanking}
                  className="shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-medium text-white" style={{ background: "#0071e3" }}>
                  📋 Kopiuj
                </button>
              )}
            </div>

            {!pokazRanking && !trendData && (
              <button onClick={() => setPokazRanking(true)}
                className="mt-1 w-full px-3 py-2 rounded-xl text-[12px] font-medium border border-gray-200 text-gray-700 hover:bg-gray-50">
                Pokaż ranking roku ({months.length} {months.length === 1 ? "miesiąc" : "mies."} do dociągnięcia)
              </button>
            )}
            {pokazRanking && trendLoading && <div className="text-[12px] text-gray-500 py-2">⏳ Wczytuję wszystkie miesiące…</div>}

            {rankingStacji && (rankingStacji.top.length === 0
              ? <div className="text-[12px] text-gray-500 py-2">Brak tankowań w {rankingStacji.rok} przy tych filtrach.</div>
              : <>
                <table className="w-full text-[11.5px] mt-2">
                  <thead className="text-[9.5px] uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="text-left pb-1">Stacja</th>
                      <th className="text-right pb-1 px-1">Tank.</th>
                      <th className="text-right pb-1 px-1">Litry</th>
                      <th className="text-right pb-1 px-1">€/L {rankingStacji.rok}</th>
                      {!rokTryb && <th className="text-right pb-1">€/L mc</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {rankingStacji.top.map((o, i) => (
                      <tr key={o.cc + o.nazwa}
                        onClick={() => flyTo({ lat: o.lat, lng: o.lng, station: o.nazwa, stationKey: o.stationKey })}
                        title={o.lat ? "Pokaż na mapie" : "Brak współrzędnych tej stacji"}
                        className="border-t border-gray-100 cursor-pointer hover:bg-gray-50">
                        <td className="py-1 pr-1">
                          <span className="text-gray-300 mr-1 tabular-nums">{i + 1}.</span>
                          <span className="mr-1">{FLAG[o.cc] || ""}</span>
                          <span className="text-gray-900" title={`${o.nazwa} · ${o.n} tankowań · ${o.udzial.toFixed(1)}% litrów roku`}>
                            {o.nazwa.length > 16 ? o.nazwa.slice(0, 15) + "…" : o.nazwa}
                          </span>
                        </td>
                        <td className="py-1 px-1 text-right tabular-nums text-gray-500"
                          title={rokTryb ? `${o.n} tankowań w ${rankingStacji.rok}`
                            : `${o.n} tankowań w ${rankingStacji.rok}, w tym ${o.nM} w ${monthLabel(month)}`}>
                          {o.n}{!rokTryb && o.nM > 0 && <span className="text-gray-300">/{o.nM}</span>}
                        </td>
                        <td className="py-1 px-1 text-right tabular-nums text-gray-500">{Math.round(o.l).toLocaleString("pl-PL")}</td>
                        <td className="py-1 px-1 text-right tabular-nums font-semibold"
                          style={{ color: o.cena > rankingStacji.cenaRoku ? "#b91c1c" : "#15803d" }}>
                          {p3(o.cena)}
                        </td>
                        {!rokTryb && (
                          <td className="py-1 text-right tabular-nums text-gray-500">{o.cenaM ? p3(o.cenaM) : "—"}</td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {tsvRankingu && (
                  <textarea readOnly value={tsvRankingu} rows={rankingStacji.top.length + 2}
                    onFocus={e => e.target.select()} ref={el => el && el.select()}
                    className="mt-2 w-full text-[10px] font-mono border border-gray-200 rounded-lg p-2 bg-gray-50" />
                )}
                <div className="text-[10.5px] text-gray-500 mt-2 leading-relaxed">
                  Klik w wiersz pokazuje stację na mapie — z danymi {rokTryb ? "całego roku" : `za ${monthLabel(month)}`},
                  bo mapa pracuje na wybranym okresie. <b>Tank.</b> = liczba tankowań w {rankingStacji.rok}{!rokTryb && <> (po ukośniku ile z nich w {monthLabel(month)})</>}.
                  Kolor ceny rocznej wobec <b>średniej całego roku {p3(rankingStacji.cenaRoku)} €/L</b> w tym zestawie
                  filtrów. „€/L mc" to ta sama stacja w {monthLabel(month)} — „—" znaczy, że w tym miesiącu tam nie tankowano.
                  {rankingStacji.lista.length > 10 && <> Poza pierwszą dziesiątką jest jeszcze {rankingStacji.lista.length - 10} stacji.</>}
                  {" "}Zestawienie idzie za filtrem karty, więc opiekunowi wysyłasz jego stacje.
                </div>
              </>)}
          </div>

        </div>

        {/* MAPA + reszta widoku pod nią */}
        <div className="space-y-4 self-start">
          <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden relative min-h-[420px]">
            <div className="absolute z-[500] top-3 left-3 flex gap-1.5 items-center bg-white/95 backdrop-blur border border-gray-100 rounded-xl px-2.5 py-2 shadow-sm">
              <span className="text-[11px] text-gray-500 mr-1">Etykiety:</span>
              {chip(labelMode === "price", () => setLabelMode("price"), "€/L")}
              {chip(labelMode === "liters", () => setLabelMode("liters"), "litry")}
              {chip(labelMode === "none", () => setLabelMode("none"), "bez")}
            </div>
            <div className="absolute z-[500] bottom-4 left-3 bg-white/95 backdrop-blur border border-gray-100 rounded-xl px-3 py-2.5 shadow-sm">
              <div className="text-[10.5px] uppercase tracking-wide text-gray-500 font-semibold mb-1">Karta</div>
              {Object.entries(CARDS).map(([k, v]) => (
                <div key={k} className="flex items-center gap-1.5 text-[11.5px] text-gray-700">
                  <span className="w-2 h-2 rounded-full" style={{ background: v.color }} />{v.name}
                </div>
              ))}
              <div className="text-[10.5px] uppercase tracking-wide text-gray-500 font-semibold mt-2">Wielkość = litry · ×N = tankowań</div>
            <div className="flex items-center gap-1.5 text-[11.5px] text-gray-700">
              <span className="w-2 h-2 rounded-full" style={{ background: "#6e6e73" }} />kilka kart
            </div>
            </div>
            <div ref={mapRef} className="w-full min-h-[420px]" style={{ height: "calc(100vh - 220px)" }} />
          </div>

{/* Pod mapą: wnioski, ceny per kraj, auta i lista tankowań — wszystko, co
              wcześniej tłoczyło się w wąskiej lewej kolumnie. Lewa zostaje panelem
              sterowania (filtry + podsumowanie), a szerokie tabele mają tu miejsce. */}
          {/* Wnioski */}
          {insights.length > 0 && (
            <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
              <div className="px-4 pt-3 text-[11px] uppercase tracking-wide text-gray-500 font-semibold">Wnioski</div>
              <div className="divide-y divide-gray-100 mt-1">
                {insights.map(([ico, html], i) => (
                  <div key={i} className="px-4 py-2.5 flex gap-2 text-[12.5px] text-gray-700 leading-snug">
                    <span className="shrink-0">{ico}</span>
                    <span dangerouslySetInnerHTML={{ __html: html }} />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Ceny per kraj */}
          {byCountry.length > 0 && (
            <div className="bg-white rounded-2xl border border-gray-100 p-4">
              <div className="text-[11px] uppercase tracking-wide text-gray-500 font-semibold mb-2">Ceny per kraj (netto)</div>
              <table className="w-full text-[12.5px]">
                <thead className="text-[10.5px] uppercase tracking-wide text-gray-500">
                  <tr><th className="text-left pb-1.5">Kraj</th><th className="text-right pb-1.5">Litry</th>
                    <th className="pb-1.5 w-16"></th><th className="text-right pb-1.5">€/L</th><th className="text-right pb-1.5">Koszt</th></tr>
                </thead>
                <tbody>
                  {(() => {
                    const mx = Math.max(...byCountry.map(c => c.l), 1);
                    const ps = byCountry.map(c => c.p);
                    const mn = Math.min(...ps), mxp = Math.max(...ps);
                    return byCountry.map(c => (
                      <tr key={c.cc} className="border-t border-gray-100">
                        <td className="py-1">{FLAG[c.cc] || ""} {c.cc}</td>
                        <td className="py-1 text-right tabular-nums">{Math.round(c.l)}</td>
                        <td className="py-1">
                          <div className="h-1.5 rounded bg-gray-100">
                            <div className="h-1.5 rounded" style={{ width: `${c.l / mx * 100}%`, background: "#0071e3", opacity: 0.85 }} />
                          </div>
                        </td>
                        <td className="py-1 text-right tabular-nums font-semibold"
                          style={{ color: c.p === mn ? "#15803d" : c.p === mxp ? "#b91c1c" : "#1d1d1f" }}>{p3(c.p)}</td>
                        <td className="py-1 text-right tabular-nums text-gray-500">{Math.round(c.e)} €</td>
                      </tr>
                    ));
                  })()}
                </tbody>
              </table>
            </div>
          )}

          {/* Auta: litry / km / spalanie */}
          {byVehicle.length > 0 && (
            <div className="bg-white rounded-2xl border border-gray-100 p-4">
              <div className="text-[11px] uppercase tracking-wide text-gray-500 font-semibold mb-2">
                Auto i kierowca — ile zatankował, po jakiej cenie
              </div>
              {/* Dwie linie na pojazd: kto i za ile (górna) + jak jeździ (dolna). W panelu ~400 px
                  sześć kolumn liczbowych było nieczytelne, a suma i średnia €/L to najważniejsze liczby. */}
              <div className="divide-y divide-gray-100">
                {byVehicle.map(v => (
                  <div key={v.vid} className="py-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-gray-900">{plateOf(v.vid)}</div>
                        <div className="text-[11px] text-gray-500 truncate">{driverOf(v.vid)}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-[13px] font-semibold text-gray-900 tabular-nums">{eur(v.e)}</div>
                        <div className="text-[11px] text-gray-500 tabular-nums">{litr(v.l)} · {v.n} tank.</div>
                      </div>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-gray-500 tabular-nums">
                      <span><b className="text-gray-900 font-semibold">{p3(v.l ? v.e / v.l : 0)} €/L</b> średnia</span>
                      <span>{v.l100 ? <><b className="text-gray-900 font-semibold">{v.l100.toFixed(1)}</b> L/100</> : "L/100 —"}</span>
                      <span title="Paliwo z kart ÷ kilometry, tylko z miesięcy mających jedno i drugie (suma ÷ suma)">{v.eurKm ? `${v.eurKm.toFixed(3)} €/km paliwa` : "€/km paliwa —"}</span>
                      {rokTryb && v.mcTx > 1 && !v.kmPelne && (
                        <span className="text-amber-700">
                          spalanie z {v.mcKm} z {v.mcTx} mc — tylko te mają km
                        </span>
                      )}
                      <span>
                        {v.km
                          ? <span title={v.kmSource === "report" ? "z raportu panelu (dokładne)"
                              : v.kmSource === "snapshot" ? "snapshot licznika (dokładne)"
                              : v.kmSource === "snapshot_approx_start" ? "snapshot z SZACOWANYM stanem początkowym — wartość niepewna, sprawdź z raportem panelu"
                              : v.kmSource === "mixed" ? "miesiące z różnych źródeł"
                              : "delta Atlas (±1%)"}>
                              {Math.round(v.km).toLocaleString("pl-PL")} km
                              {v.kmSource !== "report" && v.kmSource !== "snapshot" && (
                                <span className={v.kmSource === "snapshot_approx_start" ? "text-amber-600 font-semibold" : "text-gray-500"}>*</span>
                              )}
                            </span>
                          : canEdit && !rokTryb
                            ? <span className="inline-flex gap-1 items-center">
                                <input value={kmEdit[v.vid] ?? ""} onChange={e => setKmEdit(p => ({ ...p, [v.vid]: e.target.value }))}
                                  placeholder="km z raportu"
                                  className="w-24 px-1.5 py-0.5 border border-gray-200 rounded text-right text-[11px]" />
                                <button onClick={() => saveKm(v.vid)} className="text-[11px] text-blue-600">✔</button>
                              </span>
                            : rokTryb ? "brak km" : "brak km"}
                      </span>
                    </div>
                  </div>
                ))}

                {/* RAZEM — jak wiersz totalu w arkuszu */}
                {byVehicle.length > 1 && (() => {
                  const l = byVehicle.reduce((s, v) => s + v.l, 0);
                  const e = byVehicle.reduce((s, v) => s + v.e, 0);
                  const n = byVehicle.reduce((s, v) => s + v.n, 0);
                  // Flota liczona z miesięcy POKRYTYCH km (te same po obu stronach ułamka).
                  const withKm = byVehicle.filter(v => v.kmKryte > 0);
                  const km = withKm.reduce((s, v) => s + v.kmKryte, 0);
                  const lKm = withKm.reduce((s, v) => s + v.lKryte, 0);
                  const eKm = withKm.reduce((s, v) => s + v.eKryte, 0);
                  return (
                    <div className="py-2 bg-gray-50 -mx-4 px-4 mt-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <div>
                          <div className="text-[13px] font-semibold text-gray-900">RAZEM</div>
                          <div className="text-[11px] text-gray-500">{byVehicle.length} kierowców</div>
                        </div>
                        <div className="text-right">
                          <div className="text-[13px] font-semibold text-gray-900 tabular-nums">{eur(e)}</div>
                          <div className="text-[11px] text-gray-500 tabular-nums">{litr(l)} · {n} tank.</div>
                        </div>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-gray-500 tabular-nums">
                        <span><b className="text-gray-900 font-semibold">{p3(l ? e / l : 0)} €/L</b> średnia floty</span>
                        <span>{km ? <><b className="text-gray-900 font-semibold">{(lKm / km * 100).toFixed(1)}</b> L/100</> : "L/100 —"}</span>
                        <span>{km ? `${(eKm / km).toFixed(3)} €/km paliwa` : "€/km paliwa —"}</span>
                        <span>{km ? `${Math.round(km).toLocaleString("pl-PL")} km` : "brak km"}</span>
                      </div>
                      {withKm.length !== byVehicle.length && (
                        <div className="text-[10.5px] text-amber-700 mt-1">
                          L/100 i €/km floty liczone tylko z {withKm.length} z {byVehicle.length} aut — reszta bez km.
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
              <div className="text-[11px] text-gray-500 mt-2 leading-relaxed">
                Koszt i średnia €/L = <b>netto</b>, z kursu NBP z dnia tankowania. km z raportu panelu albo ze
                snapshotu licznika (CF, 1. dnia miesiąca o 00:05). <b>*</b> = delta z Atlas API, zaniża ~1–4%.
              </div>
            </div>
          )}

          {/* Lista tankowań */}
          <div className="bg-white rounded-2xl border border-gray-100 p-4">
            <div className="text-[11px] uppercase tracking-wide text-gray-500 font-semibold mb-1">
              Tankowania ({filtered.length})
            </div>
            {loading && <div className="text-sm text-gray-500 py-3">⏳ Wczytuję…</div>}
            {!loading && filtered.length === 0 && (
              <div className="text-sm text-gray-500 py-3">
                Brak danych. {canEdit ? "Wrzuć raporty kart przyciskiem u góry." : "Poproś admina o import raportów."}
              </div>
            )}
            <div className="divide-y divide-gray-100 max-h-[520px] overflow-y-auto">
              {[...filtered].sort((a, b) => (a.ts < b.ts ? 1 : -1)).map(t => (
                <button key={t.id} onClick={() => flyTo(t)}
                  className="w-full text-left py-2 grid grid-cols-[44px_1fr_auto] gap-2 items-center hover:bg-gray-50">
                  <div className="text-[11px] text-gray-500 tabular-nums leading-tight">
                    {t.ts.slice(8, 10)}.{t.ts.slice(5, 7)}<br />{t.ts.slice(11)}
                  </div>
                  <div className="text-[12.5px] truncate">
                    <span className="inline-block w-1.5 h-1.5 rounded-full mr-1.5"
                      style={{ background: CARDS[t.card]?.color }} />
                    {FLAG[t.country] || ""} {t.station || "—"}
                    <span className="block text-[11px] text-gray-500">{t.plate}{!t.lat && " · brak lokalizacji"}</span>
                  </div>
                  <div className="text-right text-[12.5px] tabular-nums">
                    {p3(t.pricePerLNet)} €/L
                    <span className="block text-[10.5px] text-gray-500">
                      {Math.round(t.liters)} L · {Math.round(t.netEUR)} €
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
