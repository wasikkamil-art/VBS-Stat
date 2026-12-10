// KalkulatorTras — szacunkowy koszt trasy (paliwo per kraj + myto per kraj).
//
// Dyspozytor wpisuje punkty trasy (adres → geokod Nominatim, albo "lat,lon"),
// OSRM liczy dystans + geometrię, my dzielimy trasę na kraje (próbkowany
// reverse-geocode) i wyceniamy paliwo litr-po-litrze wg krajowej ceny diesla
// oraz myto wg krajowej stawki €/km. Wynik jest SZACUNKIEM (nie 1:1) —
// stawki są edytowalne i docelowo kalibrowane o realne koszty z raportów.
//
// Faza 1 (rdzeń): geokod + OSRM + podział na kraje + koszt + mapa Leaflet.
// Faza 2 (TODO): auto-odświeżanie cen paliwa (Cloud Function → config), zapis
//   szacunków, podpięcie pod konkretny fracht.
// Faza 3 (TODO): kalibracja o 6 mc realnych tras.
//
// Wydzielone jako osobny lazy chunk — NIE puchnie App.jsx (cel code-splitting).

import { useState, useEffect, useRef, useMemo } from "react";
import { escHtml } from "../utils/escHtml";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "../firebase";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { logAction } from "../utils/logAction";
import { punktyTrasyZFrachtu } from "../utils/orderFormatters";
import { computeDriverCompliance } from "../utils/czasPracy";
import { zaplanujPrzejazd, stanZCompliance, punktNaTrasie, zapasDoOkna } from "../utils/planerTrasy";

// ── Stawki domyślne (EUR). Edytowalne w UI, zapisywane do config/kalkulatorTras.
// Ceny diesla orientacyjne (lipiec 2026). Myto = efektywne €/km (blended
// płatne+bezpłatne odcinki) dla FLOTY VBS: lekka solówka ~7,2t (Iveco 70C18)
// oraz OSOBNO bus (busy zwolnione z Maut towarowego DE/PL). Wartości szacunkowe
// do potwierdzenia TollGuru — edytowalne.
const DEFAULT_RATES = {
  fuelPrice: {
    PL: 1.42, DE: 1.66, FR: 1.69, BE: 1.73, CZ: 1.44, ES: 1.48, LU: 1.40,
    AT: 1.56, IT: 1.74, NL: 1.76, SK: 1.48, HU: 1.55, SI: 1.52, CH: 1.90,
    DK: 1.75, SE: 1.65, LT: 1.42, LV: 1.45, EE: 1.48, RO: 1.40, HR: 1.45, BG: 1.38,
  },
  // Solówka lekka ~7,2t — niższa klasa niż zestaw >12t; nie wszystkie km płatne.
  // PL 0,02 €/km = TYLKO FALLBACK gdy PTV nie zwróci sekcji e-TOLL. Normalnie PL
  // liczony z realnych sekcji PTV (system państwowy e-TOLL, ~0,41 PLN/km, bez koncesji).
  tollPerKm: {
    DE: 0.13, AT: 0.20, FR: 0.08, PL: 0.02, CZ: 0.10, BE: 0.08, IT: 0.14,
    ES: 0.03, LU: 0.00, NL: 0.00, SK: 0.12, HU: 0.10, SI: 0.15, CH: 0.05,
    DK: 0.00, SE: 0.00, LT: 0.05, LV: 0.05, EE: 0.05, RO: 0.06, HR: 0.10, BG: 0.08,
  },
  // Bus — winiety (koszt roczny) → per trasa 0 dla większości. WYJĄTEK PL: v4
  // płaci e-TOLL jak solówka → PL liczony z realnych sekcji PTV; 0,02 = tylko fallback.
  tollPerKmBus: {
    DE: 0.00, AT: 0.00, FR: 0.00, PL: 0.02, CZ: 0.00, BE: 0.00, IT: 0.00,
    ES: 0.00, LU: 0.00, NL: 0.00, SK: 0.00, HU: 0.00, SI: 0.00, CH: 0.00,
    DK: 0.00, SE: 0.00, LT: 0.00, LV: 0.00, EE: 0.00, RO: 0.00, HR: 0.00, BG: 0.00,
  },
  defaultConsumption: 30, // L/100 km
  tankL: 200, // solówka Iveco 70C18 ~ zbiornik 100–200 L
};

// Polityka myta per kraj (zasada floty): płatne drogi TYLKO w tych krajach; reszta = landem
// (krajówki, myto per trasa 0). DE/AT/CZ/IT = płatne konieczne, PL = e-TOLL. FR/ES/BE/NL/LU…
// = krajówki (péage FR i autopisty ES za drogie). Edytowalne przez config/kalkulatorTras.tollCountries.
const DEFAULT_TOLL_COUNTRIES = ["DE", "AT", "CZ", "IT", "PL", "CH"];

const COUNTRY_NAMES = {
  PL: "Polska", DE: "Niemcy", FR: "Francja", BE: "Belgia", CZ: "Czechy",
  ES: "Hiszpania", LU: "Luksemburg", AT: "Austria", IT: "Włochy", NL: "Holandia",
  SK: "Słowacja", HU: "Węgry", SI: "Słowenia", CH: "Szwajcaria", DK: "Dania",
  SE: "Szwecja", LT: "Litwa", LV: "Łotwa", EE: "Estonia", RO: "Rumunia",
  HR: "Chorwacja", BG: "Bułgaria", GB: "W. Brytania", IE: "Irlandia",
  PT: "Portugalia", NO: "Norwegia", FI: "Finlandia", RS: "Serbia", UA: "Ukraina",
};
const cName = (cc) => COUNTRY_NAMES[cc] || cc || "nieznany";
const flag = (cc) =>
  cc && cc.length === 2
    ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65))
    : "🏳️";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Geokod adresu → współrzędne (Nominatim/OSM, darmowy). ──
// Adres ze zlecenia bywa zbyt szczegółowy dla Nominatimu („Frazione La Scheggia 46"),
// więc schodzimy po kolei: pełny adres → kod + miasto → samo miasto. Prefiks kraju
// („IT 52031") rozbijamy na kod kraju i kod pocztowy, bo tego Nominatim nie rozumie.
async function geocodeZFallbackiem(adres, kod, miasto) {
  const kodM = String(kod || "").match(/^([A-Z]{2})[\s-]?(.*)$/i);
  const kraj = kodM ? kodM[1].toUpperCase() : "";
  const kodPocztowy = kodM ? kodM[2].trim() : String(kod || "").trim();
  const proby = [
    [adres, kodPocztowy, miasto, kraj].filter(Boolean).join(", "),
    [kodPocztowy, miasto, kraj].filter(Boolean).join(", "),
    [miasto, kraj].filter(Boolean).join(", "),
  ].filter((x, i, a) => x && a.indexOf(x) === i);
  for (const q of proby) {
    const g = await geocode(q);
    if (g) return { ...g, uzyte: q, dokladny: q === proby[0] };
    await new Promise((r) => setTimeout(r, 1100));   // limit Nominatimu: 1 zapytanie/s
  }
  return null;
}

async function geocode(q) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&addressdetails=0&q=${encodeURIComponent(q)}`;
  try {
    const r = await fetch(url, { headers: { "Accept-Language": "pl" } });
    const d = await r.json();
    if (d && d[0]) return { lat: +d[0].lat, lon: +d[0].lon, label: d[0].display_name };
  } catch (e) { console.warn("[geocode] error:", e); }
  return null;
}

// ── Reverse-geocode punktu → kod kraju ISO2 (zoom=3 = poziom kraju, lżejsze). ──
async function reverseCountry(lat, lon) {
  const url = `https://nominatim.openstreetmap.org/reverse?format=json&zoom=3&addressdetails=1&lat=${lat}&lon=${lon}`;
  try {
    const r = await fetch(url);
    const d = await r.json();
    return d?.address?.country_code ? d.address.country_code.toUpperCase() : null;
  } catch (e) { console.warn("[reverseCountry] error:", e); return null; }
}

// ── OSRM: dystans + geometria trasy (własna kopia, komponent samodzielny). ──
async function osrmRoute(waypoints) {
  if (!waypoints || waypoints.length < 2) return null;
  const coords = waypoints.map((p) => `${p.lon},${p.lat}`).join(";");
  try {
    const resp = await fetch(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`);
    const data = await resp.json();
    if (data?.routes?.[0]) {
      const route = data.routes[0];
      return {
        coordinates: route.geometry.coordinates.map((c) => [c[1], c[0]]), // [lat,lon]
        distance: route.distance, // metry
        duration: route.duration, // sekundy
      };
    }
  } catch (e) { console.warn("[OSRM] error:", e); }
  return null;
}

// Haversine — długość odcinka w km.
function segKm(a, b) {
  const R = 6371;
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLon = ((b[1] - a[1]) * Math.PI) / 180;
  const la1 = (a[0] * Math.PI) / 180;
  const la2 = (b[0] * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ── Podział trasy na kraje: próbkuj ~14 punktów, reverse-geocode każdy,
//    przypisz odcinki do najbliższego próbkowanego kraju, zsumuj km. ──
async function countrySplit(geometry, totalKm, onProgress) {
  const N = geometry.length;
  if (N < 2) return { perCountry: {}, unknownKm: 0 };
  const SAMPLES = Math.min(14, N);
  const idxs = [];
  for (let i = 0; i < SAMPLES; i++) idxs.push(Math.round((i * (N - 1)) / (SAMPLES - 1)));

  const cache = new Map();
  const sampleCC = [];
  for (let s = 0; s < idxs.length; s++) {
    const [lat, lon] = geometry[idxs[s]];
    const key = `${lat.toFixed(1)},${lon.toFixed(1)}`;
    let cc = cache.get(key);
    if (cc === undefined) {
      cc = await reverseCountry(lat, lon);
      cache.set(key, cc);
      await sleep(1100); // uprzejmość wobec Nominatim (max ~1 req/s)
    }
    sampleCC.push(cc);
    onProgress && onProgress(s + 1, idxs.length);
  }

  // Każdy odcinek [i,i+1] → kraj najbliższego próbkowanego indeksu.
  const perCountry = {};
  let unknownKm = 0;
  let rawTotal = 0;
  const rawByCountry = {};
  for (let i = 0; i < N - 1; i++) {
    const mid = i + 0.5;
    let best = 0, bestD = Infinity;
    for (let s = 0; s < idxs.length; s++) {
      const d = Math.abs(idxs[s] - mid);
      if (d < bestD) { bestD = d; best = s; }
    }
    const cc = sampleCC[best] || "??";
    const km = segKm(geometry[i], geometry[i + 1]);
    rawByCountry[cc] = (rawByCountry[cc] || 0) + km;
    rawTotal += km;
  }
  // Skaluj haversine-sumę do realnego dystansu OSRM (haversine zaniża zakręty).
  const scale = rawTotal > 0 ? totalKm / rawTotal : 1;
  for (const [cc, km] of Object.entries(rawByCountry)) {
    const scaled = km * scale;
    if (cc === "??") unknownKm += scaled;
    else perCountry[cc] = (perCountry[cc] || 0) + scaled;
  }
  return { perCountry, unknownKm };
}

const fmtEUR = (n) => (n == null ? "—" : n.toLocaleString("pl-PL", { minimumFractionDigits: 0, maximumFractionDigits: 0 }) + " €");
const fmtEUR2 = (n) => (n == null ? "—" : n.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €");
const fmtDatePL = (iso) => { try { return new Date(iso).toLocaleDateString("pl-PL", { day: "2-digit", month: "2-digit", year: "numeric" }); } catch { return iso; } };

// Flota VBS = solówki 2-osiowe (Iveco 70C18 ~7,2t) — myto zawsze w tej klasie.
const VEHICLE_TYPE = "2AxlesTruck";

// 11 h — po tylu godzinach od teraz stan kierowcy z tachografu przestaje być wiążący
// dla planu (zdąży odebrać odpoczynek dobowy).
const REGULATION_DAILY_REST_MS = 11 * 3600 * 1000;

// „pon. 14:30" / „wt. 03:15" — plan czyta się po dniach tygodnia, nie po datach.
const fmtKiedy = (ms) => new Date(ms).toLocaleString("pl-PL", { weekday: "short", hour: "2-digit", minute: "2-digit" });
const fmtHm = (min) => `${Math.floor(min / 60)} h${min % 60 ? " " + Math.round(min % 60) + " min" : ""}`;


// ── Ikony liniowe w stylu menu bocznego (24×24, kreska 2). ──
const IKONY = {
  zegar: <><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>,
  auto: <><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" /><path d="M15 18H9" /><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14" /><circle cx="17" cy="18" r="2" /><circle cx="7" cy="18" r="2" /></>,
  pauza: <><rect x="14" y="4" width="4" height="16" rx="1" /><rect x="6" y="4" width="4" height="16" rx="1" /></>,
  lozko: <><path d="M2 4v16" /><path d="M2 8h18a2 2 0 0 1 2 2v10" /><path d="M2 17h20" /><path d="M6 8v9" /></>,
  paczka: <><path d="m7.5 4.27 9 5.15" /><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" /><path d="m3.3 7 8.7 5 8.7-5" /><path d="M12 22V12" /></>,
  paliwo: <><path d="M3 22h12" /><path d="M4 9h10" /><path d="M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18" /><path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 2 2a2 2 0 0 0 2-2V9.83a2 2 0 0 0-.59-1.42L18 5" /></>,
  droga: <><circle cx="6" cy="19" r="3" /><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" /><circle cx="18" cy="5" r="3" /></>,
  lisc: <><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z" /><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" /></>,
  euro: <><path d="M4 10h12" /><path d="M4 14h9" /><path d="M19 6a7.7 7.7 0 0 0-5.2-2A7.9 7.9 0 0 0 6 12c0 4.4 3.5 8 7.8 8 2 0 3.8-.8 5.2-2" /></>,
  pinezka: <><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0" /><circle cx="12" cy="10" r="3" /></>,
  klucz: <><path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4" /><path d="m21 2-9.6 9.6" /><circle cx="7.5" cy="15.5" r="5.5" /></>,
  odswiez: <><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M8 16H3v5" /></>,
  plus: <><path d="M5 12h14" /><path d="M12 5v14" /></>,
  iks: <><path d="M18 6 6 18" /><path d="m6 6 12 12" /></>,
};
function Ikona({ n, size = 16, className = "" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      className={`inline-block shrink-0 ${className}`} style={{ verticalAlign: "-0.15em" }} aria-hidden="true">{IKONY[n]}</svg>
  );
}

export default function KalkulatorTras({ vehicles = [], operacyjne = [], driverActivities = [], prefill = null, onPrefillUsed = () => {}, onZapiszPlan = null, eurRate = null, canEdit = false, showToast = () => {}, currentUser = null }) {
  const [waypoints, setWaypoints] = useState([]); // {id,label,lat,lon}
  const [addInput, setAddInput] = useState("");
  const [geocoding, setGeocoding] = useState(false);
  const [vehicleId, setVehicleId] = useState("");
  const [consumption, setConsumption] = useState(DEFAULT_RATES.defaultConsumption);
  const [consBasis, setConsBasis] = useState("wartość domyślna 30 L/100"); // skąd wzięte spalanie
  const [computing, setComputing] = useState(false);
  const [progress, setProgress] = useState(null); // {done,total}
  const [result, setResult] = useState(null); // {distanceKm,durationH,perCountry,unknownKm,rows,fuelTotal,tollTotal,grand}
  const [rates, setRates] = useState(DEFAULT_RATES);
  const [tollCountries, setTollCountries] = useState(DEFAULT_TOLL_COUNTRIES); // kraje z płatnym mytem (reszta = landem)
  const [ratesOpen, setRatesOpen] = useState(false);
  const [savingRates, setSavingRates] = useState(false);
  const [ratesUpdatedAt, setRatesUpdatedAt] = useState(null); // data ostatniej aktualizacji cen (ISO) lub null = domyślne
  // ── Planer czasu: wyjazd, kierowca, okno rozładunku ──
  const [startAt, setStartAt] = useState(() => {
    const d = new Date(Date.now() + 3600000); d.setMinutes(0, 0, 0);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:00`;
  });
  const [driverEmail, setDriverEmail] = useState("");   // "" = kierowca wypoczęty
  const [pozwolNa10h, setPozwolNa10h] = useState(true);
  const [oknoData, setOknoData] = useState("");         // data rozładunku (opcjonalnie)
  const [oknoGodz, setOknoGodz] = useState("");
  const [auto, setAuto] = useState(null);            // stawki policzone z naszych danych (config.auto)
  const [refreshingAuto, setRefreshingAuto] = useState(false);
  const [tollKeyInput, setTollKeyInput] = useState("");
  const [savingKey, setSavingKey] = useState(false);

  const mapRef = useRef(null);
  const mapObjRef = useRef(null);
  const boundsRef = useRef(null); // zasięg narysowanej trasy — do ponownego kadrowania po zmianie rozmiaru mapy
  const layerRef = useRef(null);

  // ── Wczytaj stawki z configu (merge nad domyślnymi). ──
  useEffect(() => {
    (async () => {
      try {
        const snap = await getDoc(doc(db, "config", "kalkulatorTras"));
        if (snap.exists()) {
          const d = snap.data();
          // Warstwy, od najsłabszej: domyślne szacunki → ręczny snapshot cen (starszy)
          // → `auto` z naszych tankowań i faktur → ręczne nadpisania pojedynczych krajów.
          const a = d.auto || null;
          setAuto(a);
          setRates({
            fuelPrice: { ...DEFAULT_RATES.fuelPrice, ...(d.fuelPrice || {}), ...(a?.fuelPrice || {}), ...(d.manualFuelPrice || {}) },
            tollPerKm: { ...DEFAULT_RATES.tollPerKm, ...(d.tollPerKm || {}), ...(a?.tollPerKm || {}), ...(d.manualTollPerKm || {}) },
            tollPerKmBus: { ...DEFAULT_RATES.tollPerKmBus, ...(d.tollPerKmBus || {}), ...(a?.tollPerKmBus || {}), ...(d.manualTollPerKmBus || {}) },
            defaultConsumption: d.defaultConsumption || DEFAULT_RATES.defaultConsumption,
            tankL: d.tankL || DEFAULT_RATES.tankL,
          });
          if (d.defaultConsumption) setConsumption(d.defaultConsumption);
          if (Array.isArray(d.tollCountries) && d.tollCountries.length) setTollCountries(d.tollCountries.map((c) => String(c).toUpperCase()));
          if (d.updatedAt) setRatesUpdatedAt(d.updatedAt);
        }
      } catch (e) { console.warn("[kalkulator] config load:", e); }
    })();
  }, []);

  // ── Wejście z okna zlecenia: „🗺️ Zaplanuj trasę" ──
  // Punkty z geo wchodzą od razu; adresy bez geo dociągamy geokoderem (1/s, limit Nominatim).
  const [zFrachtu, setZFrachtu] = useState(null);
  useEffect(() => {
    if (!prefill?.fracht) return;
    const f = prefill.fracht;
    let anulowane = false;
    (async () => {
      setGeocoding(true);
      const punkty = [];
      const przyblizone = [];
      for (const p of punktyTrasyZFrachtu(f)) {
        if (p.lat != null && p.lon != null) {
          punkty.push({ id: Math.random().toString(36).slice(2), label: p.label, lat: p.lat, lon: p.lon });
          continue;
        }
        const g = await geocodeZFallbackiem(p.adres, p.kod, p.miasto);
        if (!g) continue;
        if (!g.dokladny) przyblizone.push(p.label);
        punkty.push({
          id: Math.random().toString(36).slice(2),
          label: g.dokladny ? p.label : `${p.label} (≈ ${g.uzyte})`,
          lat: g.lat, lon: g.lon,
        });
      }
      if (anulowane) return;
      setGeocoding(false);
      setWaypoints(punkty);
      setResult(null);
      if (f.vehicleId) onPickVehicle(f.vehicleId);
      if (f.dataZaladunku) setStartAt(`${f.dataZaladunku}T${f.godzZaladunku || "06:00"}`);
      // Okno = OSTATNI rozładunek (R1..R5), bo to on wyznacza termin dowozu.
      let oData = f.dataRozladunku || "", oGodz = f.godzRozladunku || "";
      for (let i = 5; i >= 2; i--) {
        if (f[`dataRozladunku${i}`]) { oData = f[`dataRozladunku${i}`]; oGodz = f[`godzRozladunku${i}`] || ""; break; }
      }
      setOknoData(oData); setOknoGodz(oGodz);
      // Kierowcy nie ma w zleceniu — bierzemy go z historii pojazdu na dzień załadunku.
      let kierowca = (f.driverEmail || f.kierowcaEmail || "").trim();
      if (!kierowca && f.vehicleId) {
        const veh = vehicles.find((v) => v.id === f.vehicleId);
        const dzien = f.dataZaladunku || f.dataZlecenia || "";
        const h = (veh?.driverHistory || []).find((x) => x.email && (x.from || "0000-00-00") <= dzien && (!x.to || x.to >= dzien))
          || (veh?.driverHistory || []).filter((x) => x.email && !x.to).pop();
        if (h?.email) kierowca = h.email;
      }
      if (kierowca) setDriverEmail(kierowca);
      setZFrachtu({
        id: f.id, nr: f.nrZlecenia || f.nrRef || f.id, punktow: punkty.length,
        pominiete: punktyTrasyZFrachtu(f).length - punkty.length,
        przyblizone, kierowca: kierowca || null,
      });
      showToast(punkty.length >= 2 ? `✅ Wczytano trasę ze zlecenia (${punkty.length} pkt) — kliknij „Oblicz"` : "⚠️ Zlecenie ma za mało punktów z adresem");
      onPrefillUsed();
    })();
    return () => { anulowane = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill?.ts]);

  // ── Kierowcy widoczni w danych czasu pracy (ostatnie tygodnie) ──
  const kierowcy = useMemo(() => {
    const set = new Map();
    for (const a of driverActivities) if (a?.driverEmail) set.set(a.driverEmail, (set.get(a.driverEmail) || 0) + 1);
    return [...set.keys()].sort();
  }, [driverActivities]);

  // ── Plan przejazdu: pauzy 45 min i odpoczynki wg 561/2006, od stanu kierowcy ──
  const plan = useMemo(() => {
    if (!result?.distanceKm || !result?.durationH) return null;
    const startMs = new Date(startAt).getTime();
    if (!isFinite(startMs)) return null;
    let stan = null, stanOpis = "kierowca wypoczęty (bez stanu z tachografu)";
    // Stan z tachografu ma sens tylko dla wyjazdu „zaraz". Przy wyjeździe za dobę
    // kierowca i tak odbierze odpoczynek, który wyzeruje liczniki — udawanie,
    // że zmęczenie sprzed tygodnia go ogranicza, dałoby fałszywy plan.
    const stanSwiezy = new Date(startAt).getTime() - Date.now() < REGULATION_DAILY_REST_MS;
    if (driverEmail && !stanSwiezy) {
      stanOpis = "wyjazd za ponad 11 h — liczę jak dla wypoczętego (do tego czasu kierowca odbierze odpoczynek)";
    } else if (driverEmail) {
      const segs = driverActivities.filter((a) => a.driverEmail === driverEmail);
      if (segs.length) {
        const c = computeDriverCompliance(segs, null, new Date());
        stan = stanZCompliance(c);
        stanOpis = `stan z tachografu/GPS: dziś przejechane ${(c.daily.drive / 60).toFixed(1)} h, ciągła jazda ${(c.continuousDrive / 60).toFixed(1)} h`;
      } else {
        stanOpis = "brak danych czasu pracy dla tego kierowcy — liczę jak dla wypoczętego";
      }
    }
    const p = zaplanujPrzejazd({
      distanceKm: result.distanceKm,
      drivingMin: result.durationH * 60,
      startMs, stan, pozwolNa10h,
    });
    const zapas = zapasDoOkna(p.etaMs, oknoData, oknoGodz);
    return { ...p, stanOpis, zapas };
  }, [result, startAt, driverEmail, driverActivities, pozwolNa10h, oknoData, oknoGodz]);

  // ── Wybór pojazdu → średnie spalanie z danych operacyjnych. ──
  const onPickVehicle = (id) => {
    setVehicleId(id);
    if (!id) { setConsBasis("wpisane ręcznie"); return; }
    const ops = operacyjne.filter((o) => o.vehicleId === id && o.spalanie > 0);
    const vName = vehicles.find((v) => v.id === id)?.name || vehicles.find((v) => v.id === id)?.plate || "pojazd";
    if (ops.length) {
      const avg = ops.reduce((s, o) => s + o.spalanie, 0) / ops.length;
      setConsumption(Math.round(avg * 10) / 10);
      setConsBasis(`średnia z ${ops.length} mies. danych operacyjnych (${vName})`);
    } else {
      setConsBasis(`brak danych operacyjnych dla ${vName} — wartość domyślna`);
    }
  };

  // ── Mapa Leaflet — rysuj trasę + markery po obliczeniu. ──
  useEffect(() => {
    const L = window.L;
    if (!L || !mapRef.current) return;
    if (!mapObjRef.current) {
      mapObjRef.current = L.map(mapRef.current, { scrollWheelZoom: false }).setView([52, 15], 5);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "© OpenStreetMap", maxZoom: 18,
      }).addTo(mapObjRef.current);
    }
    const map = mapObjRef.current;
    if (layerRef.current) { map.removeLayer(layerRef.current); layerRef.current = null; }
    if (!result?.geometry) { boundsRef.current = null; return; }
    const group = L.layerGroup();
    L.polyline(result.geometry, { color: "#2563eb", weight: 4, opacity: 0.85 }).addTo(group);
    waypoints.forEach((w, i) => {
      L.marker([w.lat, w.lon]).addTo(group).bindTooltip(`${i + 1}. ${escHtml(w.label)}`, { direction: "top" });
    });
    // Pauzy 45 min i odpoczynki dobowe — tam, gdzie wypadają na trasie.
    for (const o of plan?.odcinki || []) {
      if (o.typ !== "pauza" && o.typ !== "odpoczynek") continue;
      const poz = punktNaTrasie(result.geometry, result.distanceKm, o.kmOd);
      if (!poz) continue;
      const pauza = o.typ === "pauza";
      L.circleMarker([poz.lat, poz.lon], {
        radius: pauza ? 7 : 9, color: "#fff", weight: 2,
        fillColor: pauza ? "#f59e0b" : "#7c3aed", fillOpacity: 0.95,
      }).addTo(group).bindTooltip(
        `${pauza ? "⏸️ pauza 45 min" : "🛌 odpoczynek 11 h"}<br>${fmtKiedy(o.odMs)} · ok. ${o.kmOd} km`,
        { direction: "top" }
      );
    }
    group.addTo(map);
    layerRef.current = group;
    boundsRef.current = L.polyline(result.geometry).getBounds();
    try { map.fitBounds(boundsRef.current, { padding: [30, 30] }); } catch { /* pusto */ }
    setTimeout(() => map.invalidateSize(), 100);
  }, [result, waypoints, plan]);

  // Mapa rozciąga się razem z kartą — Leaflet sam nie zauważa zmiany rozmiaru kontenera.
  useEffect(() => {
    if (!mapRef.current || typeof ResizeObserver === "undefined") return;
    // Po zmianie rozmiaru kadrujemy trasę od nowa — inaczej zostaje poza widokiem.
    let t = null;
    const ro = new ResizeObserver(() => {
      clearTimeout(t);
      t = setTimeout(() => {
        const map = mapObjRef.current;
        if (!map) return;
        map.invalidateSize();
        // Bez animacji i po jej zakończeniu — przerwane przybliżanie zostawiało trasę uciętą.
        if (boundsRef.current) { try { map.fitBounds(boundsRef.current, { padding: [30, 30], animate: false }); } catch { /* pusto */ } }
      }, 350);
    });
    ro.observe(mapRef.current);
    return () => { clearTimeout(t); ro.disconnect(); };
  }, []);

  const addWaypoint = async () => {
    const q = addInput.trim();
    if (!q) return;
    // "lat,lon" — bezpośrednie współrzędne
    const m = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (m) {
      setWaypoints((p) => [...p, { id: Math.random().toString(36).slice(2), label: `${m[1]}, ${m[2]}`, lat: +m[1], lon: +m[2] }]);
      setAddInput("");
      return;
    }
    setGeocoding(true);
    const g = await geocode(q);
    setGeocoding(false);
    if (!g) { showToast("❌ Nie znaleziono adresu: " + q); return; }
    const short = g.label.split(",").slice(0, 3).join(",");
    setWaypoints((p) => [...p, { id: Math.random().toString(36).slice(2), label: short, lat: g.lat, lon: g.lon }]);
    setAddInput("");
  };

  const removeWaypoint = (id) => setWaypoints((p) => p.filter((w) => w.id !== id));

  const compute = async () => {
    if (waypoints.length < 2) { showToast("Dodaj co najmniej 2 punkty trasy"); return; }
    if (!vehicleId) { showToast("Wybierz pojazd — bez niego spalanie jest zmyślone"); return; }
    setComputing(true);
    setResult(null);
    setProgress(null);
    try {
      const route = await osrmRoute(waypoints);
      if (!route) { showToast("❌ OSRM nie zwrócił trasy"); setComputing(false); return; }
      const distanceKm = route.distance / 1000;
      setProgress({ done: 0, total: 14 });
      const { perCountry, unknownKm } = await countrySplit(route.coordinates, distanceKm, (done, total) => setProgress({ done, total }));

      // ── Klasa auta: bus vs solówka → inna tabela myta + inny profil PTV ──
      const selVeh = vehicles.find((v) => v.id === vehicleId);
      const isBus = selVeh?.type === "Bus";
      const tollTable = isBus ? rates.tollPerKmBus : rates.tollPerKm;

      // ── Myto: PTV Developer (oficjalne stawki UE, per kraj) + PL e-TOLL z sekcji.
      //    Solówka: pełne rozbicie PTV. Bus: winiety zagranicą (0), ale w PL płaci
      //    ten sam e-TOLL co solówka → wołamy PTV i bierzemy TYLKO plEtoll.
      let tollByCountry = null; // {cc: EUR} gdy PTV zadziała (tylko solówka)
      let tollSource = "flat";
      let tollVariants = null; // {tolled, economic} — box płatnymi vs landem
      let plEtoll = null;      // realny e-TOLL PL z PTV (bez koncesji A2/A4)
      let plEtollKm = 0;
      try {
        const call = httpsCallable(functions, "tollProxy");
        const res = (await call({ waypoints: waypoints.map((w) => ({ lat: w.lat, lng: w.lon })), profile: "EUR_TRUCK_7_49T", plInRoute: (perCountry.PL || 0) > 0 })).data;
        if (res?.success) {
          if (res.plHasEtoll) { plEtoll = res.plEtoll; plEtollKm = res.plEtollKm || 0; }
          if (!isBus && res.perCountry) {
            tollByCountry = res.perCountry;
            tollSource = "ptv";
            tollVariants = { tolled: res.tolled }; // do czasu/km; wariant landem liczony politycznie per kraj
          }
        }
      } catch (e) { console.warn("[kalkulator] tollProxy:", e?.message || e); }

      // ── Polska: nadpisujemy PL realnym e-TOLL z PTV (suma sekcji systemu
      //    państwowego, bez koncesji A2 AWSA / A4 Stalexport, które kierowcy omijają).
      //    Fallback: km_PL × stawka flat gdy PTV nie policzył (brak klucza/api-error).
      let plOverride = null;
      if (tollByCountry && (tollByCountry.PL !== undefined || (perCountry.PL || 0) > 0)) {
        const plPtv = tollByCountry.PL || 0;
        const plReal = (plEtoll != null) ? plEtoll : (perCountry.PL || 0) * (tollTable.PL ?? 0);
        tollByCountry.PL = plReal;
        plOverride = { ptv: plPtv, real: plReal, km: plEtollKm, source: plEtoll != null ? "etoll" : "flat" };
        // Skoryguj total wariantu płatnego w boxie o różnicę PL.
        if (tollVariants?.tolled) tollVariants.tolled.total = Math.max(0, tollVariants.tolled.total - plPtv + plReal);
      } else if (isBus && plEtoll != null && (perCountry.PL || 0) > 0) {
        // Bus: brak rozbicia PTV, ale PL e-TOLL policzony z sekcji — pokaż w infoboxie.
        plOverride = { ptv: (perCountry.PL || 0) * (tollTable.PL ?? 0), real: plEtoll, km: plEtollKm, source: "etoll", bus: true };
      }

      const cons = parseFloat(consumption) || DEFAULT_RATES.defaultConsumption;
      const avgFuel = Object.values(rates.fuelPrice).reduce((a, b) => a + b, 0) / Object.values(rates.fuelPrice).length;
      const tollPay = new Set(tollCountries); // kraje z płatnym mytem; reszta = landem (0)
      const rows = [];
      let fuelTotal = 0, tollTotal = 0, allTollTotal = 0; // tollTotal = wg zasady floty; allTollTotal = gdyby wszędzie płatnymi
      const entries = Object.entries(perCountry).sort((a, b) => b[1] - a[1]);
      if (unknownKm > 0.5) entries.push(["??", unknownKm]);
      for (const [cc, km] of entries) {
        const liters = (km * cons) / 100;
        const price = cc === "??" ? avgFuel : (rates.fuelPrice[cc] ?? avgFuel);
        const fuelCost = liters * price;
        // Myto pełne (płatnymi) per kraj — PTV jeśli dostępne, inaczej flat-rate; PL = e-TOLL na ścieżce flat.
        const tollFull = tollByCountry
          ? (tollByCountry[cc] || 0)
          : (cc === "??" ? 0 : (cc === "PL" && plEtoll != null ? plEtoll : km * (tollTable[cc] ?? 0)));
        // Polityka floty: myto liczymy TYLKO w krajach płatnych (DE/AT/CZ/IT/PL); reszta = landem (0).
        const pay = cc !== "??" && tollPay.has(cc);
        const tollCost = pay ? tollFull : 0;
        fuelTotal += fuelCost;
        tollTotal += tollCost;
        allTollTotal += tollFull;
        rows.push({ cc, km, liters, price, fuelCost, tollCost, tollFull, land: !pay && cc !== "??" && tollFull > 0 });
      }
      // PTV może zwrócić myto dla kraju, którego nie wykrył podział km — dolicz (z polityką).
      if (tollByCountry) {
        const seen = new Set(entries.map(([cc]) => cc));
        for (const [cc, eur] of Object.entries(tollByCountry)) {
          if (!seen.has(cc) && eur > 0) {
            const pay = tollPay.has(cc);
            allTollTotal += eur;
            if (pay) tollTotal += eur;
            rows.push({ cc, km: 0, liters: 0, price: 0, fuelCost: 0, tollCost: pay ? eur : 0, tollFull: eur, land: !pay });
          }
        }
      }
      setResult({
        geometry: route.coordinates,
        distanceKm,
        // Czas: preferuj realny czas ciężarówki z PTV (wariant płatny); OSRM = ~auto (zaniża).
        durationH: tollVariants?.tolled?.durationH ?? (route.duration / 3600),
        rows,
        fuelTotal,
        tollTotal,
        allTollTotal,
        tollCountriesUsed: [...tollPay],
        grand: fuelTotal + tollTotal,
        cons,
        consBasis,
        tollSource,
        tollVariants,
        plOverride,
        isBus,
        vehName: selVeh?.name || selVeh?.plate || "",
        hasUnknown: unknownKm > 0.5,
      });
    } catch (e) {
      console.error("[kalkulator] compute:", e);
      showToast("❌ Błąd obliczeń: " + (e?.message || e));
    } finally {
      setComputing(false);
      setProgress(null);
    }
  };

  // Skąd wzięła się cena/stawka dla kraju — pokazywane w tabeli stawek.
  const zrodloPaliwa = (cc) => {
    const m = auto?.fuelMeta?.[cc];
    if (m) return `nasze tankowania: ${m.litry} L w ${auto.okno || 3} mc`;
    return "szacunek (brak naszych tankowań)";
  };
  const zrodloMyta = (cc) => {
    const m = auto?.tollMeta?.[cc];
    if (m) return `nasze faktury: ${m.eur} € / ${m.km} km`;
    return "szacunek (brak naszych faktur)";
  };

  const odswiezAuto = async () => {
    setRefreshingAuto(true);
    try {
      const call = httpsCallable(functions, "refreshKalkulatorRatesNow");
      const r = (await call()).data;
      const snap = await getDoc(doc(db, "config", "kalkulatorTras"));
      const d = snap.exists() ? snap.data() : {};
      const a = d.auto || null;
      setAuto(a);
      setRates((prev) => ({
        ...prev,
        fuelPrice: { ...DEFAULT_RATES.fuelPrice, ...(d.fuelPrice || {}), ...(a?.fuelPrice || {}), ...(d.manualFuelPrice || {}) },
        tollPerKm: { ...DEFAULT_RATES.tollPerKm, ...(d.tollPerKm || {}), ...(a?.tollPerKm || {}), ...(d.manualTollPerKm || {}) },
        tollPerKmBus: { ...DEFAULT_RATES.tollPerKmBus, ...(d.tollPerKmBus || {}), ...(a?.tollPerKmBus || {}), ...(d.manualTollPerKmBus || {}) },
      }));
      showToast(`✅ Przeliczone: paliwo ${Object.keys(r.fuelPrice || {}).length} krajów, myto ${Object.keys(r.tollPerKm || {}).length}`);
    } catch (e) {
      console.error("[kalkulator] odswiezAuto:", e);
      showToast("❌ Nie udało się przeliczyć: " + (e?.message || e));
    } finally { setRefreshingAuto(false); }
  };

  const [zapisujePlan, setZapisujePlan] = useState(false);
  const [zapisanyPlan, setZapisanyPlan] = useState(false);
  const zapiszPlan = async () => {
    if (!zFrachtu?.id || !plan || !result) return;
    setZapisujePlan(true);
    try {
      await onZapiszPlan(zFrachtu.id, {
        zapisanyAt: new Date().toISOString(),
        zapisanyBy: currentUser?.email || null,
        wyjazdAt: new Date(startAt).toISOString(),
        etaAt: new Date(plan.etaMs).toISOString(),
        kierowca: driverEmail || null,
        vehicleId,
        km: Math.round(result.distanceKm),
        jazdaMin: Math.round(plan.jazdaMin),
        przerwyMin: plan.przerwyMin,
        odpoczynkiMin: plan.odpoczynkiMin,
        spalanie: result.cons,
        litry: Math.round(result.rows.reduce((a, r) => a + r.liters, 0)),
        kosztPaliwa: Math.round(result.fuelTotal * 100) / 100,
        kosztMyta: Math.round(result.tollTotal * 100) / 100,
        kosztRazem: Math.round(result.grand * 100) / 100,
        kmPerKraj: Object.fromEntries(result.rows.filter(r => r.cc !== "??").map(r => [r.cc, Math.round(r.km)])),
        // Pauzy i odpoczynki z kilometrem — po trasie sprawdzimy, czy wypadły tam, gdzie miały.
        postoje: plan.odcinki.filter(o => o.typ === "pauza" || o.typ === "odpoczynek")
          .map(o => ({ typ: o.typ, odAt: new Date(o.odMs).toISOString(), minut: Math.round(o.minut), km: o.kmOd })),
        zrodloStawek: auto?.policzoneAt || null,
        zrodloMyta: result.tollSource || null,
      });
      setZapisanyPlan(true);
      showToast("✅ Plan zapisany przy zleceniu");
    } catch (e) {
      console.error("[kalkulator] zapiszPlan:", e);
      showToast("❌ Nie udało się zapisać planu: " + (e?.message || e));
    } finally { setZapisujePlan(false); }
  };

  const saveRates = async () => {
    setSavingRates(true);
    try {
      const now = new Date().toISOString();
      // Zapisujemy WYŁĄCZNIE to, co user zmienił wobec stawek z naszych danych —
      // inaczej pełna kopia zamroziłaby ceny i comiesięczne przeliczanie nic by nie dało.
      const bazaF = { ...DEFAULT_RATES.fuelPrice, ...(auto?.fuelPrice || {}) };
      const bazaT = { ...DEFAULT_RATES.tollPerKm, ...(auto?.tollPerKm || {}) };
      const roz = (cur, baza) => Object.fromEntries(Object.entries(cur).filter(([k, v]) => Math.abs((Number(v) || 0) - (Number(baza[k]) || 0)) > 0.0005));
      await setDoc(doc(db, "config", "kalkulatorTras"), {
        manualFuelPrice: roz(rates.fuelPrice, bazaF),
        manualTollPerKm: roz(rates.tollPerKm, bazaT),
        defaultConsumption: rates.defaultConsumption,
        tankL: rates.tankL,
        vehicleType: VEHICLE_TYPE,
        updatedAt: now,
        updatedBy: currentUser?.email || null,
      }, { merge: true });
      setRatesUpdatedAt(now);
      logAction("update", "config", { section: "kalkulatorTras" });
      showToast("✅ Stawki zapisane");
    } catch (e) {
      console.error("[kalkulator] saveRates:", e);
      showToast("❌ Nie udało się zapisać stawek");
    } finally { setSavingRates(false); }
  };

  // ── Admin: zapis klucza TollGuru przez CF (klient nie czyta klucza). ──
  const saveTollKey = async () => {
    const k = tollKeyInput.trim();
    if (!k) { showToast("Wklej klucz API PTV"); return; }
    setSavingKey(true);
    try {
      await httpsCallable(functions, "setTollKey")({ apiKey: k });
      setTollKeyInput("");
      showToast("✅ Klucz PTV zapisany — myto pójdzie z oficjalnych stawek");
    } catch (e) {
      console.error("[kalkulator] setTollKey:", e);
      showToast("❌ Nie udało się zapisać klucza (tylko admin)");
    } finally { setSavingKey(false); }
  };

  const grandPLN = result && eurRate ? result.grand * eurRate : null;
  // Kraje pokazywane w edytorze stawek — te z domyślnych + ewentualne z configu.
  const editorCountries = Object.keys(DEFAULT_RATES.fuelPrice);

  const kafel = "rounded-xl border border-gray-100 bg-gray-50/70 px-3.5 py-3";

  return (
    <div>
      <h2 className="text-xl font-bold text-gray-900 mb-1">Kalkulator tras</h2>
      <p className="text-sm text-gray-500 mb-5">Szacunkowy koszt trasy — paliwo per kraj + myto. Wynik orientacyjny, nie 1:1.</p>

      <div className="grid grid-cols-1 lg:grid-cols-[400px_minmax(0,1fr)] gap-5">
        {/* ── Panel wejścia ── */}
        <div className="bg-white rounded-2xl border border-gray-100 p-5">
          <h3 className="text-sm font-semibold text-gray-700 mb-3"><Ikona n="pinezka" className="mr-1.5 text-blue-600" />Trasa</h3>
          {zFrachtu && (
            <div className="mb-3 text-xs px-3 py-2 rounded-lg bg-teal-50 text-teal-800 border border-teal-100">
              Ze zlecenia <b>{zFrachtu.nr}</b> — {zFrachtu.punktow} pkt trasy
              {zFrachtu.kierowca && <>, kierowca <b>{zFrachtu.kierowca}</b></>}
              {zFrachtu.pominiete > 0 && <>, {zFrachtu.pominiete} bez adresu (pominięte)</>}
              {zFrachtu.przyblizone?.length > 0 && (
                <div className="mt-1 text-amber-700">
                  ⚠️ Adres nieznaleziony co do numeru — punkt ustawiony na miasto: {zFrachtu.przyblizone.join(", ")}. Kilometry mogą się różnić o kilka.
                </div>
              )}
            </div>
          )}

          <div className="space-y-2 mb-3">
            {waypoints.map((w, i) => (
              <div key={w.id} className="flex items-center gap-2 text-sm">
                <span className="w-6 h-6 flex items-center justify-center rounded-full bg-blue-50 text-blue-600 text-xs font-semibold shrink-0">{i + 1}</span>
                <span className="flex-1 truncate text-gray-700" title={w.label}>{w.label}</span>
                <button onClick={() => removeWaypoint(w.id)} className="text-gray-300 hover:text-red-700 shrink-0" title="Usuń"><Ikona n="iks" /></button>
              </div>
            ))}
            {waypoints.length === 0 && <p className="text-xs text-gray-500">Brak punktów. Dodaj miasto/adres albo „lat, lon".</p>}
          </div>

          <div className="flex gap-2 mb-4">
            <input
              value={addInput}
              onChange={(e) => setAddInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") addWaypoint(); }}
              placeholder="Kielce  ·  Berlin  ·  50.87, 20.63"
              className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-100"
            />
            <button onClick={addWaypoint} disabled={geocoding} className="px-3 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 text-sm text-gray-700 disabled:opacity-50">
              {geocoding ? "…" : <><Ikona n="plus" className="mr-1" />Dodaj</>}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 mb-4">
            <label className="text-xs text-gray-500">
              Pojazd
              <select value={vehicleId} onChange={(e) => onPickVehicle(e.target.value)} className="mt-1 w-full px-2 py-2 rounded-lg border border-gray-200 text-sm text-gray-700">
                <option value="">— wybierz pojazd —</option>
                {vehicles.filter((v) => !v.archived).map((v) => <option key={v.id} value={v.id}>{v.name || v.plate || v.id}</option>)}
              </select>
            </label>
            <label className="text-xs text-gray-500">
              Spalanie L/100
              <input type="number" step="0.1" value={consumption} onChange={(e) => { setConsumption(e.target.value); setConsBasis("wpisane ręcznie"); }} className="mt-1 w-full px-2 py-2 rounded-lg border border-gray-200 text-sm text-gray-700" />
            </label>
          </div>

          <div className="mt-4 pt-4 border-t border-gray-100">
            <h3 className="text-sm font-semibold text-gray-700 mb-3"><Ikona n="zegar" className="mr-1.5 text-blue-600" />Plan czasu (tachograf)</h3>
            <label className="block text-xs text-gray-500">Wyjazd</label>
            <input type="datetime-local" value={startAt} onChange={(e) => setStartAt(e.target.value)}
              className="mt-1 w-full px-2 py-2 rounded-lg border border-gray-200 text-sm text-gray-700" />
            <label className="block text-xs text-gray-500 mt-2">Kierowca</label>
            <select value={driverEmail} onChange={(e) => setDriverEmail(e.target.value)}
              className="mt-1 w-full px-2 py-2 rounded-lg border border-gray-200 text-sm text-gray-700">
              <option value="">— wypoczęty (bez stanu z tachografu) —</option>
              {kierowcy.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-gray-500">Rozładunek do (opcjonalnie)</label>
                <input type="date" value={oknoData} onChange={(e) => setOknoData(e.target.value)}
                  className="mt-1 w-full px-2 py-2 rounded-lg border border-gray-200 text-sm text-gray-700" />
              </div>
              <div>
                <label className="block text-xs text-gray-500">godz.</label>
                <input type="time" value={oknoGodz} onChange={(e) => setOknoGodz(e.target.value)}
                  className="mt-1 w-full px-2 py-2 rounded-lg border border-gray-200 text-sm text-gray-700" />
              </div>
            </div>
            <label className="mt-2 flex items-center gap-2 text-xs text-gray-500">
              <input type="checkbox" checked={pozwolNa10h} onChange={(e) => setPozwolNa10h(e.target.checked)} />
              wolno wydłużyć dobę do 10 h jazdy (max 2× w tygodniu)
            </label>
          </div>

          <button onClick={compute} disabled={computing || waypoints.length < 2 || !vehicleId} className="w-full py-2.5 mt-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-50">
            {computing ? (progress ? `Analizuję kraje… ${progress.done}/${progress.total}` : "Liczę trasę…")
              : !vehicleId ? "Wybierz pojazd, żeby policzyć"
              : "Oblicz koszt trasy"}
          </button>
          {computing && progress && <p className="text-[11px] text-gray-500 mt-2 text-center">Reverse-geocode punktów trasy (Nominatim, ~1/s)</p>}
        </div>

        {/* ── Mapa ── */}
        <div className="bg-white rounded-2xl border border-gray-100 p-1.5 overflow-hidden flex flex-col">
          {/* Rozmiar trzyma opakowanie — na samym węźle mapy nie zmieniamy klas, bo należą do Leafleta. */}
          <div className="flex-1" style={{ position: "relative", minHeight: 420 }}>
            <div ref={mapRef} style={{ position: "absolute", inset: 0, borderRadius: 12 }} />
          </div>
        </div>
      </div>

      {/* ── Wynik ── */}
      {result && (
        <div className="mt-5 bg-white rounded-2xl border border-gray-100 p-5">
            <div className="grid gap-3 mb-4 grid-cols-2 md:grid-cols-5">
              <div className="rounded-xl bg-blue-600 text-white px-3.5 py-3 col-span-2 md:col-span-1">
                <div className="text-[11px] text-blue-100 flex items-center gap-1"><Ikona n="euro" size={13} />Koszt trasy · szacunek</div>
                <div className="text-2xl font-bold leading-tight mt-0.5">{fmtEUR(result.grand)}</div>
                {grandPLN != null && <div className="text-xs text-blue-100">≈ {grandPLN.toLocaleString("pl-PL", { maximumFractionDigits: 0 })} zł</div>}
              </div>
              <div className={kafel}>
                <div className="text-[11px] text-gray-500 flex items-center gap-1"><Ikona n="droga" size={13} />Dystans</div>
                <div className="text-lg font-semibold text-gray-900 leading-tight mt-0.5">{result.distanceKm.toLocaleString("pl-PL", { maximumFractionDigits: 0 })} km</div>
              </div>
              <div className={kafel}>
                <div className="text-[11px] text-gray-500 flex items-center gap-1"><Ikona n="zegar" size={13} />Czas jazdy</div>
                <div className="text-lg font-semibold text-gray-900 leading-tight mt-0.5">{result.durationH.toFixed(1)} h</div>
              </div>
              <div className={kafel}>
                <div className="text-[11px] text-gray-500 flex items-center gap-1"><Ikona n="paliwo" size={13} />Paliwo</div>
                <div className="text-lg font-semibold text-gray-900 leading-tight mt-0.5">{fmtEUR2(result.fuelTotal)}</div>
                <div className="text-[11px] text-gray-500">{result.cons} L/100</div>
              </div>
              <div className={kafel}>
                <div className="text-[11px] text-gray-500 flex items-center gap-1"><Ikona n="droga" size={13} />Myto</div>
                <div className="text-lg font-semibold text-gray-900 leading-tight mt-0.5">{fmtEUR2(result.tollTotal)}</div>
                <div className={`text-[11px] font-medium ${result.tollSource === "ptv" ? "text-green-700" : "text-amber-700"}`}>{result.tollSource === "ptv" ? "PTV oficjalne" : "szacunek flat-rate"}</div>
              </div>
            </div>

          <div className={plan ? "xl:grid xl:grid-cols-2 xl:gap-5 xl:items-start" : ""}>
          <div>
          {/* ── Box: myto wg zasady floty (płatne w wybranych krajach) vs gdyby wszędzie płatnymi ── */}
          {result.tollSource === "ptv" && result.allTollTotal > result.tollTotal + 0.01 && (() => {
            const save = result.allTollTotal - result.tollTotal;
            const payCC = result.tollCountriesUsed;
            const landCC = result.rows.filter((r) => r.land).map((r) => r.cc);
            return (
              <div className="mb-4 rounded-xl border border-gray-100 overflow-hidden">
                <div className="grid grid-cols-2 text-sm">
                  <div className="p-3 bg-green-50/40 border-r border-gray-100">
                    <div className="text-[11px] text-gray-500 mb-0.5"><Ikona n="lisc" className="text-green-700" /> Wg Waszej zasady</div>
                    <div className="font-bold text-gray-800">{fmtEUR2(result.tollTotal)} <span className="font-normal text-gray-500 text-xs">myto</span></div>
                    <div className="text-[11px] text-gray-500">płatne: {payCC.join(" · ") || "—"}</div>
                  </div>
                  <div className="p-3 bg-gray-50/60">
                    <div className="text-[11px] text-gray-500 mb-0.5"><Ikona n="droga" /> Gdyby wszędzie płatnymi</div>
                    <div className="font-bold text-gray-500">{fmtEUR2(result.allTollTotal)} <span className="font-normal text-gray-500 text-xs">myto</span></div>
                    <div className="text-[11px] text-gray-500">landem w: {landCC.length ? landCC.join(" · ") : "—"}</div>
                  </div>
                </div>
                <div className="px-3 py-2 bg-gray-50 text-[11px] text-gray-600 border-t border-gray-100">
                  Zasada floty: płatne drogi w <b>{payCC.join(", ")}</b> (PL = e-TOLL), reszta <b>landem</b> (krajówki, myto 0).
                  {" "}Omijanie płatnych oszczędza <b>{fmtEUR2(save)}</b> myta na tej trasie.
                </div>
              </div>
            );
          })()}

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-gray-500 border-b border-gray-100">
                  <th className="text-left font-medium py-1.5">Kraj</th>
                  <th className="text-right font-medium">km</th>
                  <th className="text-right font-medium">Litry</th>
                  <th className="text-right font-medium">€/L</th>
                  <th className="text-right font-medium">Paliwo</th>
                  <th className="text-right font-medium">Myto</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.cc} className="border-b border-gray-50">
                    <td className="py-1.5 text-gray-700">{flag(r.cc)} {cName(r.cc)}</td>
                    <td className="text-right text-gray-600">{r.km.toLocaleString("pl-PL", { maximumFractionDigits: 0 })}</td>
                    <td className="text-right text-gray-600">{r.liters.toLocaleString("pl-PL", { maximumFractionDigits: 0 })}</td>
                    <td className="text-right text-gray-500">{r.price.toFixed(2)}</td>
                    <td className="text-right text-gray-700">{fmtEUR2(r.fuelCost)}</td>
                    <td className="text-right text-gray-700">{r.tollCost > 0 ? fmtEUR2(r.tollCost) : (r.land ? <span className="text-green-700 text-xs">landem</span> : "—")}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="text-sm font-semibold text-gray-800">
                  <td className="pt-2">Razem</td>
                  <td className="pt-2 text-right">{result.distanceKm.toLocaleString("pl-PL", { maximumFractionDigits: 0 })}</td>
                  <td></td><td></td>
                  <td className="pt-2 text-right">{fmtEUR2(result.fuelTotal)}</td>
                  <td className="pt-2 text-right">{fmtEUR2(result.tollTotal)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          {result.hasUnknown && <p className="text-[11px] text-amber-700 mt-2">⚠️ Część trasy bez rozpoznanego kraju — wyceniona średnią ceną paliwa, bez myta.</p>}

          </div>
          {/* ── Plan przejazdu wg tachografu ── */}
          {plan && (
            <div className="mt-4 xl:mt-0 rounded-xl border border-gray-100 overflow-hidden">
              <div className="px-4 py-3 bg-gray-50 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-gray-800"><Ikona n="zegar" className="text-blue-600" /> Plan przejazdu</div>
                <div className="text-xs text-gray-500">
                  wyjazd <b>{fmtKiedy(new Date(startAt).getTime())}</b> · dojazd <b className="text-gray-800">{fmtKiedy(plan.etaMs)}</b>
                  {plan.dob > 0 && <> · {plan.dob === 1 ? "1 nocleg" : `${plan.dob} noclegi`}</>}
                </div>
              </div>

              {plan.zapas != null && (
                <div className={`px-4 py-2 text-sm ${plan.zapas >= 0 ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>
                  {plan.zapas >= 0
                    ? <>✅ Zdąży na okno rozładunku — <b>zapas {fmtHm(plan.zapas)}</b></>
                    : <>⚠️ Nie zdąży — <b>spóźnienie {fmtHm(-plan.zapas)}</b>. Wyjazd trzeba przesunąć wcześniej albo przesunąć okno.</>}
                </div>
              )}

              <div className="px-4 py-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-center border-b border-gray-100">
                <div><div className="text-[11px] text-gray-500">Jazda</div><div className="text-sm font-semibold text-gray-800">{fmtHm(plan.jazdaMin)}</div></div>
                <div><div className="text-[11px] text-gray-500">Pauzy 45 min</div><div className="text-sm font-semibold text-gray-800">{plan.przerwyMin ? fmtHm(plan.przerwyMin) : "—"}</div></div>
                <div><div className="text-[11px] text-gray-500">Odpoczynki</div><div className="text-sm font-semibold text-gray-800">{plan.odpoczynkiMin ? fmtHm(plan.odpoczynkiMin) : "—"}</div></div>
                <div><div className="text-[11px] text-gray-500">Od wyjazdu do dojazdu</div><div className="text-sm font-semibold text-gray-800">{fmtHm(Math.round((plan.etaMs - new Date(startAt).getTime()) / 60000))}</div></div>
              </div>

              <div className="max-h-[26rem] overflow-y-auto divide-y divide-gray-50">
                {plan.odcinki.map((o, i) => (
                  <div key={i} className="px-4 py-2 flex items-center gap-3 text-sm">
                    <span className="w-28 shrink-0 text-xs text-gray-500">{fmtKiedy(o.odMs)}</span>
                    <span className="w-6 text-center">{o.typ === "jazda" ? <Ikona n="auto" className="text-blue-600" /> : o.typ === "pauza" ? <Ikona n="pauza" className="text-amber-500" /> : o.typ === "odpoczynek" ? <Ikona n="lozko" className="text-violet-600" /> : <Ikona n="paczka" className="text-gray-500" />}</span>
                    <span className="flex-1 text-gray-700">
                      {o.typ === "jazda" ? <>jazda {fmtHm(Math.round(o.minut))} <span className="text-gray-500">· km {o.kmOd}–{o.kmDo}</span></>
                        : o.typ === "pauza" ? <>pauza 45 min <span className="text-gray-500">· ok. {o.kmOd} km · {o.powod}</span></>
                        : o.typ === "odpoczynek" ? <>odpoczynek {fmtHm(Math.round(o.minut))} <span className="text-gray-500">· ok. {o.kmOd} km · {o.powod}</span></>
                        : <>{o.powod} {fmtHm(Math.round(o.minut))}</>}
                    </span>
                    <span className="text-xs text-gray-500 shrink-0">do {fmtKiedy(o.doMs)}</span>
                  </div>
                ))}
              </div>

              {zFrachtu?.id && onZapiszPlan && (
                <div className="px-4 py-2 border-t border-gray-100 flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] text-gray-500">Zapisz plan przy zleceniu {zFrachtu.nr} — po trasie porównamy go z wykonaniem.</span>
                  <button onClick={zapiszPlan} disabled={zapisujePlan}
                    className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium disabled:opacity-50">
                    {zapisujePlan ? "Zapisuję…" : zapisanyPlan ? "✅ Zapisany" : "💾 Zapisz plan do zlecenia"}
                  </button>
                </div>
              )}
              <div className="px-4 py-2 bg-gray-50 border-t border-gray-100 text-[11px] text-gray-500">
                {plan.stanOpis}. Pauzy i odpoczynki wg 561/2006 (4 h 30 min jazdy → 45 min, doba {pozwolNa10h ? "do 10 h" : "9 h"} → 11 h odpoczynku).
                Czas jazdy z routingu samochodowego — dla ciężarówki będzie nieco dłuższy.
                {plan.ostrzezenia.map((w, i) => <div key={i} className="mt-1 text-amber-700">⚠️ {w}</div>)}
              </div>
            </div>
          )}
          </div>

          {/* ── Podstawa wyliczeń (na czym opiera się szacunek) ── */}
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl bg-gray-50 border border-gray-100 p-3">
              <div className="text-xs font-semibold text-gray-700 mb-1"><Ikona n="paliwo" /> Paliwo — jak liczone</div>
              <p className="text-[11px] leading-relaxed text-gray-500">
                Osobno dla każdego kraju: <b>km w kraju × spalanie ({result.cons} L/100) × cena diesla tego kraju</b>.<br />
                Spalanie: {result.consBasis}.<br />
                Ceny diesla: {auto?.fuelPrice
                  ? <>średnia <b>z naszych tankowań</b> ({(auto.miesiace || []).slice().reverse().join(", ")}), netto po rabatach kart — {Object.keys(auto.fuelPrice).length} krajów. Kraje bez naszych tankowań: szacunek.</>
                  : ratesUpdatedAt
                  ? <>stan na <b>{fmtDatePL(ratesUpdatedAt)}</b> (z tabeli stawek poniżej)</>
                  : <>wartości <b>domyślne</b> (orientacyjne, stan lipiec 2026)</>}<br />
                To jedna cena „bieżąca" na kraj — <b>nie</b> kurs z konkretnego dnia trasy.
              </p>
            </div>
            <div className="rounded-xl bg-gray-50 border border-gray-100 p-3">
              <div className="text-xs font-semibold text-gray-700 mb-1 flex items-center gap-2">
                <span><Ikona n="droga" /> Myto — jak liczone</span>
                {result.tollSource === "ptv"
                  ? <span className="px-1.5 py-0.5 rounded bg-green-100 text-green-700 text-[10px] font-medium">PTV · oficjalne</span>
                  : <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-medium">szacunek · flat-rate</span>}
              </div>
              {result.tollSource === "ptv" ? (
                <p className="text-[11px] leading-relaxed text-gray-500">
                  <b>Oficjalne stawki PTV Developer</b> — myto per kraj wg realnych taryf operatorów (Toll Collect, ASFA…) i geometrii płatnych dróg, dla klasy solówka 3,5–7,49 t.<br />
                  <b>Zasada floty:</b> myto naliczane tylko w krajach płatnych ({(result.tollCountriesUsed || []).join(", ")}); w pozostałych jedziecie <b>landem</b> (krajówki) → myto 0.<br />
                  {result.plOverride && result.plOverride.source === "etoll"
                    ? <><b>Polska: realny e-TOLL</b> — suma sekcji systemu państwowego ({result.plOverride.km} km × 0,41 PLN/km), z pominięciem koncesji A2 AWSA / A4 Stalexport, które kierowcy omijają. PTV z koncesją liczył PL {fmtEUR2(result.plOverride.ptv)} → skorygowane na {fmtEUR2(result.plOverride.real)}.<br /></>
                    : result.plOverride && <><b>Polska: fallback</b> — km_PL × 0,02 €/km (PTV nie zwrócił sekcji e-TOLL). PTV liczył PL {fmtEUR2(result.plOverride.ptv)} → nadpisane na {fmtEUR2(result.plOverride.real)}.<br /></>}
                  Kwoty spoza EUR przeliczone zgrubnym kursem.
                </p>
              ) : (
                <p className="text-[11px] leading-relaxed text-gray-500">
                  {result.isBus
                    ? <><b>BUS</b> — zagranicą tylko winiety (koszt <b>roczny/okresowy</b>, nie per trasa) → myto zagr. <b>= 0</b>.{result.plOverride && result.plOverride.source === "etoll"
                        ? <> <b>Polska: realny e-TOLL</b> {fmtEUR2(result.plOverride.real)} ({result.plOverride.km} km × 0,41 PLN/km, z sekcji PTV) — bus płaci e-TOLL jak solówka.</>
                        : <> Polska: km_PL × 0,02 €/km (fallback).</>}</>
                    : <><b>km w kraju × stawka €/km</b> — <b>fallback</b>, bo PTV niedostępne (brak klucza / błąd API). Solówka lekka ~7,2 t — realne liczy PTV powyżej.</>}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Edytor stawek ── */}
      <div className="mt-5 bg-white rounded-2xl border border-gray-100 p-5">
        <button onClick={() => setRatesOpen((o) => !o)} className="w-full flex items-center justify-between text-sm font-semibold text-gray-700">
          <span>Stawki (ceny diesla €/L · myto €/km per kraj){auto?.policzoneAt
            ? <span className="ml-2 font-normal text-emerald-700">· z naszych danych, {fmtDatePL(auto.policzoneAt)}</span>
            : ratesUpdatedAt ? <span className="ml-2 font-normal text-gray-500">· stan {fmtDatePL(ratesUpdatedAt)}</span>
            : <span className="ml-2 font-normal text-gray-500">· wartości domyślne</span>}</span>
          <span className="text-gray-500">{ratesOpen ? "▲" : "▼"}</span>
        </button>
        {ratesOpen && (
          <div className="mt-4">
            {canEdit && (
              <div className="mb-4 rounded-xl bg-blue-50/50 border border-blue-100 p-3">
                <div className="text-xs font-semibold text-gray-700 mb-1"><Ikona n="klucz" /> Klucz PTV Developer (realne myto)</div>
                <p className="text-[11px] text-gray-500 mb-2">
                  Załóż konto na <b>developer.myptv.com</b> (Free Plan, bez karty) → wygeneruj klucz → wklej tutaj. Myto liczy się z <b>oficjalnych stawek UE</b> (w tym Polska). Klucz zapisuje się bezpiecznie (przez serwer, nie w przeglądarce).
                </p>
                <div className="flex gap-2">
                  <input type="password" value={tollKeyInput} onChange={(e) => setTollKeyInput(e.target.value)} placeholder="klucz PTV Developer" autoComplete="off"
                    className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-100" />
                  <button onClick={saveTollKey} disabled={savingKey} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm disabled:opacity-50">
                    {savingKey ? "…" : "Zapisz klucz"}
                  </button>
                </div>
                <p className="text-[11px] text-gray-500 mt-2">Poniższe stawki €/km działają jako <b>fallback</b>, gdy PTV jest niedostępne.</p>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-gray-500 border-b border-gray-100">
                    <th className="text-left font-medium py-1.5">Kraj</th>
                    <th className="text-right font-medium">Diesel €/L</th>
                    <th className="text-right font-medium">Myto €/km (fallback)</th>
                    <th className="text-left font-medium pl-3">Skąd</th>
                  </tr>
                </thead>
                <tbody>
                  {editorCountries.map((cc) => (
                    <tr key={cc} className="border-b border-gray-50">
                      <td className="py-1 text-gray-700">{flag(cc)} {cName(cc)}</td>
                      <td className="text-right">
                        <input type="number" step="0.01" disabled={!canEdit} value={rates.fuelPrice[cc] ?? ""}
                          onChange={(e) => setRates((r) => ({ ...r, fuelPrice: { ...r.fuelPrice, [cc]: parseFloat(e.target.value) || 0 } }))}
                          className="w-20 px-2 py-1 rounded border border-gray-200 text-right text-sm disabled:bg-gray-50 disabled:text-gray-500" />
                      </td>
                      <td className="text-right">
                        <input type="number" step="0.01" disabled={!canEdit} value={rates.tollPerKm[cc] ?? ""}
                          onChange={(e) => setRates((r) => ({ ...r, tollPerKm: { ...r.tollPerKm, [cc]: parseFloat(e.target.value) || 0 } }))}
                          className="w-20 px-2 py-1 rounded border border-gray-200 text-right text-sm disabled:bg-gray-50 disabled:text-gray-500" />
                      </td>
                      <td className="pl-3 text-[11px] text-gray-500 whitespace-nowrap">
                        <span className={auto?.fuelMeta?.[cc] ? "text-emerald-700" : ""}><Ikona n="paliwo" /> {zrodloPaliwa(cc)}</span>
                        <span className="mx-1 text-gray-300">·</span>
                        <span className={auto?.tollMeta?.[cc] ? "text-emerald-700" : ""}><Ikona n="droga" /> {zrodloMyta(cc)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {canEdit && (
              <div className="mt-4 flex justify-end gap-2">
                <button onClick={odswiezAuto} disabled={refreshingAuto} title="Przelicz ceny diesla i myto z naszych tankowań i faktur (3 ostatnie miesiące)"
                  className="px-4 py-2 rounded-lg border border-gray-200 hover:bg-gray-50 text-sm disabled:opacity-50">
                  {refreshingAuto ? "Przeliczam…" : <><Ikona n="odswiez" /> Przelicz z naszych danych</>}
                </button>
                <button onClick={saveRates} disabled={savingRates} className="px-4 py-2 rounded-lg bg-gray-900 hover:bg-black text-white text-sm disabled:opacity-50">
                  {savingRates ? "Zapisuję…" : "Zapisz stawki"}
                </button>
              </div>
            )}
            <p className="text-[11px] text-gray-500 mt-3">
              Na <b className="text-emerald-700">zielono</b> — policzone z naszych danych: cena diesla z tankowań kartami (netto, po rabatach),
              myto z faktur NegoMetal i e-TOLL podzielonych przez kilometry w danym kraju. Odświeżane automatycznie 5. dnia miesiąca
              {auto?.policzoneAt ? <> (ostatnio {fmtDatePL(auto.policzoneAt)})</> : null}. Reszta to szacunki — popraw ręcznie, a Twoja wartość
              przebije wyliczoną. Myto z faktur jest lekko zawyżone, bo kilometry pochodzą z tras zleceń, bez pustych przebiegów.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
