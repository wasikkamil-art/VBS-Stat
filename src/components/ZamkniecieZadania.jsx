// ZamkniecieZadania — panel otwierany po odhaczeniu zadania w Checkliście (user, 15.12.2026):
// komentarz do zamknięcia (opcjonalny), a przy zadaniu o gaśnicach także zdjęcie etykiety, które czyta AI,
// i termin do wpisania na kartę auta. Nic nie zapisuje się przed „Zamknij zadanie".
//
// `api.odczytajGasnice(z, { plik } | { url, nazwa })` → JSON z AI · `api.ustawTerminGasnicy(v, { gasnicaExpiry, gasnica2Expiry })` → true/false
// `api.wgraj(z, plik)` → true/false · `api.oznacz(z, true, { komentarz, gasnice, terminGasnicy })` → true/false
import { useEffect, useRef, useState } from "react";
import { czyZadanieGasnic, dzisIso, gasnicaZOdczytu, gasniceNaKarte, najblizszaGasnica, POLA_GASNIC } from "../utils/zadaniaAuta";

const POLE = "px-2.5 py-2 rounded-lg text-base md:text-sm min-h-[44px] md:min-h-0 bg-white border border-gray-300 text-gray-900 outline-none focus:border-gray-600";
const PRZYCISK = "px-4 py-2 rounded-lg text-sm font-semibold min-h-[44px] md:min-h-0 disabled:opacity-50";
const fmt = (iso) => (iso ? iso.split("-").reverse().join(".") : "brak");
const losowe = () => Math.random().toString(36).slice(2, 10);

export default function ZamkniecieZadania({ z, v, api, zajete, onZajete, onKoniec }) {
  const [komentarz, setKomentarz] = useState("");
  const [gasnice, setGasnice] = useState([]);            // { id, plik?, nazwa, stan: "czytam"|"gotowe", waznaDo, opis, coWidac, uwagi, wgrany }
  const [naKarte, setNaKarte] = useState(true);
  const [blad, setBlad] = useState("");
  const plikRef = useRef(null);
  const polRef = useRef(null);
  const oGasnicach = czyZadanieGasnic(z) && !!api.odczytajGasnice;
  const czyta = gasnice.some(g => g.stan === "czytam");
  const termin = najblizszaGasnica(gasnice);
  const polaKarty = gasniceNaKarte(v, gasnice);
  const dodane = (z.zalaczniki || []).filter(a => a.url && !gasnice.some(g => g.zalacznikId === a.id));
  useEffect(() => { polRef.current?.focus(); }, []);

  const zmien = (id, patch) => setGasnice(l => l.map(g => (g.id === id ? { ...g, ...patch } : g)));
  const czytaj = async (pozycje) => {
    setGasnice(l => [...l, ...pozycje]);
    for (const p of pozycje) {
      try {
        const g = gasnicaZOdczytu(await api.odczytajGasnice(z, p.plik ? { plik: p.plik } : { url: p.url, nazwa: p.nazwa }));
        zmien(p.id, { stan: "gotowe", ...g });
      } catch (e) {
        console.error("gaśnica: odczyt AI", e);
        zmien(p.id, { stan: "gotowe", uwagi: [`AI nie odczytało zdjęcia (${e?.message || e}) — wpisz datę ręcznie.`] });
      }
    }
  };
  const nowa = (x) => ({ id: losowe(), stan: "czytam", waznaDo: "", opis: "", coWidac: "", uwagi: [], ...x });
  const wybrane = (e) => { const pliki = Array.from(e.target.files || []); e.target.value = ""; if (pliki.length) czytaj(pliki.map(plik => nowa({ plik, nazwa: plik.name }))); };

  const zamknij = async () => {
    if (zajete || czyta) return;
    // Gaśnica bez daty może wygasać wcześniej niż odczytana — nie zamykamy z terminem „tej drugiej".
    const bezDaty = gasnice.findIndex(g => !g.waznaDo);
    if (bezDaty >= 0) { setBlad(`Gaśnica ${bezDaty + 1} nie ma daty — wpisz ją z etykiety albo usuń pozycję z listy.`); return; }
    setBlad(""); onZajete(true);
    try {
      for (const g of gasnice) {
        if (!g.plik || g.wgrany) continue;
        if (!(await api.wgraj(z, g.plik))) { setBlad(`Nie wgrano zdjęcia „${g.nazwa}” — zadanie zostaje otwarte. Spróbuj ponownie albo usuń je z listy.`); return; }
        zmien(g.id, { wgrany: true });
      }
      const wpisz = oGasnicach && naKarte && termin ? Object.values(polaKarty).map(fmt).join(", ") : "";
      if (wpisz && !(await api.ustawTerminGasnicy(v, polaKarty))) { setBlad("Nie udało się wpisać terminu na kartę auta — zadanie zostaje otwarte."); return; }
      if (await api.oznacz(z, true, { komentarz, gasnice, terminGasnicy: wpisz })) onKoniec();
      else setBlad("Zadanie się nie zamknęło — spróbuj ponownie.");
    } finally { onZajete(false); }
  };

  return (
    <div className="rounded-xl p-3 md:p-4 space-y-3" style={{ background: "#f0fdf4", border: "1px solid #bbf7d0" }} role="group" aria-label={`Zamknięcie zadania: ${z.tytul}`}>
      <div className="text-sm font-semibold text-gray-900">Zamykasz: {z.tytul}</div>

      {oGasnicach && (
        <div className="space-y-2">
          {gasnice.length === 1 && <p className="text-xs px-2 py-1 rounded" style={{ background: "#fffbeb", color: "#78350f" }}>Dodana jest jedna gaśnica, a w aucie mają być dwie. Dodaj zdjęcie drugiej.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <input ref={plikRef} type="file" multiple accept="image/*,.heic,.heif,application/pdf" className="hidden" onChange={wybrane} aria-label="Zdjęcie etykiety gaśnicy" />
            <button type="button" disabled={zajete} onClick={() => plikRef.current?.click()} className={`${PRZYCISK} text-white`} style={{ background: "#111827" }}>+ Zdjęcie gaśnicy — AI odczyta termin</button>
            {dodane.length > 0 && (
              <button type="button" disabled={zajete} onClick={() => czytaj(dodane.map(a => nowa({ zalacznikId: a.id, url: a.url, nazwa: a.nazwa })))} className={`${PRZYCISK} bg-white text-gray-800 border border-gray-300`}>
                Odczytaj z dodanych już zdjęć ({dodane.length})
              </button>
            )}
          </div>
          <p className="text-xs text-gray-700">Zrób zdjęcie etykiety kontrolnej z bliska, każdej gaśnicy osobno.</p>
          {gasnice.map((g, i) => (
            <div key={g.id} className="rounded-lg bg-white px-3 py-2 border border-gray-200">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <div className="flex-1 min-w-0 text-sm">
                  <div className="font-semibold text-gray-900">Gaśnica {i + 1}{g.opis ? ` · ${g.opis}` : ""}</div>
                  <div className="text-xs text-gray-600 break-words">{g.stan === "czytam" ? "AI czyta etykietę…" : g.coWidac || g.nazwa}</div>
                </div>
                <label className="text-xs text-gray-700 flex items-center gap-1.5">Ważna do
                  <input type="date" className={POLE} value={g.waznaDo} disabled={g.stan === "czytam" || zajete} onChange={e => zmien(g.id, { waznaDo: e.target.value, uwagi: [] })} aria-label={`Gaśnica ${i + 1}: ważna do`} />
                </label>
                <button type="button" disabled={g.stan === "czytam" || zajete} onClick={() => setGasnice(l => l.filter(x => x.id !== g.id))} className="text-xs font-semibold text-red-700 disabled:opacity-50 py-2">Usuń</button>
              </div>
              {g.uwagi.map((u, k) => <p key={k} className="text-xs mt-1.5 px-2 py-1 rounded" style={{ background: "#fffbeb", color: "#78350f" }}>{u}</p>)}
            </div>
          ))}
          {termin && (
            <label className="flex items-start gap-2 text-sm text-gray-900 cursor-pointer">
              <input type="checkbox" checked={naKarte} disabled={zajete} onChange={e => setNaKarte(e.target.checked)} style={{ width: 18, height: 18, marginTop: 1 }} />
              <span>Wpisz na kartę auta {v.plate}: {POLA_GASNIC.map((k, i) => polaKarty[k] && <span key={k} className="block">Gaśnica {i + 1}: <b>{fmt(polaKarty[k])}</b> (teraz: {fmt(v[k])})</span>)}
                {termin < dzisIso() && <b style={{ color: "#b91c1c" }}> Ten termin już minął.</b>}</span>
            </label>
          )}
        </div>
      )}

      <label className="block text-xs font-semibold text-gray-700">Komentarz (opcjonalnie)
        <textarea ref={polRef} className={`${POLE} w-full block mt-1 font-normal`} rows={2} maxLength={500} value={komentarz} disabled={zajete} onChange={e => setKomentarz(e.target.value)} placeholder="Co zrobiono, co wymieniono, na co uważać" />
      </label>
      {blad && <p role="alert" className="text-sm rounded-lg px-3 py-2" style={{ background: "#fef2f2", color: "#991b1b" }}>{blad}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={zamknij} disabled={zajete || czyta} className={`${PRZYCISK} text-white`} style={{ background: "#15803d" }}>{zajete ? "Zapisuję…" : czyta ? "AI czyta…" : "Zamknij zadanie"}</button>
        <button type="button" onClick={onKoniec} disabled={zajete} className={`${PRZYCISK} text-gray-700 bg-white border border-gray-300`}>Anuluj</button>
      </div>
    </div>
  );
}
