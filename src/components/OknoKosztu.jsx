// OknoKosztu — faktura odczytana przez AI → koszt do zatwierdzenia. Wydzielone z PojazdyPanel (XII.2026),
// bo z tego samego okna korzystają: Pojazdy → „Wgraj dokument”, Koszty → „Dodaj koszt” i szybka akcja na pulpicie.
// Czysto prezentacyjne: bez Firebase, zapis przez callbacki.
import { useEffect, useMemo, useState } from "react";
import { kosztZFaktury, podzielKwote } from "../utils/dowodRejestracyjny";
import { KOLOR, fmtData, POLE } from "./czesciKarty";

const BIALE = { background: "#fff" };

export function RamaOkna({ tytul, zostalo, onClose, onSubmit, stopka, children }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: "rgba(0,0,0,0.35)" }}>
      <form onSubmit={onSubmit} role="dialog" aria-label={tytul} className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col" style={{ maxHeight: "92vh" }}>
        <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-100">
          <h3 className="flex-1 text-base font-bold text-gray-900 min-w-0 truncate">{tytul}</h3>
          {zostalo > 0 && <span className="text-xs text-gray-600 whitespace-nowrap">w kolejce jeszcze {zostalo}</span>}
          <button type="button" onClick={onClose} aria-label="Zamknij" className="w-8 h-8 rounded-lg bg-gray-100 text-gray-600 text-sm">✕</button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
        <div className="flex flex-wrap justify-end gap-2 px-5 py-4 border-t border-gray-100">{stopka}</div>
      </form>
    </div>
  );
}

export function PlikZeSkanu({ pozycja, safeHref }) {
  const url = safeHref ? safeHref(pozycja.doc.podgladUrl) : pozycja.doc.podgladUrl;
  return (
    <p className="text-xs text-gray-600 mb-3">Plik: <span className="text-gray-900">{pozycja.doc.fileName}</span>
      {url && <> · <a href={url} target="_blank" rel="noopener noreferrer" className="font-medium underline" style={{ color: KOLOR.granat }}>otwórz, żeby sprawdzić</a></>}
    </p>
  );
}

const fmtLiczba = (n) => Number(n).toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Faktura ze skanu → koszt w panelu „Koszty” (user, 25.11.2026). Pliku faktury NIE zapisujemy — zostaje numer,
 * sprzedawca i data. Admin sprawdza kwotę, kategorię (AI tylko podpowiada) i auta: jedno, kilka albo wszystkie,
 * kwota dzieli się po równo („auta były dwa na warsztacie, ale nie wiadomo, ile części na które”).
 */
export default function OknoKosztu({ pojazdy, kategorie, pozycja, zostalo, onKurs, onKoszty, onZapisz, onClose, safeHref }) {
  const aktywne = useMemo(() => pojazdy.filter(x => !x.archived), [pojazdy]);
  const start = useMemo(() => kosztZFaktury(pozycja.dane, aktywne, kategorie), [pozycja, aktywne, kategorie]);
  const [f, setF] = useState(start);
  const ustaw = (k) => (e) => setF(p => ({ ...p, [k]: e.target.value }));
  const przelacz = (id) => setF(p => ({ ...p, auta: p.auta.includes(id) ? p.auta.filter(x => x !== id) : [...p.auta, id] }));
  const netto = Number(String(f.netto).replace(",", "."));
  const czesci = netto > 0 && f.auta.length ? podzielKwote(netto, f.auta.length) : [];
  // Kurs NBP z dnia faktury — pokazujemy go, zanim admin zapisze (ten sam kurs policzy zapis).
  const [kurs, setKurs] = useState({ klucz: "", wynik: null });
  const kluczKursu = `${f.waluta}|${f.data}`;
  useEffect(() => {
    if (!onKurs || !f.data || !/^[A-Z]{3}$/.test(f.waluta)) return undefined;
    let zywy = true;
    onKurs(f.waluta, f.data).then(w => { if (zywy) setKurs({ klucz: kluczKursu, wynik: w || "brak" }); }).catch(() => { if (zywy) setKurs({ klucz: kluczKursu, wynik: "brak" }); });
    return () => { zywy = false; };
  }, [onKurs, f.waluta, f.data, kluczKursu]);
  const k = kurs.klucz === kluczKursu ? kurs.wynik : null;
  const naEur = k && k !== "brak" ? k.naEur : null;
  const juzSa = onKoszty ? onKoszty(f.numer.trim()) : [];
  const [zapis, setZapis] = useState(false);
  const mozna = netto > 0 && f.auta.length > 0 && f.data && f.numer.trim() && naEur;
  const zapisz = async (e) => {
    e.preventDefault();
    if (!mozna) return;
    setZapis(true);
    const ok = await onZapisz({ ...f, netto, numer: f.numer.trim(), sprzedawca: f.sprzedawca.trim(), opis: f.opis.trim() });
    setZapis(false);
    if (ok !== false) onClose();
  };
  return (
    <RamaOkna tytul="Faktura ze skanu — koszt do zatwierdzenia" zostalo={zostalo} onClose={onClose} onSubmit={zapisz}
      stopka={<>
        <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg text-sm font-medium text-gray-700 bg-gray-100">Pomiń — nie dodawaj kosztu</button>
        <button type="submit" disabled={zapis || !mozna} className="px-4 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-50" style={{ background: KOLOR.granat }}>
          {zapis ? "Zapisuję…" : f.auta.length > 1 ? `Dodaj koszt do ${f.auta.length} aut` : "Dodaj koszt"}
        </button>
      </>}>
      <PlikZeSkanu pozycja={pozycja} safeHref={safeHref} />
      <p className="text-sm rounded-lg px-3 py-2 mb-3" style={{ background: KOLOR.tlo, border: `1px solid ${KOLOR.ramka}`, color: KOLOR.granat }}>
        To faktura — po zatwierdzeniu trafi do <b>Kosztów</b> w miesiącu z daty faktury. <b>Plik faktury nie zostanie zapisany</b> (zostaje numer, sprzedawca i data).
      </p>
      {juzSa.length > 0 && (
        <p className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3">
          Faktura <b>{f.numer}</b> ma już koszt w aplikacji ({juzSa.length} {juzSa.length === 1 ? "wpis" : "wpisy"}). Zapis doda go drugi raz — pomiń, jeśli to ta sama faktura.
        </p>
      )}
      <div className="grid sm:grid-cols-6 gap-2">
        <label className="text-xs text-gray-600 sm:col-span-3">Sprzedawca
          <input type="text" value={f.sprzedawca} onChange={ustaw("sprzedawca")} className={POLE} style={BIALE} />
        </label>
        <label className="text-xs text-gray-600 sm:col-span-3">Numer faktury
          <input type="text" required value={f.numer} onChange={ustaw("numer")} className={POLE} style={BIALE} />
        </label>
        <label className="text-xs text-gray-600 sm:col-span-2">Data faktury
          <input type="date" required value={f.data} onChange={ustaw("data")} className={POLE} style={BIALE} />
        </label>
        <label className="text-xs text-gray-600 sm:col-span-2">Kwota netto
          <input type="text" inputMode="decimal" required value={f.netto} onChange={ustaw("netto")} className={POLE} style={BIALE} />
        </label>
        <label className="text-xs text-gray-600 sm:col-span-2">Waluta
          <select value={f.waluta} onChange={ustaw("waluta")} className={POLE} style={BIALE}>
            {[...new Set(["PLN", "EUR", f.waluta])].map(w => <option key={w} value={w}>{w}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-600 sm:col-span-3">Kategoria kosztu <span className="text-gray-500">(podpowiedź — zmień, jeśli trzeba)</span>
          <select value={f.kategoria} onChange={ustaw("kategoria")} className={POLE} style={BIALE}>
            {kategorie.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <label className="text-xs text-gray-600 sm:col-span-3">Za co
          <input type="text" value={f.opis} onChange={ustaw("opis")} className={POLE} style={BIALE} />
        </label>
      </div>
      <p className="text-xs text-gray-600 mt-2">
        {start.brutto ? `Brutto na fakturze: ${fmtLiczba(start.brutto)} ${start.waluta}. ` : ""}
        {f.waluta === "EUR" ? "Faktura w euro — bez przeliczania."
          : k === "brak" ? <span className="text-red-800 font-medium">Nie udało się pobrać kursu NBP z {fmtData(f.data)} — bez kursu nie zapiszę.</span>
          : naEur && netto > 0 ? <>Kurs NBP EUR z {fmtData(k.kursData)}: {String(k.kursEur).replace(".", ",")} → <b className="text-gray-900">{fmtLiczba(netto * naEur)} € netto</b>.</>
          : "Pobieram kurs NBP z dnia faktury…"}
      </p>
      <div className="flex items-baseline gap-3 mt-4 mb-1">
        <p className="flex-1 text-xs font-semibold text-gray-700">Auta, na które idzie koszt{f.auta.length > 1 && " — kwota dzieli się po równo"}</p>
        <button type="button" onClick={() => setF(p => ({ ...p, auta: aktywne.map(x => x.id) }))} className="text-xs font-medium underline" style={{ color: KOLOR.granat }}>wszystkie</button>
        <button type="button" onClick={() => setF(p => ({ ...p, auta: [] }))} className="text-xs font-medium underline text-gray-700">żadne</button>
      </div>
      {f.auta.length === 0 && <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-2">Na fakturze nie ma rejestracji auta z floty — zaznacz, na które auta przypisać koszt.</p>}
      <ul className="grid sm:grid-cols-2 gap-x-3 rounded-xl border border-gray-100 px-3 py-1">
        {aktywne.map(x => {
          const i = f.auta.indexOf(x.id);
          return (
            <li key={x.id}>
              <label className="flex items-center gap-2 py-1.5 cursor-pointer text-sm">
                <input type="checkbox" checked={i >= 0} onChange={() => przelacz(x.id)} aria-label={`Koszt na auto ${x.plate}`} />
                <span className="flex-1 text-gray-900">{x.plate}</span>
                {i >= 0 && czesci[i] != null && <span className="text-xs text-gray-600 whitespace-nowrap">{fmtLiczba(czesci[i])} {f.waluta}{naEur && f.waluta !== "EUR" ? ` · ${fmtLiczba(czesci[i] * naEur)} €` : ""}</span>}
              </label>
            </li>
          );
        })}
      </ul>
    </RamaOkna>
  );
}
