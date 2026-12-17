// Zakładka Rentowność: Flota, Pojazd i Trendy. Wydzielone z App.jsx (XII.2026, audyt Rentowności).
// Ekran tylko CZYTA Frachty i Koszty; zapisuje wyłącznie dane operacyjne (km, dni, paliwo, spalanie).
// Liczenie: src/utils/rentownosc.js (z testami), Trendy: RentownoscTrendy.jsx.
import { useEffect, useMemo, useState } from "react";
import RentownoscTrendy from "./RentownoscTrendy";
import { cenaLitra, indeksRentownosci, lataAplikacji, miesiacKlucz, miesiaceRozliczone, rekordMiesiaca, stanMiesiaca, sumaKosztow, sumaRoku } from "../utils/rentownosc";

const RENT_COSTS = [
  { id: "paliwo",     label: "Paliwo",              icon: "⛽" },
  { id: "leasing",    label: "Leasing",              icon: "🏦" },
  { id: "wyplata",    label: "Wynagrodzenie",     icon: "👤" },
  { id: "zus",        label: "ZUS + podatki",        icon: "📋" },
  { id: "serwis",     label: "Serwis",               icon: "🔧" },
  { id: "polisa",     label: "Polisa / OC / AC",     icon: "🛡️" },
  { id: "etoll",      label: "E-toll / Autostrady",  icon: "🛣️" },
  { id: "nego",       label: "Nego",                 icon: "🤝" },
  { id: "hotele",     label: "Hotele",               icon: "🏨" },
  { id: "mandaty",    label: "Mandaty",              icon: "⚠️" },
  { id: "imi",        label: "IMI / SIPSI",          icon: "🌍" },
  { id: "telefon",    label: "Telefon",              icon: "📱" },
  { id: "slickshift", label: "SlickShift",           icon: "📡" },
  { id: "uruchomienie", label: "Koszt uruchomienia", icon: "🔑" },
  { id: "ocpd",       label: "OCPD (2x OC)",         icon: "🛡️" },
  { id: "telepass",   label: "Telepass / Myto",      icon: "🛣️" },
  { id: "inne",       label: "Inne",                 icon: "📦" },
];

const MONTHS_PL = ["Styczeń","Luty","Marzec","Kwiecień","Maj","Czerwiec","Lipiec","Sierpień","Wrzesień","Październik","Listopad","Grudzień"];

const OPIS_STANU = {
  trwa: "Miesiąc trwa — pokazana tylko suma frachtów",
  nierozliczony: "Brak paliwa albo wypłat w Kosztach — pokazana tylko suma frachtów, bez zysku",
};

const zyskColor = (z) => z > 0 ? "#15803d" : z < 0 ? "#b91c1c" : "#6b7280";
const zyskBg    = (z) => z > 0 ? "#f0fdf4" : z < 0 ? "#fef2f2" : "#f9fafb";
const fmt       = (n) => (Math.round(n || 0) || 0).toLocaleString("pl-PL") + " €";
const fmtS      = (n) => (Math.round(n) > 0 ? "+" : "") + fmt(n);
const zeZnakiem = (n) => (n >= 0 ? "+" : "") + (Math.round(n) || 0).toLocaleString("pl-PL");

// Rozbicie miesiąca, tylko do odczytu. Dawny formularz „Edytuj wpis" zapisywał kwoty do starej tabeli,
// której ekran nie czyta, więc poprawka znikała bez komunikatu (audyt 2026-12-17).
function SzczegolyMiesiaca({ plate, rok, mi, st, rec, onClose }) {
  useEffect(() => {
    const esc = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const zamkniety = st === "zamkniety";
  const pozycje = RENT_COSTS.map(c => ({ ...c, kwota: rec?.costs?.[c.id] || 0 })).filter(c => c.kwota).sort((a, b) => b.kwota - a.kwota);
  const k = sumaKosztow(rec), z = (rec?.frachty || 0) - k;
  const gr = (n) => n.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.4)" }} onClick={onClose}>
      <div role="dialog" aria-label={`${plate} — ${MONTHS_PL[mi]} ${rok}`} className="w-full max-w-md bg-white rounded-2xl shadow-2xl flex flex-col overflow-hidden" style={{ maxHeight: "90vh" }} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <div className="font-bold text-gray-900">{plate} — {MONTHS_PL[mi]} {rok}</div>
          <button onClick={onClose} aria-label="Zamknij" className="w-8 h-8 rounded-lg bg-gray-100 text-gray-600 text-sm">✕</button>
        </div>
        <div className="px-5 py-4 overflow-y-auto text-sm">
          <div className="flex justify-between py-1 font-semibold text-blue-700"><span>Frachty</span><span className="tabular-nums">{gr(rec?.frachty || 0)}</span></div>
          {pozycje.map(c => (
            <div key={c.id} className="flex justify-between py-1 text-gray-700"><span>{c.icon} {c.label}</span><span className="tabular-nums">{gr(c.kwota)}</span></div>
          ))}
          {pozycje.length > 0 && <div className="flex justify-between py-1 mt-1 border-t border-gray-100 font-semibold text-red-700"><span>Koszty razem</span><span className="tabular-nums">{gr(k)}</span></div>}
          {zamkniety
            ? <div className="flex justify-between py-2 mt-1 border-t border-gray-200 font-bold" style={{ color: zyskColor(z) }}><span>Zysk</span><span className="tabular-nums">{gr(z)}</span></div>
            : <p className="text-xs text-gray-600 mt-3">{st === "trwa" ? "Miesiąc trwa, więc zysku jeszcze nie liczymy." : "W Kosztach brakuje paliwa albo wypłat za ten miesiąc, więc zysku nie liczymy."}</p>}
          <p className="text-xs text-gray-600 mt-3">Kwoty zmienisz w zakładkach Frachty i Koszty. Kilometry, dni i paliwo: ołówek w tabeli „Szczegół miesięczny”.</p>
        </div>
      </div>
    </div>
  );
}

export default function RentownoscTab({ vehicles, records = [], frachtyList = [], costs = [], eurRate, operacyjne = [], onSaveOperacyjne }) {
  const [view, setView]           = useState("flota");
  const [selVehicle, setSelVehicle] = useState(null);
  const [selYear, setSelYear]     = useState(new Date().getFullYear());
  const [editOp, setEditOp] = useState(null);
  const [szczegoly, setSzczegoly] = useState(null);   // { vid, rok, mi } — okno z rozbiciem miesiąca

  const years = lataAplikacji();

  // Wszystkie kwoty idą z Frachtów i Kosztów (stare wpisy `records` tylko tam, gdzie Kosztów brak).
  // Zmiana w Kosztach albo Frachtach od razu zmienia Flotę, Pojazd i Trendy.
  const indeks = useMemo(() => indeksRentownosci(frachtyList, costs, eurRate), [frachtyList, costs, eurRate]);
  const rozliczone = useMemo(() => {
    const set = miesiaceRozliczone(costs);
    // Miesiące, których koszty są wyłącznie w starym modelu `records`.
    records.forEach(r => { if (r && sumaKosztow(r) > 0 && r.year < 2026) set.add(miesiacKlucz(r.year, r.month)); });
    return set;
  }, [costs, records]);
  const isSettled = (y, mi) => rozliczone.has(miesiacKlucz(y, mi));
  const stan = (y, mi) => stanMiesiaca(y, mi, isSettled(y, mi));
  const getRecord = (vid, y, mi) => rekordMiesiaca(indeks, records, vid, y, mi);

  const sumy = Object.fromEntries(vehicles.map(v => [v.id, sumaRoku(getRecord, isSettled, v.id, selYear)]));
  const flota = Object.values(sumy).reduce((a, s) => {
    Object.keys(s).forEach(k => { a[k] = (a[k] || 0) + s[k]; });
    return a;
  }, { frachty: 0, frachtyZamkniete: 0, koszty: 0, zysk: 0 });
  // Frachty z miesięcy bez kosztów nie wchodzą do zysku — mówimy to wprost, bo inaczej kafelki się „nie zgadzają".
  const dopisekZysku = (s) => Math.round(s.frachty - s.frachtyZamkniete) > 0
    ? `bez ${fmt(s.frachty - s.frachtyZamkniete)} frachtów z miesięcy, które nie mają jeszcze kosztów` : "";

  return (
    <div>
      {/* HEADER */}
      <div className="flex items-center justify-between mb-5 flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-900">📊 Rentowność floty</h2>
          <p className="text-sm text-gray-500 mt-0.5">Przychody · Koszty · Zysk per pojazd</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Year selector */}
          <div className="flex rounded-xl overflow-hidden border border-gray-200">
            {years.map(y => (
              <button key={y} onClick={() => setSelYear(y)}
                className="px-3 py-1.5 text-xs font-semibold transition-all"
                style={{ background: selYear===y ? "#111827" : "#fff", color: selYear===y ? "#fff" : "#6b7280" }}>
                {y}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* SUB-NAV */}
      <div className="flex gap-1 mb-5 p-1 rounded-xl" style={{ background:"#f3f4f6" }}>
        {[["flota","Flota — przegląd"],["pojazd","Pojazd — dane operacyjne"],["trendy","Trendy"]].map(([id,label]) => (
          <button key={id} onClick={() => setView(id)}
            className="flex-1 py-2 rounded-lg text-xs font-semibold transition-all"
            style={{ background: view===id ? "#fff" : "transparent", color: view===id ? "#111827" : "#4b5563",
                     boxShadow: view===id ? "0 1px 3px rgba(0,0,0,0.08)" : "none" }}>
            {label}
          </button>
        ))}
      </div>

      {/* ── VIEW 1: FLOTA ── */}
      {view === "flota" && (
        <div className="space-y-3">
          {/* Fleet summary row */}
          <div className="grid grid-cols-3 gap-3 mb-4">
            {[["Przychody floty", flota.frachty, "#1d4ed8", ""],
              ["Koszty floty",   flota.koszty,  "#b91c1c", ""],
              ["Zysk floty",     flota.zysk,    zyskColor(flota.zysk), dopisekZysku(flota)]
            ].map(([lbl, val, color, opis]) => (
              <div key={lbl} className="bg-white rounded-2xl px-4 py-3 border border-gray-100">
                <div className="text-xs text-gray-500 mb-1">{lbl} {selYear}</div>
                <div className="text-lg font-bold" style={{ color }}>{fmt(val)}</div>
                {opis && <div className="text-[11px] text-gray-500 mt-0.5">{opis}</div>}
              </div>
            ))}
          </div>

          {/* Month grid for current year */}
          <div className="mt-6">
            <div className="text-sm font-semibold text-gray-700 mb-3">Zysk miesięczny per pojazd — {selYear}</div>
            <p className="text-xs text-gray-500 -mt-2 mb-3">Kliknij miesiąc, żeby zobaczyć rozbicie. Niebieska kwota z gwiazdką to same frachty: miesiąc trwa albo nie ma jeszcze kosztów (paliwa i wypłat).</p>
            <div className="bg-white rounded-2xl border border-gray-100 overflow-x-auto">
              <table className="w-full text-xs" style={{ minWidth: 700 }}>
                <thead>
                  <tr className="border-b border-gray-50">
                    <th className="text-left px-4 py-2.5 font-semibold text-gray-500 w-28">Pojazd</th>
                    {MONTHS_PL.map(m => <th key={m} className="text-center py-2.5 font-semibold text-gray-500 px-1" style={{ minWidth:60 }}>{m.slice(0,3)}</th>)}
                    <th className="text-right px-4 py-2.5 font-semibold text-gray-500">Rok</th>
                  </tr>
                </thead>
                <tbody>
                  {vehicles.map(v => (
                    <tr key={v.id} className="border-b border-gray-50 hover:bg-gray-50">
                      <td className="px-4 py-2 font-semibold text-gray-800" style={{ fontFamily:"'DM Mono',monospace", fontSize:11 }}>{v.plate}</td>
                      {MONTHS_PL.map((_,mi) => {
                        const st = stan(selYear, mi);
                        const r = st === "przyszly" ? null : getRecord(v.id, selYear, mi);
                        const samFracht = st !== "zamkniety";
                        if (!r || (samFracht && !r.frachty)) return <td key={mi} className="text-center py-2 px-1"><span className="text-gray-200 text-xs">—</span></td>;
                        const z = samFracht ? r.frachty : r.frachty - sumaKosztow(r);
                        return (
                          <td key={mi} className="text-center py-2 px-1">
                            <button onClick={() => setSzczegoly({ vid: v.id, rok: selYear, mi })}
                              className="w-full h-7 rounded-lg text-xs font-bold transition-all hover:opacity-80"
                              style={samFracht ? { background: "#eff6ff", color: "#1d4ed8" } : { background: zyskBg(z), color: zyskColor(z) }}
                              title={samFracht ? OPIS_STANU[st] : undefined}>
                              {zeZnakiem(z)}{samFracht && "*"}
                            </button>
                          </td>
                        );
                      })}
                      <td className="text-right px-4 py-2 font-bold text-sm" style={{ color: zyskColor(sumy[v.id].zysk) }}>
                        {sumy[v.id].zamkniete ? fmtS(sumy[v.id].zysk) : <span className="text-gray-300">—</span>}
                      </td>
                    </tr>
                  ))}
                  {/* Total row */}
                  <tr style={{ background:"#f9fafb" }}>
                    <td className="px-4 py-2.5 font-bold text-gray-700 text-xs">SUMA</td>
                    {MONTHS_PL.map((_,mi) => {
                      const st = stan(selYear, mi);
                      const rek = st === "przyszly" ? [] : vehicles.map(v => getRecord(v.id, selYear, mi)).filter(Boolean);
                      const samFracht = st !== "zamkniety";
                      const z = rek.reduce((s, r) => s + r.frachty - (samFracht ? 0 : sumaKosztow(r)), 0);
                      if (!rek.length || (samFracht && !z)) return <td key={mi} className="text-center py-2.5 px-1 font-bold text-xs text-gray-200">—</td>;
                      return <td key={mi} className="text-center py-2.5 px-1 font-bold text-xs" style={{ color: samFracht ? "#1d4ed8" : zyskColor(z) }} title={samFracht ? OPIS_STANU[st] : undefined}>{zeZnakiem(z)}{samFracht && "*"}</td>;
                    })}
                    <td className="text-right px-4 py-2.5 font-bold text-sm" style={{ color: zyskColor(flota.zysk) }}>{fmtS(flota.zysk)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Per-vehicle table */}
          <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
            <div className="grid grid-cols-12 px-5 py-3 border-b border-gray-50 text-xs font-semibold text-gray-500 uppercase tracking-wider">
              <span className="col-span-3">Pojazd</span>
              <span className="col-span-2 text-right">Frachty</span>
              <span className="col-span-2 text-right">Koszty</span>
              <span className="col-span-2 text-right">Zysk</span>
              <span className="col-span-2 text-right">Marża</span>
              <span className="col-span-1"></span>
            </div>
            {vehicles.map(v => {
              const { frachty: f, frachtyZamkniete, koszty: k, zysk: z, zamkniete } = sumy[v.id];
              const hasData = zamkniete > 0;
              // Marża z tych samych miesięcy co zysk — bez frachtów, do których nie ma jeszcze kosztów.
              const marza = frachtyZamkniete > 0 ? (z / frachtyZamkniete * 100) : null;
              return (
                <div key={v.id} className="grid grid-cols-12 px-5 py-3.5 border-b border-gray-50 items-center hover:bg-gray-50 transition-colors">
                  <div className="col-span-3">
                    <div className="font-semibold text-sm text-gray-900" style={{ fontFamily:"'DM Mono',monospace" }}>{v.plate}</div>
                    <div className="text-xs text-gray-500">{v.brand}</div>
                  </div>
                  <div className="col-span-2 text-right text-sm font-medium text-gray-700">{f > 0 ? fmt(f) : <span className="text-gray-300">—</span>}</div>
                  <div className="col-span-2 text-right text-sm font-medium text-gray-700">{k > 0 ? fmt(k) : <span className="text-gray-300">—</span>}</div>
                  <div className="col-span-2 text-right text-sm font-bold" style={{ color: zyskColor(z) }}>{hasData ? fmtS(z) : <span className="text-gray-300">—</span>}</div>
                  <div className="col-span-2 text-right">
                    {marza !== null ? (
                      <span className="px-2 py-0.5 rounded-full text-xs font-bold"
                        style={{ background: zyskBg(z), color: zyskColor(z) }}>
                        {marza.toFixed(1)}%
                      </span>
                    ) : <span className="text-gray-300 text-xs">—</span>}
                  </div>
                  <div className="col-span-1 flex justify-end gap-1">
                    <button onClick={() => { setSelVehicle(v.id); setView("pojazd"); }}
                      className="w-6 h-6 rounded flex items-center justify-center text-gray-300 hover:text-blue-500 hover:bg-blue-50 transition-all text-xs" title="Szczegół">▶</button>
                  </div>
                </div>
              );
            })}
          </div>

        </div>
      )}

      {/* ── VIEW 2: POJAZD SZCZEGÓŁ ── */}
      {view === "pojazd" && (
        <div>
          {/* Vehicle selector */}
          <div className="flex gap-2 mb-5 flex-wrap">
            {vehicles.map(v => (
              <button key={v.id} onClick={() => setSelVehicle(v.id)}
                className="px-4 py-2 rounded-xl text-sm font-semibold transition-all border"
                style={{ background: selVehicle===v.id ? "#111827" : "#fff",
                         color: selVehicle===v.id ? "#fff" : "#374151",
                         borderColor: selVehicle===v.id ? "#111827" : "#e5e7eb" }}>
                {v.plate}
              </button>
            ))}
          </div>

          {selVehicle && (() => {
            const yearData = MONTHS_PL.map((lbl, mi) => {
              const st = stan(selYear, mi);
              const r = st === "przyszly" ? null : getRecord(selVehicle, selYear, mi);
              const samFracht = st !== "zamkniety";   // trwa albo brak kosztów → tylko frachty
              const f = r?.frachty || 0, k = samFracht ? 0 : sumaKosztow(r);
              return { lbl: lbl.slice(0,3), frachty: f, koszty: k, zysk: f-k, hasData: !!r && (!samFracht || f > 0), st, samFracht };
            });
            const rok = sumy[selVehicle];
            const annualK = rok.koszty;

            // Cost breakdown summed for year (filter przyszłych miesięcy)
            const costBreakdown = RENT_COSTS.map(c => ({
              ...c,
              total: MONTHS_PL.reduce((s,_,mi) => stan(selYear,mi) === "zamkniety" ? s + (getRecord(selVehicle,selYear,mi)?.costs?.[c.id]||0) : s, 0)
            })).filter(c => c.total > 0).sort((a,b) => b.total - a.total);

            const maxBar = Math.max(...yearData.map(d => Math.max(d.frachty, d.koszty)), 1);

            return (
              <div className="space-y-4">
                {/* KPI cards */}
                <div className="grid grid-cols-3 gap-3">
                  <div className="bg-white rounded-2xl px-4 py-3 border border-gray-100">
                    <div className="text-xs text-gray-500 mb-1">Frachty {selYear}</div>
                    <div className="text-lg font-bold text-blue-600">{fmt(rok.frachty)}</div>
                  </div>
                  <div className="bg-white rounded-2xl px-4 py-3 border border-gray-100">
                    <div className="text-xs text-gray-500 mb-1">Koszty {selYear}</div>
                    <div className="text-lg font-bold text-red-700">{fmt(annualK)}</div>
                  </div>
                  <div className="bg-white rounded-2xl px-4 py-3 border border-gray-100">
                    <div className="text-xs text-gray-500 mb-1">Zysk {selYear}</div>
                    <div className="text-lg font-bold" style={{ color: zyskColor(rok.zysk) }}>{fmtS(rok.zysk)}</div>
                    {dopisekZysku(rok) && <div className="text-[11px] text-gray-500 mt-0.5">{dopisekZysku(rok)}</div>}
                  </div>
                </div>

                {/* Monthly bar chart */}
                <div className="bg-white rounded-2xl border border-gray-100 px-5 py-4">
                  <div className="text-sm font-semibold text-gray-700 mb-4">Przychód vs Koszty — miesięcznie</div>
                  <div className="flex items-end gap-1.5" style={{ height: 140 }}>
                    {yearData.map((d, i) => (
                      <div key={i} className={"flex-1 flex flex-col items-center gap-0.5 group "+(d.hasData?"cursor-pointer":"")} onClick={() => d.hasData && setSzczegoly({ vid: selVehicle, rok: selYear, mi: i })}>
                        <div className="w-full flex flex-col justify-end gap-px relative" style={{ height: 110 }}>
                          {d.hasData ? (
                            <>
                              <div className="w-full rounded-t transition-all" style={{ height: Math.max(2, d.frachty/maxBar*100)+'%', background:"#3b82f6", opacity:0.85 }} title={`Frachty: ${fmt(d.frachty)}`} />
                              {!d.samFracht && (
                                <div className="w-full rounded-t transition-all" style={{ height: Math.max(2, d.koszty/maxBar*100)+'%', background:"#ef444460" }} title={`Koszty: ${fmt(d.koszty)}`} />
                              )}
                            </>
                          ) : (
                            <div className="w-full rounded-t border-2 border-dashed border-gray-200" style={{ height:"100%" }} />
                          )}
                        </div>
                        <div className="text-xs text-gray-500" style={{ fontSize:9 }}>{d.lbl}</div>
                        {d.hasData && !d.samFracht && (
                          <div className="text-xs font-bold" style={{ color: zyskColor(d.zysk), fontSize:9 }}>
                            {d.zysk >= 0 ? "+" : ""}{Math.round(d.zysk).toLocaleString("pl-PL")}
                          </div>
                        )}
                        {d.hasData && d.samFracht && (
                          <div className="text-xs font-bold" style={{ color: "#3b82f6", fontSize:9 }}>{d.st === "trwa" ? "trwa" : "bez kosztów"}</div>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center gap-4 mt-2 text-xs text-gray-500">
                    <span><span className="inline-block w-3 h-2 rounded mr-1" style={{ background:"#3b82f6" }}></span>Frachty</span>
                    <span><span className="inline-block w-3 h-2 rounded mr-1" style={{ background:"#ef444460" }}></span>Koszty</span>
                    <span className="text-gray-500 text-xs ml-2">Kliknij miesiąc, żeby zobaczyć rozbicie</span>
                  </div>
                </div>

                {/* Cost breakdown */}
                {costBreakdown.length > 0 && (
                  <div className="bg-white rounded-2xl border border-gray-100 px-5 py-4">
                    <div className="text-sm font-semibold text-gray-700 mb-3">Struktura kosztów {selYear}</div>
                    <div className="space-y-2">
                      {costBreakdown.map(c => (
                        <div key={c.id} className="flex items-center gap-3">
                          <span className="w-5 text-base">{c.icon}</span>
                          <span className="text-xs text-gray-600 w-36 flex-shrink-0">{c.label}</span>
                          <div className="flex-1 h-2 rounded-full" style={{ background:"#f3f4f6" }}>
                            <div className="h-2 rounded-full transition-all" style={{ width: Math.max(2, c.total/annualK*100)+'%', background:"#6366f1" }} />
                          </div>
                          <span className="text-xs font-semibold text-gray-700 w-20 text-right">{fmt(c.total)}</span>
                          <span className="text-xs text-gray-500 w-10 text-right">{annualK>0?(c.total/annualK*100).toFixed(0):"0"}%</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Monthly detail table */}
                <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
                  <div className="px-5 py-3 border-b border-gray-50 text-sm font-semibold text-gray-700">Szczegół miesięczny</div>
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-gray-50">
                        <th className="text-left px-5 py-2 font-semibold text-gray-500">Miesiąc</th>
                        <th className="text-right px-3 py-2 font-semibold text-gray-500">Frachty</th>
                        <th className="text-right px-3 py-2 font-semibold text-gray-500">Koszty</th>
                        <th className="text-right px-3 py-2 font-semibold text-gray-500">Zysk</th>
                        <th className="text-right px-3 py-2 font-semibold text-gray-500">KM licznik</th>
                        <th className="text-right px-3 py-2 font-semibold text-gray-500">Dni</th>
                        <th className="text-right px-3 py-2 font-semibold text-gray-500">Paliwo L</th>
                        <th className="text-right px-3 py-2 font-semibold text-gray-500">Spalanie</th>
                        <th className="text-right px-3 py-2 font-semibold text-gray-500" title="Koszt paliwa ÷ litry (netto), chyba że cena jest wpisana ręcznie">€/L</th>
                        <th className="text-right px-3 py-2 font-semibold text-gray-500" title="Wszystkie koszty auta w miesiącu ÷ kilometry z licznika. To inny wskaźnik niż „€/km paliwo” w Trendach (tam samo paliwo).">Koszt/km</th>
                        <th className="text-right px-3 py-2 font-semibold text-gray-500">Śr. waga</th>
                        <th className="px-3 py-2 w-8"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {MONTHS_PL.map((lbl, mi) => {
                        const st = stan(selYear, mi);
                        const isFuture = st === "przyszly", showKoszty = st === "zamkniety";
                        const r = isFuture ? null : getRecord(selVehicle, selYear, mi);
                        const f = r?.frachty || 0;
                        const k = showKoszty ? sumaKosztow(r) : 0;   // trwający i nierozliczony: bez kosztów i zysku
                        const z = f - k;
                        return (
                          <tr key={mi} className={`border-b border-gray-50 hover:bg-gray-50 ${isFuture ? "opacity-50" : r ? "cursor-pointer" : ""}`} onClick={() => r && setSzczegoly({ vid: selVehicle, rok: selYear, mi })}>
                            <td className="px-5 py-2.5 font-medium text-gray-700">{lbl}{st === "trwa" && <span className="ml-1 text-xs text-blue-600 font-normal">(trwa)</span>}{st === "nierozliczony" && f > 0 && <span className="ml-1 text-xs text-blue-600 font-normal" title={OPIS_STANU.nierozliczony}>(bez kosztów)</span>}</td>
                            <td className="text-right px-3 py-2.5 text-blue-600 font-medium">{f > 0 ? fmt(f) : <span className="text-gray-200">—</span>}</td>
                            <td className="text-right px-3 py-2.5 text-gray-600">{showKoszty ? (k > 0 ? fmt(k) : <span className="text-gray-200">—</span>) : <span className="text-gray-200">—</span>}</td>
                            <td className="text-right px-3 py-2.5 font-bold" style={{ color: showKoszty && r ? zyskColor(z) : "#d1d5db" }}>{showKoszty && r ? fmtS(z) : "—"}</td>
                            {(() => {
                              const op = operacyjne.find(o => o.vehicleId === selVehicle && o.year === selYear && o.month === mi+1);
                              const koszt_km = op?.kmLicznik && k > 0 ? (k / op.kmLicznik).toFixed(2) : null;
                              const cenaL = cenaLitra(op, showKoszty ? r?.costs?.paliwo : 0);                              const _wagi = frachtyList.filter(f => f.vehicleId === selVehicle && (f.dataZaladunku||f.dataZlecenia||'').startsWith(`${selYear}-${String(mi+1).padStart(2,'0')}`) && parseFloat(f.wagaLadunku) > 0); const sr_waga = (_wagi.length > 0 && f > 0) ? _wagi.reduce((s,f,_,arr) => s + (parseFloat(f.wagaLadunku)||0)/arr.length, 0) : (op?.srWaga || 0);
                              return (<>
                                <td className="text-right px-3 py-2.5 text-gray-500">{op?.kmLicznik ? op.kmLicznik.toLocaleString("pl-PL") : <span className="text-gray-200">—</span>}</td>
                                <td className="text-right px-3 py-2.5 text-gray-500">{op?.dni ? op.dni : <span className="text-gray-200">—</span>}</td>
                                <td className="text-right px-3 py-2.5 text-gray-500">{op?.paliwoL ? op.paliwoL.toLocaleString("pl-PL",{maximumFractionDigits:0})+" L" : <span className="text-gray-200">—</span>}</td>
                                <td className="text-right px-3 py-2.5 text-gray-500">{op?.spalanie ? op.spalanie.toFixed(1)+" L/100" : <span className="text-gray-200">—</span>}</td>
                                <td className="text-right px-3 py-2.5 text-gray-500">{cenaL ? cenaL.toFixed(2)+" €/L" : <span className="text-gray-200">—</span>}</td>
                                <td className="text-right px-3 py-2.5 text-gray-500">{koszt_km ? koszt_km+" €/km" : <span className="text-gray-200">—</span>}</td>
                                <td className="text-right px-3 py-2.5 text-gray-500">{sr_waga > 0 ? Math.round(sr_waga)+" kg" : <span className="text-gray-200">—</span>}</td>
                              </>);
                            })()}
                            <td className="px-3 py-2.5 flex gap-1 items-center justify-end">
                              <button onClick={e=>{e.stopPropagation();const _op=operacyjne.find(o=>o.vehicleId===selVehicle&&o.year===selYear&&o.month===mi+1);setEditOp({id:_op?.id,vehicleId:selVehicle,year:selYear,month:mi+1,kmLicznik:_op?.kmLicznik||"",dni:_op?.dni||"",paliwoL:_op?.paliwoL||"",spalanie:_op?.spalanie||"",cenaPaliwa:_op?.cenaPaliwa||"",srWaga:_op?.srWaga||""});}} title="Edytuj kilometry, dni i paliwo" aria-label="Edytuj kilometry, dni i paliwo" className="w-6 h-6 flex items-center justify-center text-gray-400 hover:text-blue-600 rounded transition-all">✏</button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
          {editOp && (
            <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center" onClick={()=>setEditOp(null)}>
              <div className="bg-white rounded-2xl shadow-2xl p-6 w-80" onClick={e=>e.stopPropagation()}>
                <div className="text-sm font-semibold text-gray-700 mb-4">Dane operacyjne — {MONTHS_PL[editOp.month-1]} {editOp.year}</div>
                {[["kmLicznik","KM licznik"],["dni","Dni w trasie"],["paliwoL","Paliwo L"],["spalanie","Spalanie L/100"],["cenaPaliwa","Cena paliwa €/L"],["srWaga","Śr. waga kg"]].map(([field,label])=>(
                  <div key={field} className="mb-3">
                    <label className="text-xs text-gray-500 mb-1 block">{label}</label>
                    <input type="number" value={editOp[field]} onChange={e=>setEditOp(p=>({...p,[field]:e.target.value}))}
                      className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-400" />
                  </div>
                ))}
                <div className="flex gap-2 mt-4">
                  <button onClick={()=>setEditOp(null)} className="flex-1 px-4 py-2 text-sm border border-gray-200 rounded-lg text-gray-500 hover:bg-gray-50">Anuluj</button>
                  <button onClick={async()=>{
                    // Zapis do ISTNIEJĄCEGO dokumentu, gdy jest (starszy potrafi mieć losowe ID) — inaczej powstałby
                    // duplikat, a ekran dalej pokazywałby stary. Puste pole = skasowanie wartości.
                    const id=editOp.id||`${editOp.vehicleId}_${editOp.year}_${editOp.month}`;
                    const d={vehicleId:editOp.vehicleId,year:editOp.year,month:editOp.month};
                    ["kmLicznik","dni","paliwoL","spalanie","cenaPaliwa","srWaga"].forEach(p=>{
                      if(editOp[p]!=="") d[p]=parseFloat(editOp[p]);
                      else if(editOp.id) d[p]=null;
                    });
                    await onSaveOperacyjne(id,d);
                    setEditOp(null);
                  }} className="flex-1 px-4 py-2 text-sm bg-blue-500 text-white rounded-lg hover:bg-blue-600">Zapisz</button>
                </div>
              </div>
            </div>
          )}
          {!selVehicle && (
            <div className="bg-white rounded-2xl border border-gray-100 p-10 text-center text-gray-500 text-sm">
              Wybierz pojazd powyżej
            </div>
          )}
        </div>
      )}

      {/* ── VIEW 3: TRENDY ── */}
      {view === "trendy" && (
        <RentownoscTrendy
          vehicles={vehicles}
          operacyjne={operacyjne}
          selYear={selYear}
          getRecord={getRecord}
          isSettled={isSettled}
        />
      )}

      {szczegoly && (
        <SzczegolyMiesiaca
          plate={vehicles.find(v => v.id === szczegoly.vid)?.plate || szczegoly.vid}
          rok={szczegoly.rok} mi={szczegoly.mi} st={stan(szczegoly.rok, szczegoly.mi)}
          rec={getRecord(szczegoly.vid, szczegoly.rok, szczegoly.mi)}
          onClose={() => setSzczegoly(null)}
        />
      )}
    </div>
  );
}
