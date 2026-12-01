// Granice i delegowanie — godziny pracy kierowców w podziale na kraje i rodzaj przewozu (XII.2026). TYLKO ADMIN.
//
// Osobny moduł (user, 1.12.2026): dane z kart kierowców (DDD) + raport przekroczeń granic z widziszwszystko;
// frachty czytane wyłącznie do rozpoznania rodzaju przewozu. Raporty granic są zapisywane w kolekcji
// `przekroczeniaGranic` (dokument per miesiąc, tylko admin — zgoda usera 1.12.2026); bez `onZapisz` (atrapa)
// raport żyje w pamięci przeglądarki.
// Wynik to SZACUNEK do rozmowy, nie rozliczenie płacowe — patrz `utils/delegowanie.js` i WIEDZA-DELEGOWANIE-KIEROWCOW.md.
import { useEffect, useMemo, useState } from "react";
import { KOLOR } from "./czesciKarty";
import { nazwaKierowcy } from "../utils/kierowcy";
import { normalizeSegment, preferDddSegments } from "../utils/czasPracy";
import { nazwaMiesiaca, umowyWMiesiacu, fmtKwota } from "../utils/wyplatyKierowcow";
import {
  STAWKI_KRAJOW, stawkaKraju, STAWKA_MINIMALNA_PL, ZWOLNIENIE_PIT_EUR, RODZAJE_PRZEWOZU, bezOdstepow, fmtHM,
  parsujRaportGranic, scalRaport, okresyWKrajach, kursyZFrachtow, rozliczGodziny, dniZaGranica, wierszeKrajow, kierowcyAuta,
} from "../utils/delegowanie";

const NAGLOWEK = { background: KOLOR.granat, borderBottom: `4px solid ${KOLOR.zolty}` };
const KARTA = "bg-white rounded-2xl border border-gray-100 overflow-hidden";
const TH = "py-2 pr-3 text-xs font-semibold text-[#2e3192] uppercase tracking-wider whitespace-nowrap text-left";
const THN = "py-2 pr-3 text-xs font-semibold text-[#2e3192] uppercase tracking-wider whitespace-nowrap text-right";
const TD = "py-1.5 pr-3 whitespace-nowrap";
const NUM = `${TD} text-right tabular-nums`;
const hm = (min) => (min >= 0.5 ? fmtHM(min) : "—");
const eur = (n) => (n == null ? "—" : `${fmtKwota(n)} €`);
const dataGodz = (ms) => new Date(ms).toLocaleString("pl-PL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const KOLOR_RODZAJU = { dwustronny: "#166534", kabotaz: "#991b1b", cross: "#991b1b", nieznany: "#78350f" };

export default function DelegowanieKierowcow({ kierowcy = [], docs = [], vehicles = [], frachty = [], zapisane = [], onZapisz, pobierz, kursEur, kursData }) {
  const [lokalne, setLokalne] = useState({});   // { "RRRR-MM": przekroczenia } — tylko gdy nie ma zapisu w bazie (atrapa)
  const [stan, setStan] = useState({ wgrywam: false, bledy: [], info: "" });
  const [wybrany, setWybrany] = useState("");
  const [wyniki, setWyniki] = useState({});     // { klucz danych: [...] }
  const [kursyOtwarte, setKursyOtwarte] = useState(null);

  // Dane modułu: miesiąc → przekroczenia (z bazy, a w atrapie z pamięci).
  const dane = useMemo(() => ({ ...Object.fromEntries(zapisane.map(d => [d.id, d.przekroczenia || []])), ...lokalne }), [zapisane, lokalne]);
  const miesiace = useMemo(() => Object.keys(dane).filter(m => dane[m].length).sort().reverse(), [dane]);
  const miesiac = miesiace.includes(wybrany) ? wybrany : miesiace[0] || "";
  const raport = useMemo(() => (miesiac ? { przekroczenia: dane[miesiac], nazwa: zapisane.find(d => d.id === miesiac)?.nazwaPliku || "" } : null), [miesiac, dane, zapisane]);
  // Klucz wyniku zmienia się, gdy zmienią się dane miesiąca — stary wynik nie zostaje na ekranie.
  const klucz = miesiac ? `${miesiac}|${dane[miesiac].length}|${zapisane.find(d => d.id === miesiac)?.updatedAt || ""}` : "";

  const wgraj = async (e) => {
    const plik = e.target.files?.[0]; e.target.value = "";
    if (!plik) return;
    const r = parsujRaportGranic(await plik.text());
    if (!r.przekroczenia.length) { setStan({ wgrywam: false, bledy: r.bledy.length ? r.bledy : ["W pliku nie ma żadnego przekroczenia granicy."], info: "" }); return; }
    const scalone = scalRaport(dane, r.przekroczenia);
    const mies = Object.keys(scalone).sort();
    setStan({ wgrywam: true, bledy: r.bledy, info: "" });
    if (onZapisz) {
      for (const m of mies) { const ok = await onZapisz(m, scalone[m], plik.name); if (ok === false) { setStan({ wgrywam: false, bledy: [...r.bledy, `Nie zapisano miesiąca ${m}.`], info: "" }); return; } }
    } else setLokalne(l => ({ ...l, ...scalone }));
    setWybrany(mies[mies.length - 1]);
    setStan({ wgrywam: false, bledy: r.bledy, info: `Wgrano „${plik.name}”: ${r.przekroczenia.length} przekroczeń, ${mies.map(nazwaMiesiaca).join(", ")}.` });
  };

  const [rok, mies] = miesiac ? miesiac.split("-").map(Number) : [0, 0];
  const granice = useMemo(() => (miesiac ? { odMs: new Date(rok, mies - 1, 1).getTime(), doMs: new Date(rok, mies, 1).getTime() } : null), [miesiac, rok, mies]);

  useEffect(() => {
    if (!raport || !miesiac || !granice || wyniki[klucz] || !pobierz) return undefined;
    let aktualny = true;
    const { odMs, doMs } = granice;
    const teraz = new Date();
    (async () => {
      const lista = [];
      for (const plate of [...new Set(raport.przekroczenia.map(x => x.pojazd))]) {
        const v = vehicles.find(x => bezOdstepow(x.plate) === plate);
        const okresy = okresyWKrajach(raport.przekroczenia.filter(x => x.pojazd === plate), odMs, doMs);
        if (!okresy.length) continue;
        if (!v) { lista.push({ plate, blad: "tego auta nie ma we flocie FleetStat" }); continue; }
        const kursy = kursyZFrachtow(frachty, v.id, okresy);
        const kursyMies = kursy.filter(k => k.doMs > odMs && k.odMs < doMs);
        const obsada = kierowcyAuta(v, odMs, doMs);
        if (!obsada.length) { lista.push({ plate: v.plate, blad: "w historii auta nie ma kierowcy w tym miesiącu" }); continue; }
        for (const h of obsada) {
          const k = kierowcy.find(x => (x.email || "").toLowerCase() === h.email) || null;
          const umowa = k ? umowyWMiesiacu(docs, k.id, miesiac).find(u => typeof u.stawka === "number" && u.stawka > 0) : null;
          const wiersz = { plate: v.plate, kierowca: k ? nazwaKierowcy(k) : h.name || h.email || "?", stawkaPln: umowa?.stawka || STAWKA_MINIMALNA_PL, stawkaZUmowy: !!umowa, kursy: kursyMies, dni: dniZaGranica(okresy.map(o => ({ ...o, a: Math.max(o.a, h.odMs), b: Math.min(o.b, h.doMs) })).filter(o => o.b > o.a)) };
          if (!h.email) { lista.push({ ...wiersz, blad: "kierowca nie ma e-maila konta — nie da się dopasować karty" }); continue; }
          try {
            const surowe = await pobierz(h.email, new Date(odMs - 3 * 86400000).toISOString(), new Date(doMs).toISOString());
            const segmenty = preferDddSegments(surowe.map(s => normalizeSegment(s, teraz))).filter(s => (s.source === "ddd" || s.source === "correction") && s.endMs > s.startMs);
            const kraje = rozliczGodziny({ segmenty, okresy, kursy, odMs: h.odMs, doMs: h.doMs });
            lista.push({ ...wiersz, kraje, segmentow: segmenty.length });
          } catch (err) { console.error("delegowanie: godziny z karty", h.email, err); lista.push({ ...wiersz, blad: `nie udało się pobrać godzin z karty (${err?.message || err})` }); }
        }
      }
      if (aktualny) setWyniki(w => ({ ...w, [klucz]: lista }));
    })();
    return () => { aktualny = false; };
  }, [raport, miesiac, klucz, granice, wyniki, pobierz, vehicles, frachty, kierowcy, docs]);

  const lista = wyniki[klucz];
  const policzone = (lista || []).filter(w => w.kraje).map(w => {
    const wiersze = wierszeKrajow(w.kraje, { stawkaPln: w.stawkaPln, kursEur, miesiac });
    const suma = (pole) => wiersze.reduce((s, x) => s + (x[pole] || 0), 0);
    return { ...w, wiersze, wyrownanieEur: suma("wyrownanieEur"), wyrownanieMaxEur: suma("wyrownanieMaxEur"), pracaMin: suma("razemMin"), delegMin: suma("delegMin"), nieprzypisaneMin: wiersze.filter(x => x.kraj !== "PL").reduce((s, x) => s + x.nieprzypisaneMin, 0) };
  });
  const flota = policzone.reduce((s, w) => ({ e: s.e + w.wyrownanieEur, mx: s.mx + w.wyrownanieMaxEur, deleg: s.deleg + w.delegMin }), { e: 0, mx: 0, deleg: 0 });
  const naZl = (e) => (kursEur > 0 ? `${fmtKwota(e * kursEur)} zł` : "—");

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <h1 className="text-xl font-bold flex-1" style={{ color: KOLOR.granat }}>Granice i delegowanie</h1>
        {miesiace.length > 0 && (
          <label className="text-xs text-gray-600">Miesiąc
            <select value={miesiac} onChange={e => setWybrany(e.target.value)} className="block mt-1 px-3 py-2 rounded-lg text-sm bg-white border border-gray-200">
              {miesiace.map(m => <option key={m} value={m}>{nazwaMiesiaca(m)}</option>)}
            </select>
          </label>
        )}
        <label className="self-end px-4 py-2 rounded-lg text-sm font-semibold text-white" style={{ background: KOLOR.granat, cursor: stan.wgrywam ? "wait" : "pointer", opacity: stan.wgrywam ? 0.7 : 1 }}>
          {stan.wgrywam ? "Zapisuję…" : miesiace.length ? "Wgraj kolejny raport (CSV)" : "Wgraj raport przekroczeń granic (CSV)"}
          <input type="file" accept=".csv,text/csv" className="hidden" disabled={stan.wgrywam} onChange={wgraj} />
        </label>
      </div>

      <div className="text-xs rounded-xl px-4 py-3 mb-4" style={{ background: KOLOR.tlo, border: `1px solid ${KOLOR.ramka}`, color: "#1f2156" }}>
        <b>To szacunek do rozmowy, nie rozliczenie płacowe.</b> Kraj = pobyt auta z raportu granic. Godziny = jazda i inna praca z karty kierowcy.
        Rodzaj przewozu = z załadunków i rozładunków we frachtach (godziny planowane). Delegowanie to kabotaż i przewóz między krajami innymi niż Polska;
        kurs z Polski, do Polski i tranzyt są wyłączone. Stawki krajów pochodzą z opracowań branżowych i wymagają potwierdzenia.
        {onZapisz ? "Wgrany raport zostaje w bazie; kolejny plik zastępuje w danym miesiącu tylko auta, które zawiera." : "Raport nie jest zapisywany — po zamknięciu karty trzeba go wgrać ponownie."}
      </div>

      {stan.info && <p className="mb-4 text-sm rounded-lg px-3 py-2 border" style={{ background: "#eff6ff", borderColor: "#bfdbfe", color: "#1e3a8a" }}>{stan.info}</p>}
      {!raport && <div className={`${KARTA} p-8 text-sm text-gray-600`}>Wgraj raport „przekroczenia granic” z widziszwszystko (plik CSV z kolumnami: Pojazd, Data, Wyjazd z, Przyjazd do).</div>}
      {stan.bledy.length > 0 && <div role="alert" className="mb-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{stan.bledy.slice(0, 5).map((b, i) => <div key={i}>{b}</div>)}{stan.bledy.length > 5 && <div>…i jeszcze {stan.bledy.length - 5}.</div>}</div>}
      {raport && miesiac && !lista && <div className={`${KARTA} p-8 text-sm text-gray-600`} role="status">Liczę godziny z kart kierowców za {nazwaMiesiaca(miesiac)}…</div>}

      {lista && (
        <>
          <div className={`${KARTA} mb-4`}>
            <header className="px-5 py-3" style={NAGLOWEK}>
              <h2 className="text-sm font-bold text-white">Flota — {nazwaMiesiaca(miesiac)}</h2>
              <p className="text-xs mt-0.5" style={{ color: "#dfe1f7" }}>{raport.nazwa ? `Plik: ${raport.nazwa} · ` : ""}przekroczeń granic: {raport.przekroczenia.length} · kurs: {kursEur > 0 ? `${String(kursEur).replace(".", ",")} zł za 1 €${kursData ? ` (NBP ${kursData})` : ""}` : "brak kursu"}</p>
            </header>
            <div className="p-5 grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
              <div><div className="text-xs text-gray-500">Godziny delegowania</div><div className="text-lg font-bold" style={{ color: KOLOR.granat }}>{hm(flota.deleg)}</div></div>
              <div><div className="text-xs text-gray-500">Szacowane wyrównanie</div><div className="text-lg font-bold" style={{ color: KOLOR.granat }}>{eur(flota.e)}</div><div className="text-xs text-gray-500">{naZl(flota.e)}</div></div>
              <div><div className="text-xs text-gray-500">Najwyżej (z godzinami nieprzypisanymi)</div><div className="text-lg font-bold text-gray-900">{eur(flota.mx)}</div><div className="text-xs text-gray-500">{naZl(flota.mx)}</div></div>
              <div><div className="text-xs text-gray-500">Aut w raporcie</div><div className="text-lg font-bold text-gray-900">{new Set(lista.map(w => w.plate)).size}</div></div>
            </div>
          </div>

          {lista.filter(w => w.blad).map((w, i) => (
            <p key={`b${i}`} className="mb-3 text-sm rounded-lg px-3 py-2 border" style={{ background: "#fffbeb", borderColor: "#fde68a", color: "#78350f" }}><b>{w.plate}{w.kierowca ? ` · ${w.kierowca}` : ""}:</b> {w.blad}.</p>
          ))}

          {policzone.map(w => {
            const klucz = `${w.plate}|${w.kierowca}`;
            const pitEur = w.dni.przeliczone * ZWOLNIENIE_PIT_EUR;
            return (
              <div key={klucz} className={`${KARTA} mb-4`}>
                <header className="px-5 py-3 flex flex-wrap items-baseline gap-x-6 gap-y-1" style={NAGLOWEK}>
                  <h2 className="text-sm font-bold text-white">{w.kierowca} · {w.plate}</h2>
                  <span className="text-xs" style={{ color: "#dfe1f7" }}>praca z karty {hm(w.pracaMin)} · w delegowaniu {hm(w.delegMin)} · stawka {fmtKwota(w.stawkaPln)} zł/h{w.stawkaZUmowy ? " (z umowy)" : " (minimalna — brak stawki w umowie)"}</span>
                </header>
                <div className="p-5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm mb-4">
                    <div><div className="text-xs text-gray-500">Szacowane wyrównanie</div><div className="font-bold" style={{ color: KOLOR.granat }}>{eur(w.wyrownanieEur)} <span className="font-normal text-gray-500">· {naZl(w.wyrownanieEur)}</span></div></div>
                    <div><div className="text-xs text-gray-500">Najwyżej</div><div className="font-bold text-gray-900">{eur(w.wyrownanieMaxEur)}</div></div>
                    <div><div className="text-xs text-gray-500">Dni za granicą (pobyt auta)</div><div className="font-bold text-gray-900">{w.dni.dni} <span className="font-normal text-gray-500">· po ułamkach {String(w.dni.przeliczone).replace(".", ",")}</span></div></div>
                    <div><div className="text-xs text-gray-500">Przychód wolny od PIT (20 € za dzień)</div><div className="font-bold text-gray-900">{eur(pitEur)} <span className="font-normal text-gray-500">· {naZl(pitEur)}</span></div></div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead><tr>
                        <th className={TH}>Kraj</th><th className={THN}>Delegowanie</th><th className={THN}>w tym dyspoz.</th><th className={THN}>Wyłączone</th><th className={THN}>Nieprzypisane</th>
                        <th className={THN}>Stawka kraju</th><th className={THN}>Różnica</th><th className={THN}>Wyrównanie</th><th className={TH}>Źródło stawki</th>
                      </tr></thead>
                      <tbody>
                        {w.wiersze.map(x => (
                          <tr key={x.kraj} className="border-t border-gray-100">
                            <td className={`${TD} font-semibold text-gray-900`}>{x.kraj}</td>
                            <td className={`${NUM} font-semibold`} style={x.delegMin >= 0.5 ? { color: "#991b1b" } : undefined}>{hm(x.delegMin)}</td>
                            <td className={NUM}>{hm(x.delegDysp)}</td>
                            <td className={NUM}>{hm(x.wylaczoneMin)}</td>
                            <td className={NUM} style={x.nieprzypisaneMin >= 0.5 && x.kraj !== "PL" ? { color: "#78350f", fontWeight: 600 } : undefined}>{hm(x.nieprzypisaneMin)}</td>
                            <td className={NUM}>{x.stawka ? `${fmtKwota(x.stawka.eur)} €` : "—"}</td>
                            <td className={NUM}>{x.roznicaEur != null ? `${fmtKwota(x.roznicaEur)} €` : "—"}</td>
                            <td className={`${NUM} font-semibold`}>{x.wyrownanieEur ? eur(x.wyrownanieEur) : "—"}</td>
                            <td className="py-1.5 pr-3 text-xs text-gray-600">{x.kraj === "PL" ? "" : x.stawka ? <>{x.stawka.opis}{!x.stawka.pewne && <b style={{ color: "#78350f" }}> · niepewna</b>}</> : "brak stawki w tabeli — przyjęto, że nie przekracza naszej"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {w.nieprzypisaneMin >= 30 && <p className="mt-3 text-xs rounded-md px-2 py-1 border" style={{ background: "#fffbeb", borderColor: "#fde68a", color: "#78350f" }}>{hm(w.nieprzypisaneMin)} pracy za granicą nie udało się przypisać do kursu (brak frachtu albo kraju przy punkcie). Uzupełnij kody pocztowe z krajem we frachtach, żeby je rozpoznać.</p>}
                  <button type="button" onClick={() => setKursyOtwarte(k => (k === klucz ? null : klucz))} aria-expanded={kursyOtwarte === klucz} className="mt-3 text-xs font-semibold underline underline-offset-2" style={{ color: KOLOR.granat }}>
                    {kursyOtwarte === klucz ? "Ukryj kursy" : `Pokaż kursy auta w tym miesiącu (${w.kursy.length})`}
                  </button>
                  {kursyOtwarte === klucz && (
                    <ul className="mt-2 divide-y divide-gray-100 rounded-xl border border-gray-100 text-sm">
                      {w.kursy.length === 0 && <li className="px-3 py-2 text-gray-600">Brak frachtów tego auta w tym miesiącu.</li>}
                      {w.kursy.map(k => (
                        <li key={k.id} className="px-3 py-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                          <span className="tabular-nums text-gray-700">{dataGodz(k.odMs)} → {dataGodz(k.doMs)}</span>
                          <span className="font-semibold text-gray-900">{k.zal.map(x => x || "?").join(" + ")} → {k.roz.map(x => x || "?").join(" + ")}</span>
                          <span className="text-xs font-semibold" style={{ color: KOLOR_RODZAJU[k.rodzaj] }}>{RODZAJE_PRZEWOZU[k.rodzaj].label}{RODZAJE_PRZEWOZU[k.rodzaj].delegowanie ? " — delegowanie" : ""}</span>
                          {k.zPozycji > 0 && <span className="text-xs text-gray-600">kraj {k.zPozycji === 1 ? "1 punktu" : `${k.zPozycji} punktów`} ustalony z pozycji auta</span>}
                          {k.uwaga && <span className="text-xs" style={{ color: "#78350f" }}>{k.uwaga}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            );
          })}
          <p className="text-xs text-gray-500">Stawki krajów w tym miesiącu: {Object.keys(STAWKI_KRAJOW).map(k => `${k} ${fmtKwota(stawkaKraju(k, miesiac).eur)} €`).join(" · ")}. Kraje bez stawki (np. CZ, HU, RO, BG) mają minimum niższe od naszej stawki — wyrównania nie liczymy.</p>
        </>
      )}
    </div>
  );
}
