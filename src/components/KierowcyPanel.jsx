// Panel kierowców — kartoteka, terminy dokumentów i skany (etap 1, XI.2026). Układ jak w panelu
// Pojazdy: lista po lewej, karta wybranego kierowcy po prawej, terminy wszystkich na dole.
//
// Komponent jest CZYSTO PREZENTACYJNY (bez Firebase) — dane w propsach, zapisy przez callbacki,
// więc ta sama karta działa w aplikacji i w atrapie `podglad/kierowcy`.
//
// KTO CO WIDZI (decyzja usera 30.11.2026):
//   • admin — wszystko: kartoteka, terminy, skany dokumentów;
//   • dyspozytor — SAMA lista terminów (`isAdmin = false`); skanów nie dostaje nawet w propsach,
//     bo reguły Firestore i Storage nie dają mu odczytu `kierowcyDocs`;
//   • kierowca — nic (ten panel nie jest renderowany w panelu mobilnym).
import { useEffect, useMemo, useRef, useState } from "react";
import { KOLOR, fmtData, POLE, Znaczek, Ikona, I } from "./czesciKarty";
import ListyKierowcy from "./ListyKierowcy";
import {
  BEZTERMINOWO, RODZAJE_SKANOW, DOKUMENT, GRUPY_DOKUMENTOW, RODZAJ_INNE, STATUSY, STATUS, nazwaSkanu, kluczSortowaniaSkanu, okresSkanu,
  KRAJE, FORMY_WSPOLPRACY, FORMA_WSPOLPRACY, nazwaKierowcy, pustyKierowca, bladKierowcy, autoKierowcy, terminyKierowcy, terminyWszystkich, licznikiTerminow,
} from "../utils/kierowcy";
import { RODZAJ_UMOWA, czyCzytaAI, propozycjaZOdczytu, zapisZOdczytu, rodzajZRozpoznania, umowaZRozpoznania, opisNowegoSkanu, okresZRozpoznania, dokumentyZGrupowania, czyTaOsoba, kierowcaZDokumentu } from "../utils/odczytKierowcy";
import { zlozPdfZeZdjec, czyZdjecie } from "../utils/zlozPdf";
import {
  KIND_UMOWA, RODZAJE_UMOW, pustaUmowa, bladUmowy, nazwaUmowy, okresUmowy, stanUmowy, dniDoKonca,
  umowyZDokumentow, biezacaUmowa, ostrzezeniaUmow, umowaZOdczytu, umowaDoZakonczenia,
} from "../utils/umowyKierowcy";

const BIALE = { background: "#fff" };
const CIEMNY = { background: "#111827" };

/** Znaczek terminu: jak przy autach, a do tego „brak daty” i „bezterminowo”. */
function ZnaczekTerminu({ t }) {
  if (t.stan === "brak") return <span className="text-xs font-medium px-2 py-0.5 rounded-md whitespace-nowrap" style={{ background: "#fef3c7", color: "#92400e" }}>brak daty</span>;
  if (t.stan === "bezterminowo") return <span className="text-xs font-medium px-2 py-0.5 rounded-md whitespace-nowrap" style={{ background: "#f3f4f6", color: "#374151" }}>bezterminowo</span>;
  return <Znaczek dni={t.dni} />;
}

function ZnaczekStatusu({ status }) {
  const s = STATUS[status] || STATUS.pracuje;
  return <span className="text-xs font-semibold px-2 py-0.5 rounded-md whitespace-nowrap" style={{ background: s.tlo, color: s.kolor }}>{s.label}</span>;
}

function Sekcja({ tytul, licznik, children, akcja }) {
  return (
    <section className="border-t border-gray-100 px-5 py-4">
      <div className="flex items-center gap-2 mb-3">
        <h3 className="flex-1 text-sm font-semibold text-gray-900">{tytul}{licznik != null && <span className="ml-1.5 text-xs font-medium text-gray-500">({licznik})</span>}</h3>
        {akcja}
      </div>
      {children}
    </section>
  );
}

/** Lista terminów wszystkich kierowców — jedyne, co widzi dyspozytor; u admina na dole strony. */
function TabelaTerminow({ lista, auta, onWybierz }) {
  if (!lista.length) return <p className="text-sm text-gray-500">Brak kierowców w kartotece.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">
            <th className="py-2 pr-3">Kierowca</th><th className="py-2 pr-3">Auto</th><th className="py-2 pr-3">Dokument</th><th className="py-2 pr-3">Ważny do</th><th className="py-2">Termin</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {lista.map(t => (
            <tr key={`${t.kierowcaId}-${t.id}`}>
              <td className="py-2 pr-3 font-semibold text-gray-900 whitespace-nowrap">
                {onWybierz
                  ? <button type="button" onClick={() => onWybierz(t.kierowcaId)} className="underline decoration-gray-300 underline-offset-2 text-left">{t.kierowca}</button>
                  : t.kierowca}
              </td>
              <td className="py-2 pr-3 text-gray-600 whitespace-nowrap">{auta[t.kierowcaId] || "—"}</td>
              <td className="py-2 pr-3 text-gray-800">{t.nazwa}</td>
              <td className="py-2 pr-3 text-gray-800 whitespace-nowrap">{t.data ? fmtData(t.data) : "—"}</td>
              <td className="py-2"><ZnaczekTerminu t={t} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Podsumowanie({ liczniki }) {
  const kafle = [
    ["Po terminie", liczniki.po, "#fee2e2", "#991b1b"],
    ["W ciągu 30 dni", liczniki.blisko, "#fef3c7", "#92400e"],
    ["Bez wpisanej daty", liczniki.brak, "#f3f4f6", "#374151"],
  ];
  return (
    <div className="grid grid-cols-3 gap-2 mb-4">
      {kafle.map(([opis, n, tlo, kolor]) => (
        <div key={opis} className="rounded-xl px-3 py-2.5" style={{ background: n ? tlo : "#f9fafb", color: n ? kolor : "#4b5563" }}>
          <div className="text-xl font-bold leading-tight">{n}</div>
          <div className="text-xs font-medium">{opis}</div>
        </div>
      ))}
    </div>
  );
}

/** Formularz danych kierowcy — nowy albo edycja. */
function FormularzKierowcy({ k, pozostali, onZapisz, onAnuluj }) {
  const [f, setF] = useState(() => ({ ...pustyKierowca(), ...(k || {}) }));
  const [zapis, setZapis] = useState(false);
  const [blad, setBlad] = useState("");
  const ustaw = (pole) => (e) => setF(p => ({ ...p, [pole]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const zapisz = async (e) => {
    e.preventDefault();
    const b = bladKierowcy(f, pozostali);
    setBlad(b);
    if (b) return;
    setZapis(true);
    const ok = await onZapisz(k?.id || null, f);
    setZapis(false);
    if (ok !== false) onAnuluj(ok);
  };
  return (
    <form onSubmit={zapisz} className="grid sm:grid-cols-6 gap-3">
      <label className="text-xs text-gray-600 sm:col-span-3">Imię
        <input type="text" value={f.imie} onChange={ustaw("imie")} className={POLE} style={BIALE} autoComplete="off" />
      </label>
      <label className="text-xs text-gray-600 sm:col-span-3">Nazwisko
        <input type="text" value={f.nazwisko} onChange={ustaw("nazwisko")} className={POLE} style={BIALE} autoComplete="off" />
      </label>
      <label className="text-xs text-gray-600 sm:col-span-2">Telefon
        <input type="tel" value={f.telefon} onChange={ustaw("telefon")} className={POLE} style={BIALE} autoComplete="off" />
      </label>
      <label className="text-xs text-gray-600 sm:col-span-4">E-mail konta w FleetStat
        <input type="email" value={f.email} onChange={ustaw("email")} className={POLE} style={BIALE} autoComplete="off" placeholder="puste, jeśli kierowca nie ma jeszcze konta" />
      </label>
      <label className="text-xs text-gray-600 sm:col-span-2">Numer karty kierowcy
        <input type="text" value={f.nrKarty} onChange={ustaw("nrKarty")} className={POLE} style={BIALE} autoComplete="off" />
      </label>
      <label className="text-xs text-gray-600 sm:col-span-2">Obywatelstwo
        <input type="text" list="kraje-kierowcy" value={f.obywatelstwo || ""} onChange={ustaw("obywatelstwo")} className={POLE} style={BIALE} autoComplete="off" />
        <datalist id="kraje-kierowcy">{KRAJE.map(kraj => <option key={kraj} value={kraj} />)}</datalist>
      </label>
      <label className="text-xs text-gray-600 sm:col-span-2">Forma współpracy
        <select value={f.forma || ""} onChange={ustaw("forma")} className={POLE} style={BIALE}>
          <option value="">— nie zaznaczono —</option>
          {FORMY_WSPOLPRACY.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select>
      </label>
      <label className="text-xs text-gray-600 sm:col-span-2">Status
        <select value={f.status} onChange={ustaw("status")} className={POLE} style={BIALE}>
          {STATUSY.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </label>
      <label className="sm:col-span-6 flex items-start gap-2 text-sm text-gray-800">
        <input type="checkbox" checked={!!f.cudzoziemiec} onChange={ustaw("cudzoziemiec")} className="w-4 h-4 mt-0.5" />
        <span>Cudzoziemiec — pilnujemy też paszportu, dokumentu pobytowego, oświadczenia o powierzeniu pracy i świadectwa kierowcy</span>
      </label>
      <p className="sm:col-span-6 text-xs text-gray-500">E-mail łączy kartotekę z kontem kierowcy, autem i tachografem — wpisz dokładnie ten, którym kierowca się loguje.</p>
      {blad && <p role="alert" className="sm:col-span-6 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{blad}</p>}
      <div className="sm:col-span-6 flex justify-end gap-2">
        <button type="button" onClick={() => onAnuluj(null)} className="px-3 py-1.5 rounded-lg text-sm font-medium text-gray-700 bg-gray-200">Anuluj</button>
        <button type="submit" disabled={zapis} className="px-4 py-1.5 rounded-lg text-sm font-semibold text-white disabled:opacity-60" style={CIEMNY}>{zapis ? "Zapisuję…" : k ? "Zapisz" : "Dodaj kierowcę"}</button>
      </div>
    </form>
  );
}

/** Jeden termin na karcie: data + znaczek, a po „zmień” pole daty z opcją „bezterminowo”. */
function WierszTerminu({ t, moznaEdytowac, onZapisz }) {
  const [edycja, setEdycja] = useState(false);
  const [data, setData] = useState(t.data || "");
  const [bezTerminu, setBezTerminu] = useState(t.stan === "bezterminowo");
  const [zapis, setZapis] = useState(false);
  const otworz = () => { setData(t.data || ""); setBezTerminu(t.stan === "bezterminowo"); setEdycja(true); };
  const zapisz = async (e) => {
    e.preventDefault();
    setZapis(true);
    const ok = await onZapisz(t.id, bezTerminu ? BEZTERMINOWO : data);
    setZapis(false);
    if (ok !== false) setEdycja(false);
  };
  return (
    <li className="px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex-1 min-w-40 text-sm text-gray-900">{t.nazwa}</span>
        <span className="text-sm text-gray-700 whitespace-nowrap">{t.data ? fmtData(t.data) : ""}</span>
        <ZnaczekTerminu t={t} />
        {moznaEdytowac && !edycja && (
          <button type="button" onClick={otworz} className="text-xs font-medium text-blue-700 underline underline-offset-2" aria-label={`${t.stan === "brak" ? "Ustaw" : "Zmień"} termin: ${t.nazwa}`}>
            {t.stan === "brak" ? "ustaw" : "zmień"}
          </button>
        )}
      </div>
      {edycja && (
        <form onSubmit={zapisz} className="flex flex-wrap items-end gap-3 mt-2">
          <label className="text-xs text-gray-600">Ważny do
            <input type="date" value={data} disabled={bezTerminu} onChange={e => setData(e.target.value)} className={POLE} style={BIALE} />
          </label>
          <label className="flex items-center gap-2 text-sm text-gray-800 pb-2">
            <input type="checkbox" checked={bezTerminu} onChange={e => setBezTerminu(e.target.checked)} className="w-4 h-4" /> bezterminowo
          </label>
          <div className="flex gap-2 pb-0.5 ml-auto">
            <button type="button" onClick={() => setEdycja(false)} className="px-3 py-1.5 rounded-lg text-sm font-medium text-gray-700 bg-gray-200">Anuluj</button>
            <button type="submit" disabled={zapis} className="px-3 py-1.5 rounded-lg text-sm font-semibold text-white disabled:opacity-60" style={CIEMNY}>{zapis ? "Zapisuję…" : "Zapisz"}</button>
          </div>
          {!bezTerminu && !data && <p className="w-full text-xs text-gray-500">Puste pole i „Zapisz” usuwa termin — dokument wróci na listę jako „brak daty”.</p>}
        </form>
      )}
    </li>
  );
}

function EdycjaSkanu({ d, onZapisz, onAnuluj, onOryginal }) {
  const [f, setF] = useState({ label: d.label || "", kind: d.kind || RODZAJ_INNE.id, number: d.number || "", issueDate: d.issueDate || "", expiryDate: d.expiryDate || "", notes: d.notes || "", okres: okresSkanu(d) });
  const [zapis, setZapis] = useState(false);
  const ustaw = (pole) => (e) => setF(p => ({ ...p, [pole]: e.target.value }));
  const zapisz = async (e) => {
    e.preventDefault();
    if (!f.label.trim()) return;
    setZapis(true);
    const ok = await onZapisz(d, { ...f, label: f.label.trim(), number: f.number.trim(), notes: f.notes.trim() });
    setZapis(false);
    if (ok !== false) onAnuluj();
  };
  return (
    <form onSubmit={zapisz} className="grid sm:grid-cols-6 gap-2 px-3 py-3 bg-gray-50">
      <label className="text-xs text-gray-600 sm:col-span-4">Opis
        <input type="text" required value={f.label} onChange={ustaw("label")} className={POLE} style={BIALE} />
      </label>
      <label className="text-xs text-gray-600 sm:col-span-2">Rodzaj
        <select value={f.kind} onChange={ustaw("kind")} className={POLE} style={BIALE}>
          {GRUPY_DOKUMENTOW.map(g => <optgroup key={g} label={g}>{RODZAJE_SKANOW.filter(r => r.grupa === g).map(r => <option key={r.id} value={r.id}>{r.label}</option>)}</optgroup>)}
        </select>
      </label>
      <label className="text-xs text-gray-600 sm:col-span-2">Numer
        <input type="text" value={f.number} onChange={ustaw("number")} className={POLE} style={BIALE} />
      </label>
      <label className="text-xs text-gray-600 sm:col-span-2">Data wydania
        <input type="date" value={f.issueDate} onChange={ustaw("issueDate")} className={POLE} style={BIALE} />
      </label>
      <label className="text-xs text-gray-600 sm:col-span-2">Ważny do
        <input type="date" value={f.expiryDate} onChange={ustaw("expiryDate")} className={POLE} style={BIALE} />
      </label>
      {DOKUMENT[f.kind]?.okres && (
        <label className="text-xs text-gray-600 sm:col-span-2">Za miesiąc
          <input type="month" value={f.okres} onChange={ustaw("okres")} className={POLE} style={BIALE} />
        </label>
      )}
      <label className={`text-xs text-gray-600 ${DOKUMENT[f.kind]?.okres ? "sm:col-span-4" : "sm:col-span-6"}`}>Uwagi
        <input type="text" value={f.notes} onChange={ustaw("notes")} className={POLE} style={BIALE} />
      </label>
      <div className="sm:col-span-6 flex flex-wrap items-center justify-end gap-2">
        {onOryginal && d.oryginalPath && (
          <button type="button" onClick={() => onOryginal(d)} className="mr-auto text-xs font-medium text-gray-700 underline">Pobierz oryginał bez znaku wodnego</button>
        )}
        <button type="button" onClick={onAnuluj} className="px-3 py-1.5 rounded-lg text-sm font-medium text-gray-700 bg-gray-200">Anuluj</button>
        <button type="submit" disabled={zapis} className="px-3 py-1.5 rounded-lg text-sm font-semibold text-white disabled:opacity-60" style={CIEMNY}>{zapis ? "Zapisuję…" : "Zapisz"}</button>
      </div>
    </form>
  );
}

function ListaSkanow({ docs, onEdytuj, onUsun, onOryginal, onOtwarto, onOdczytaj, safeHref }) {
  const [edytowany, setEdytowany] = useState(null);
  const wGrupach = GRUPY_DOKUMENTOW
    .map(g => [g, docs.filter(d => (DOKUMENT[d.kind]?.grupa || RODZAJ_INNE.grupa) === g).sort((a, b) => kluczSortowaniaSkanu(b).localeCompare(kluczSortowaniaSkanu(a)))])
    .filter(([, lista]) => lista.length);
  if (!docs.length) return <p className="text-sm text-gray-500 mb-3">Brak skanów przy tym kierowcy.</p>;
  return (
    <div>
      {wGrupach.map(([grupa, lista]) => (
        <div key={grupa} className="mb-3">
          <div className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">{grupa}</div>
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
            {lista.map(d => (
              <li key={d.id}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                  <span className="text-gray-400 flex-shrink-0"><Ikona d={I.plik} /></span>
                  <div className="flex-1" style={{ minWidth: 190 }}>
                    <div className="text-sm text-gray-900 truncate">{nazwaSkanu(d)}</div>
                    {(() => { const pod = [d.number && `nr ${d.number}`, d.issueDate && !nazwaSkanu(d).endsWith(` · ${fmtData(d.issueDate)}`) && `z ${fmtData(d.issueDate)}`, d.expiryDate && !nazwaSkanu(d).includes(" · do ") && `ważny do ${fmtData(d.expiryDate)}`, d.notes].filter(Boolean).join(" · "); return pod ? <div className="text-xs text-gray-500 truncate">{pod}</div> : null; })()}
                  </div>
                  {d.fileUrl
                    ? <a href={safeHref ? safeHref(d.fileUrl) : "#"} target="_blank" rel="noopener noreferrer" onClick={() => onOtwarto?.(d)}
                        className="flex items-center gap-1 text-xs font-medium text-blue-700 px-2 py-1.5 rounded-lg hover:bg-blue-50" aria-label={`Otwórz: ${d.label}`}>
                        <Ikona d={I.oko} /> Otwórz
                      </a>
                    : <span className="text-xs text-gray-500 px-2">bez pliku</span>}
                  {onOryginal && d.oryginalPath && (
                    <button type="button" onClick={() => onOryginal(d)} title="Otwiera oryginał bez znaku wodnego — do wydruku" className="flex items-center gap-1 text-xs font-medium text-gray-800 px-2 py-1.5 rounded-lg hover:bg-gray-100 whitespace-nowrap" aria-label={`Otwórz bez znaku wodnego: ${d.label}`}>
                      <Ikona d={I.plik} /> Bez znaku
                    </button>
                  )}
                  {onOdczytaj && czyCzytaAI(d) && (
                    <button type="button" onClick={() => onOdczytaj(d)} className="flex items-center gap-1 text-xs font-medium text-gray-800 px-2 py-1.5 rounded-lg hover:bg-gray-100" aria-label={`Odczytaj dane ze skanu: ${d.label}`}>
                      <Ikona d={I.skan} /> Odczytaj dane
                    </button>
                  )}
                  <button type="button" onClick={() => setEdytowany(e => (e === d.id ? null : d.id))} aria-label={`Edytuj opis: ${d.label}`} aria-pressed={edytowany === d.id} className="text-gray-400 hover:text-gray-900 p-1.5"><Ikona d={I.olowek} /></button>
                  <button type="button" onClick={() => onUsun(d)} aria-label={`Usuń: ${d.label}`} className="text-gray-400 hover:text-red-700 p-1.5"><Ikona d={I.kosz} /></button>
                </div>
                {edytowany === d.id && <EdycjaSkanu d={d} onZapisz={onEdytuj} onAnuluj={() => setEdytowany(null)} onOryginal={onOryginal} />}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

// Formularz z propozycji odczytu: kopia do edycji (opis skanu, terminy z polami wyboru, numer karty).
const wyborZPropozycji = (p) => ({ opis: { ...p.opis }, terminy: p.terminy.map(t => ({ ...t })), nrKarty: p.nrKarty ? { ...p.nrKarty } : null });

/** Pola odczytu do sprawdzenia — wspólne dla ponownego odczytu skanu i dla nowo wgranego dokumentu. */
function PolaOdczytu({ propozycja, w, setW }) {
  const opis = (pole) => (e) => setW(p => ({ ...p, opis: { ...p.opis, [pole]: e.target.value } }));
  const termin = (i, zmiana) => setW(p => ({ ...p, terminy: p.terminy.map((t, j) => (j === i ? { ...t, ...zmiana } : t)) }));
  return (
    <div className="space-y-4">
              {propozycja.ostrzezenia.map((o, i) => <p key={i} role="alert" className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{o}</p>)}
              {propozycja.osoba && <p className="text-sm text-gray-700">Na dokumencie: <b className="text-gray-900">{propozycja.osoba}</b></p>}
              <fieldset>
                <legend className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">Opis skanu</legend>
                <div className="grid sm:grid-cols-3 gap-2">
                  <label className="text-xs text-gray-600">Numer
                    <input type="text" value={w.opis.number} onChange={opis("number")} className={POLE} />
                  </label>
                  <label className="text-xs text-gray-600">Data wydania
                    <input type="date" value={w.opis.issueDate} onChange={opis("issueDate")} className={POLE} />
                  </label>
                  <label className="text-xs text-gray-600">Ważny do
                    <input type="date" value={w.opis.expiryDate} onChange={opis("expiryDate")} className={POLE} />
                  </label>
                </div>
              </fieldset>
              {(w.terminy.length > 0 || w.nrKarty) && (
                <fieldset>
                  <legend className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">Do kartoteki kierowcy — zaznacz, co zapisać</legend>
                  <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
                    {w.terminy.map((t, i) => (
                      <li key={t.pole} className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                          <label className="flex-1 min-w-48 flex items-center gap-2 text-sm text-gray-900">
                            <input type="checkbox" checked={t.zaznacz} onChange={e => termin(i, { zaznacz: e.target.checked })} className="w-4 h-4" />
                            Termin: {t.nazwa}
                          </label>
                          {t.nowy === BEZTERMINOWO
                            ? <span className="text-sm font-medium text-gray-800">bezterminowo</span>
                            : <input type="date" value={t.nowy} onChange={e => termin(i, { nowy: e.target.value })} aria-label={`Data: ${t.nazwa}`} className="px-3 py-1.5 rounded-lg text-sm bg-gray-50 border border-gray-200" />}
                        </div>
                        <p className="text-xs text-gray-500 mt-1 ml-6">
                          {[t.opis, t.bezZmian ? "taki sam termin jest już w kartotece" : t.obecny ? `w kartotece: ${t.obecny === BEZTERMINOWO ? "bezterminowo" : fmtData(t.obecny)}` : "w kartotece brak daty",
                            t.cofa && "odczyt jest WCZEŚNIEJSZY niż wpisany termin — domyślnie odznaczony"].filter(Boolean).join(" · ")}
                        </p>
                      </li>
                    ))}
                    {w.nrKarty && (
                      <li className="px-3 py-2.5">
                        <label className="flex items-center gap-2 text-sm text-gray-900">
                          <input type="checkbox" checked={w.nrKarty.zaznacz} disabled={w.nrKarty.zly} onChange={e => setW(p => ({ ...p, nrKarty: { ...p.nrKarty, zaznacz: e.target.checked } }))} className="w-4 h-4" />
                          Numer karty kierowcy: <b>{w.nrKarty.nowy}</b>
                        </label>
                        <p className="text-xs text-gray-500 mt-1 ml-6">{w.nrKarty.obecny ? `w kartotece: ${w.nrKarty.obecny}` : "w kartotece brak numeru"}{w.nrKarty.zly ? " · odczytany numer nie ma 16 znaków, więc nie da się go zapisać w kartotece" : ""}</p>
                      </li>
                    )}
                  </ul>
                </fieldset>
              )}
              <p className="text-xs text-gray-500">Sprawdź daty ze skanem — odczyt bywa błędny przy pieczątkach i piśmie odręcznym. Do bazy idzie tylko to, co tu zatwierdzisz.</p>
            </div>
  );
}

/**
 * Odczyt AI ze skanu — do zatwierdzenia. `odczyt`: { doc, stan: "czytam" | "gotowe" | "blad", propozycja?, blad? }.
 * Nic nie zapisuje się samo: admin poprawia daty, zaznacza terminy i dopiero „Zapisz” idzie do bazy.
 */
function OknoOdczytu({ odczyt, onZapisz, onPonow, onClose }) {
  const { doc: d, stan, propozycja } = odczyt;
  // Okno dostaje `key` ze stanu odczytu (patrz KartaKierowcy), więc każdy nowy odczyt zaczyna z czystym formularzem.
  const [w, setW] = useState(() => (stan === "gotowe" ? wyborZPropozycji(propozycja) : null));
  const [zapis, setZapis] = useState(false);
  useEffect(() => {
    const klawisz = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", klawisz);
    return () => window.removeEventListener("keydown", klawisz);
  }, [onClose]);
  const zapisz = async (e) => {
    e.preventDefault();
    if (!w) return;
    setZapis(true);
    const ok = await onZapisz(d, zapisZOdczytu(w));
    setZapis(false);
    if (ok !== false) onClose();
  };
  const tytul = `Odczyt ze skanu: ${d.label}`;
  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: "rgba(0,0,0,0.35)" }}>
      <form onSubmit={zapisz} role="dialog" aria-modal="true" aria-label={tytul} className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col" style={{ maxHeight: "92vh" }}>
        <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-100">
          <h3 className="flex-1 text-base font-bold text-gray-900 min-w-0 truncate">{tytul}</h3>
          <button type="button" onClick={onClose} aria-label="Zamknij" className="w-8 h-8 rounded-lg bg-gray-100 text-gray-600 text-sm">✕</button>
        </div>
        <div className="p-5 overflow-y-auto">
          {stan === "czytam" && <p className="text-sm text-gray-600" role="status">Czytam dokument… to trwa kilkanaście sekund.</p>}
          {stan === "blad" && <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">Nie udało się odczytać skanu: {odczyt.blad}. Spróbuj ponownie albo wpisz dane ręcznie (ołówek przy skanie, sekcja Terminy).</p>}
          {stan === "gotowe" && w && <PolaOdczytu propozycja={propozycja} w={w} setW={setW} />}
        </div>
        <div className="flex flex-wrap justify-end gap-2 px-5 py-4 border-t border-gray-100">
          {stan !== "czytam" && <button type="button" onClick={() => onPonow(d)} className="mr-auto px-3 py-1.5 rounded-lg text-sm font-medium text-gray-700 underline">Odczytaj ponownie</button>}
          <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg text-sm font-medium text-gray-700 bg-gray-200">{stan === "gotowe" ? "Anuluj" : "Zamknij"}</button>
          {stan === "gotowe" && <button type="submit" disabled={zapis} className="px-4 py-1.5 rounded-lg text-sm font-semibold text-white disabled:opacity-60" style={CIEMNY}>{zapis ? "Zapisuję…" : "Zapisz zatwierdzone"}</button>}
        </div>
      </form>
    </div>
  );
}

const PLIK_DO_ODCZYTU = /\.(pdf|jpe?g|png|webp|heic|heif)$/i;
const fmtStawka = (n) => `${Number(n).toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł/h brutto`;

function Ostrzezenia({ lista }) {
  if (!lista.length) return null;
  return (
    <ul className="space-y-1.5 mb-3">
      {lista.map((o, i) => (
        <li key={i} role="alert" className="text-sm rounded-lg px-3 py-2 border"
          style={o.waga === "pilne" ? { background: "#fef2f2", borderColor: "#fecaca", color: "#991b1b" } : { background: "#fffbeb", borderColor: "#fde68a", color: "#78350f" }}>{o.tekst}</li>
      ))}
    </ul>
  );
}

/**
 * Formularz umowy — nowa albo edycja. Plik jest opcjonalny (umowę można wpisać z samych dat).
 * Po wybraniu pliku AI może wypełnić pola; to tylko podpowiedź — do bazy idzie dopiero „Zapisz”.
 */
function FormularzUmowy({ u, onZapisz, onAnuluj, onOdczytajPlik, poczatkowe, plikStaly }) {
  // `poczatkowe` = pola już odczytane przez AI z pliku wgranego przyciskiem „Wgraj dokument”; `plikStaly` = ten plik.
  const [f, setF] = useState(() => poczatkowe?.pola || ({ ...pustaUmowa(), ...(u ? { rodzajUmowy: u.rodzajUmowy, number: u.number || "", issueDate: u.issueDate || "", od: u.od || "", do: u.do || "", stawka: u.stawka === "" || u.stawka == null ? "" : String(u.stawka).replace(".", ","), notes: u.notes || "" } : {}) }));
  const [plik, setPlik] = useState(plikStaly || null);
  const [odczyt, setOdczyt] = useState(poczatkowe ? { stan: "gotowe", uwagi: poczatkowe.uwagi, wykonawca: poczatkowe.wykonawca } : null); // { stan: "czytam" | "gotowe" | "blad", uwagi?, wykonawca?, blad? }
  const [zapis, setZapis] = useState(false);
  const [blad, setBlad] = useState("");
  const ustaw = (pole) => (e) => setF(p => ({ ...p, [pole]: e.target.value }));
  const czytaj = async (wybrany) => {
    setOdczyt({ stan: "czytam" });
    try {
      const w = umowaZOdczytu(await onOdczytajPlik(wybrany), f);
      setF(w.pola);
      setOdczyt({ stan: "gotowe", uwagi: w.uwagi, wykonawca: w.wykonawca });
    } catch (e) {
      console.error("odczyt umowy kierowcy", e);
      setOdczyt({ stan: "blad", blad: e?.message || String(e) });
    }
  };
  const wybrano = (e) => {
    const wybrany = e.target.files?.[0] || null;
    setPlik(wybrany); setOdczyt(null);
    // Nowa umowa z pliku: odczyt startuje sam. Przy edycji tylko na żądanie, żeby nie nadpisać wpisanych pól.
    if (wybrany && !u && onOdczytajPlik && PLIK_DO_ODCZYTU.test(wybrany.name)) czytaj(wybrany);
  };
  const zapisz = async (e) => {
    e.preventDefault();
    const b = bladUmowy(f);
    setBlad(b);
    if (b) return;
    setZapis(true);
    const ok = await onZapisz(u?.id || null, f, plik);
    setZapis(false);
    if (ok !== false) onAnuluj();
  };
  const czytam = odczyt?.stan === "czytam";
  return (
    <form onSubmit={zapisz} className="rounded-xl border border-gray-200 bg-gray-50 p-3 grid sm:grid-cols-6 gap-2">
      {plikStaly
        ? null
        : (
          <label className="text-xs text-gray-600 sm:col-span-6">Plik umowy (PDF lub zdjęcie) — opcjonalnie
            <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,.doc,.docx,application/pdf,image/*" onChange={wybrano} className="block w-full mt-1 text-sm text-gray-700" />
          </label>
        )}
      {plik && !PLIK_DO_ODCZYTU.test(plik.name) && <p className="sm:col-span-6 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Pliku Word aplikacja nie odczyta — wgraj umowę jako PDF albo wpisz dane ręcznie.</p>}
      {u?.fileName && !plik && <p className="sm:col-span-6 text-xs text-gray-500">Przy umowie jest plik „{u.fileName}”. Wybranie nowego zastąpi go po zapisie.</p>}
      {plik && u && onOdczytajPlik && PLIK_DO_ODCZYTU.test(plik.name) && !czytam && (
        <div className="sm:col-span-6"><button type="button" onClick={() => czytaj(plik)} className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-800 underline"><Ikona d={I.skan} /> Odczytaj dane z tego pliku (zastąpi pola poniżej)</button></div>
      )}
      {czytam && <p role="status" className="sm:col-span-6 text-sm text-gray-600">Czytam umowę… to trwa kilkanaście sekund. Pola wypełnią się same.</p>}
      {odczyt?.stan === "blad" && <p role="alert" className="sm:col-span-6 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">Nie udało się odczytać umowy: {odczyt.blad}. Wpisz dane ręcznie.</p>}
      {odczyt?.stan === "gotowe" && (
        <div className="sm:col-span-6 space-y-1.5">
          {odczyt.uwagi.map((x, i) => <p key={i} role="alert" className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{x}</p>)}
          <p className="text-xs text-gray-600">Pola wypełnione z pliku{odczyt.wykonawca ? <> — w umowie: <b className="text-gray-900">{odczyt.wykonawca}</b></> : null}. Sprawdź je z dokumentem przed zapisem.</p>
        </div>
      )}
      <label className="text-xs text-gray-600 sm:col-span-3">Rodzaj umowy
        <select value={f.rodzajUmowy} onChange={ustaw("rodzajUmowy")} className={POLE} style={BIALE}>
          {RODZAJE_UMOW.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
      </label>
      <label className="text-xs text-gray-600 sm:col-span-3">Numer umowy
        <input type="text" value={f.number} onChange={ustaw("number")} className={POLE} style={BIALE} autoComplete="off" placeholder="np. UZ/2026/5" />
      </label>
      <label className="text-xs text-gray-600 sm:col-span-2">Zawarta dnia
        <input type="date" value={f.issueDate} onChange={ustaw("issueDate")} className={POLE} style={BIALE} />
      </label>
      <label className="text-xs text-gray-600 sm:col-span-2">Obowiązuje od
        <input type="date" required value={f.od} onChange={ustaw("od")} className={POLE} style={BIALE} />
      </label>
      <label className="text-xs text-gray-600 sm:col-span-2">Obowiązuje do
        <input type="date" value={f.do} onChange={ustaw("do")} className={POLE} style={BIALE} />
      </label>
      {f.rodzajUmowy === "zlecenie" && (
        <label className="text-xs text-gray-600 sm:col-span-2">Stawka za godzinę brutto (zł)
          <input type="text" inputMode="decimal" value={f.stawka} onChange={ustaw("stawka")} className={POLE} style={BIALE} autoComplete="off" placeholder="np. 31,40" />
        </label>
      )}
      <label className={`text-xs text-gray-600 ${f.rodzajUmowy === "zlecenie" ? "sm:col-span-4" : "sm:col-span-6"}`}>Uwagi
        <input type="text" value={f.notes} onChange={ustaw("notes")} className={POLE} style={BIALE} />
      </label>
      <p className="sm:col-span-6 text-xs text-gray-500">Puste „Obowiązuje do” = umowa na czas nieokreślony.</p>
      {blad && <p role="alert" className="sm:col-span-6 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{blad}</p>}
      <div className="sm:col-span-6 flex justify-end gap-2">
        <button type="button" onClick={onAnuluj} className="px-3 py-1.5 rounded-lg text-sm font-medium text-gray-700 bg-gray-200">Anuluj</button>
        <button type="submit" disabled={zapis || czytam} className="px-4 py-1.5 rounded-lg text-sm font-semibold text-white disabled:opacity-60" style={CIEMNY}>{zapis ? "Zapisuję…" : u ? "Zapisz umowę" : plikStaly ? "Zapisz umowę z plikiem" : "Dodaj umowę"}</button>
      </div>
    </form>
  );
}

const STAN_UMOWY = { trwa: ["obowiązuje", "#dcfce7", "#166534"], przyszla: ["zacznie się", "#dbeafe", "#1e40af"], zakonczona: ["zakończona", "#f3f4f6", "#374151"] };

function WierszUmowy({ u, dzis, biezaca, onEdytuj, onUsun, onOtwarto, safeHref }) {
  const stan = stanUmowy(u, dzis);
  const [opis, tlo, kolor] = STAN_UMOWY[stan];
  const dni = stan === "trwa" ? dniDoKonca(u, dzis) : null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5" style={biezaca ? { background: KOLOR.tlo } : undefined}>
      <div className="flex-1 min-w-48">
        <div className="text-sm font-semibold text-gray-900">{nazwaUmowy(u)}</div>
        <div className="text-xs text-gray-600">
          {[okresUmowy(u), u.issueDate && u.number && `zawarta ${fmtData(u.issueDate)}`, u.stawka !== "" && u.stawka != null && fmtStawka(u.stawka), u.notes].filter(Boolean).join(" · ")}
        </div>
      </div>
      <span className="text-xs font-medium px-2 py-0.5 rounded-md whitespace-nowrap" style={{ background: tlo, color: kolor }}>{opis}</span>
      {dni != null && <Znaczek dni={dni} />}
      {u.fileUrl
        ? <a href={safeHref ? safeHref(u.fileUrl) : "#"} target="_blank" rel="noopener noreferrer" onClick={() => onOtwarto?.(u)}
            className="flex items-center gap-1 text-xs font-medium text-blue-700 px-2 py-1.5 rounded-lg hover:bg-blue-50" aria-label={`Otwórz: ${nazwaUmowy(u)}`}><Ikona d={I.oko} /> Otwórz</a>
        : <span className="text-xs text-gray-500 px-2">bez pliku</span>}
      <button type="button" onClick={() => onEdytuj(u)} aria-label={`Edytuj: ${nazwaUmowy(u)}`} className="text-gray-400 hover:text-gray-900 p-1.5"><Ikona d={I.olowek} /></button>
      <button type="button" onClick={() => onUsun(u)} aria-label={`Usuń: ${nazwaUmowy(u)}`} className="text-gray-400 hover:text-red-700 p-1.5"><Ikona d={I.kosz} /></button>
    </div>
  );
}

/** Umowy kierowcy: ostrzeżenia, bieżąca umowa na górze, pozostałe niżej. Tylko admin. */
function SekcjaUmow({ k, umowy, dzis, onZapiszUmowe, onUsun, onOdczytajPlik, onOryginal, onOtwarto, safeHref }) {
  const [edytowana, setEdytowana] = useState(null); // null | "nowa" | id umowy
  const biezaca = biezacaUmowa(umowy, dzis);
  const pozostale = umowy.filter(u => u.id !== biezaca?.id);
  const wiersz = (u, czyBiezaca) => (
    <li key={u.id}>
      <WierszUmowy u={u} dzis={dzis} biezaca={czyBiezaca} onEdytuj={(x) => setEdytowana(e => (e === x.id ? null : x.id))} onUsun={onUsun} onOtwarto={onOtwarto} safeHref={safeHref} />
      {edytowana === u.id && (
        <div className="px-3 pb-3">
          <FormularzUmowy u={u} onZapisz={(id, f, plik) => onZapiszUmowe(k, id, f, plik)} onAnuluj={() => setEdytowana(null)} onOdczytajPlik={onOdczytajPlik ? (plik) => onOdczytajPlik(k, plik) : null} />
          {onOryginal && u.oryginalPath && <button type="button" onClick={() => onOryginal(u)} className="mt-2 text-xs font-medium text-gray-700 underline">Pobierz oryginał bez znaku wodnego</button>}
        </div>
      )}
    </li>
  );
  return (
    <Sekcja tytul="Umowy" licznik={umowy.length}
      akcja={edytowana !== "nowa" && <button type="button" onClick={() => setEdytowana("nowa")} className="text-xs font-medium text-gray-700 underline underline-offset-2">Wpisz umowę ręcznie</button>}>
      <Ostrzezenia lista={ostrzezeniaUmow(k, umowy, dzis)} />
      {biezaca && (
        <div className="mb-3">
          <div className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">Bieżąca umowa</div>
          <ul className="rounded-xl overflow-hidden" style={{ border: `1.5px solid ${KOLOR.granat}` }}>{wiersz(biezaca, true)}</ul>
        </div>
      )}
      {pozostale.length > 0 && (
        <div className="mb-3">
          <div className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">{biezaca ? "Pozostałe umowy" : "Umowy"}</div>
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">{pozostale.map(u => wiersz(u, false))}</ul>
        </div>
      )}
      {umowy.length === 0 && edytowana !== "nowa" && <p className="text-sm text-gray-500">Brak umów przy tym kierowcy.</p>}
      {edytowana === "nowa" && (
        <FormularzUmowy u={null} onZapisz={(id, f, plik) => onZapiszUmowe(k, id, f, plik)} onAnuluj={() => setEdytowana(null)} onOdczytajPlik={onOdczytajPlik ? (plik) => onOdczytajPlik(k, plik) : null} />
      )}
      <p className="text-xs text-gray-500 mt-2">Umowę z pliku wgrywasz przyciskiem „Wgraj dokument” u góry karty — aplikacja sama rozpozna, że to umowa. Umowy widzi tylko administrator.</p>
    </Sekcja>
  );
}

const RODZAJE_NOWEGO = [...RODZAJE_SKANOW.filter(r => r.id !== RODZAJ_INNE.id), { id: RODZAJ_UMOWA, label: "Umowa (zlecenie / współpraca)", grupa: "Umowy" }, RODZAJ_INNE];
const GRUPY_NOWEGO = [...new Set(RODZAJE_NOWEGO.map(r => r.grupa))];

/** Nowy skan (nie umowa): pola odczytu do sprawdzenia + zapis. `key` = rodzaj, więc zmiana rodzaju przelicza propozycję. */
function FormularzNowegoSkanu({ k, rodzaj, dane, nazwaPliku, umowy = [], onZapisz, onAnuluj }) {
  const propozycja = useMemo(() => propozycjaZOdczytu(k, { kind: rodzaj }, dane), [k, rodzaj, dane]);
  const [w, setW] = useState(() => wyborZPropozycji(propozycja));
  const [zapis, setZapis] = useState(false);
  const zaMiesiac = !!DOKUMENT[rodzaj]?.okres, doWyplat = !!DOKUMENT[rodzaj]?.doWyplat;
  const [okres, setOkres] = useState(() => okresZRozpoznania(dane));
  // Rozwiązanie umowy: proponujemy zakończenie umowy, której pismo dotyczy — zatwierdza admin (pole wyboru + data).
  const rozw = useMemo(() => (rodzaj === "rozwiazanie" ? umowaDoZakonczenia(umowy, dane) : null), [rodzaj, umowy, dane]);
  const [konczy, setKonczy] = useState(() => ({ id: rozw?.umowa?.id || "", data: rozw?.koniec || "", zaznacz: !!rozw?.umowa }));
  const zapisz = async (e) => {
    e.preventDefault();
    setZapis(true);
    const ok = await onZapisz({ kind: rodzaj, label: opisNowegoSkanu(rodzaj, dane, nazwaPliku), ...zapisZOdczytu(w), okres: zaMiesiac ? okres : "",
      rozwiazanie: rozw ? { koniecUmowy: (konczy.zaznacz && konczy.data) || rozw.koniec || "", dotyczyUmowyZ: dane?.rozwiazanie?.umowaZDnia || "" } : null,
      zakonczUmowe: rozw && konczy.zaznacz && konczy.id && /^\d{4}-\d{2}-\d{2}$/.test(konczy.data) ? { id: konczy.id, do: konczy.data } : null });
    setZapis(false);
    if (ok !== false) onAnuluj();
  };
  return (
    <form onSubmit={zapisz}>
      <PolaOdczytu propozycja={propozycja} w={w} setW={setW} />
      {zaMiesiac && (
        <label className="block text-xs text-gray-600 mt-3">{doWyplat ? "Za miesiąc — plik trafi do wypłaty za ten miesiąc" : "Za miesiąc — po nim dokument układa się na liście"}
          <input type="month" required={doWyplat} value={okres} onChange={(e) => setOkres(e.target.value)} className={POLE} style={{ ...BIALE, maxWidth: 220 }} />
        </label>
      )}
      {rozw && (rozw.kandydatki.length > 0 ? (
        <fieldset className="mt-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
          <legend className="text-xs font-semibold text-gray-500 uppercase tracking-wider px-1">Zakończenie umowy</legend>
          <label className="flex items-start gap-2 text-sm text-gray-900">
            <input type="checkbox" checked={konczy.zaznacz} onChange={(e) => setKonczy(p => ({ ...p, zaznacz: e.target.checked }))} className="w-4 h-4 mt-0.5" />
            <span>Zakończ umowę tym pismem — w panelu dostanie nową datę końca, więc nie będzie się nakładać z następną.</span>
          </label>
          <div className="grid sm:grid-cols-6 gap-2 mt-2">
            <label className="text-xs text-gray-600 sm:col-span-4">Która umowa
              <select value={konczy.id} onChange={(e) => setKonczy(p => ({ ...p, id: e.target.value }))} disabled={!konczy.zaznacz} className={POLE} style={BIALE}>
                {!konczy.id && <option value="">— wybierz —</option>}
                {rozw.kandydatki.map(u => <option key={u.id} value={u.id}>{nazwaUmowy(u)} ({okresUmowy(u)})</option>)}
              </select>
            </label>
            <label className="text-xs text-gray-600 sm:col-span-2">Ostatni dzień umowy
              <input type="date" value={konczy.data} onChange={(e) => setKonczy(p => ({ ...p, data: e.target.value }))} disabled={!konczy.zaznacz} className={POLE} style={BIALE} />
            </label>
          </div>
        </fieldset>
      ) : (
        <p className="text-sm text-gray-800 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 mt-3">Nie widzę w panelu umowy, którą to pismo kończy (żadna nie trwa po {rozw.koniec ? fmtData(rozw.koniec) : "dacie pisma"}). Zapiszę sam skan — jeśli umowa jest w panelu, popraw jej koniec w sekcji „Umowy”.</p>
      ))}
      {doWyplat && <p className="text-sm text-gray-800 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 mt-3">{rodzaj === "przelew" ? "Potwierdzenie przelewu" : "Rachunek"} nie zostaje w skanach — plik trafi do zakładki <b>Wypłaty i czas pracy</b>, do wiersza tego kierowcy za wybrany miesiąc{rodzaj === "przelew" ? ", jako potwierdzenie wypłaty." : ". Kwoty wpisujesz i zatwierdzasz tam."}</p>}
      <div className="flex justify-end gap-2 mt-4">
        <button type="button" onClick={onAnuluj} className="px-3 py-1.5 rounded-lg text-sm font-medium text-gray-700 bg-gray-200">Nie zapisuj</button>
        <button type="submit" disabled={zapis} className="px-4 py-1.5 rounded-lg text-sm font-semibold text-white disabled:opacity-60" style={CIEMNY}>{zapis ? "Zapisuję…" : doWyplat ? "Zapisz przy wypłacie" : "Zapisz dokument"}</button>
      </div>
    </form>
  );
}

/**
 * JEDNO MIEJSCE WGRYWANIA (user, 30.11.2026): wgrywasz dowolny plik, AI rozpoznaje, co to jest, i podpowiada,
 * gdzie ma trafić — skan z terminem albo umowa. Rodzaj da się poprawić ręcznie. Plik zapisuje się dopiero po
 * zatwierdzeniu; „Nie zapisuj” niczego nie zostawia. `pozycja`: { klucz, plik, stan: "czytam" | "gotowe" | "blad", dane?, blad? }.
 */
function OknoDokumentu({ k: otwarty, kierowcy, docs = [], pozycja, zostalo, onZapiszSkan, onZapiszUmowe, onRozdziel, onClose }) {
  const { pliki, stan, dane } = pozycja;
  const [rodzaj, setRodzaj] = useState(() => (stan === "gotowe" ? rodzajZRozpoznania(dane) : ""));
  // U KOGO zapisać: domyślnie kierowca, którego karta jest otwarta. Gdy dokument jest na inne nazwisko i pasuje
  // do dokładnie jednego kierowcy z kartoteki, podpowiadamy tamtego (user 30.11.2026 omyłkowo wgrywał dokument
  // Lukashchuka na karcie Tepera). Wybór widać w oknie i da się go zmienić; zapis i tak dopiero po zatwierdzeniu.
  const wlasciwy = stan === "gotowe" && czyTaOsoba(otwarty, dane) === false ? kierowcaZDokumentu(kierowcy, dane) : null;
  const [celId, setCelId] = useState(wlasciwy?.id || otwarty.id);
  const k = kierowcy.find(x => x.id === celId) || otwarty;
  const [bladPliku, setBladPliku] = useState("");
  const umowyKierowcy = useMemo(() => umowyZDokumentow(docs.filter(d => d.kierowcaId === k.id)), [docs, k.id]);
  useEffect(() => {
    const klawisz = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", klawisz);
    return () => window.removeEventListener("keydown", klawisz);
  }, [onClose]);
  const kilka = pliki.length > 1;
  const tytul = stan === "grupuje" ? `Nowe dokumenty: ${pliki.length} plików` : `Nowy dokument: ${pliki[0].name}${kilka ? ` + ${pliki.length - 1}` : ""}`;
  // Przód i tył to jeden dokument: przy zapisie zdjęcia są sklejane w jeden PDF (strona na zdjęcie).
  const plikDoZapisu = async () => {
    setBladPliku("");
    if (!kilka) return pliki[0];
    try { return await zlozPdfZeZdjec(pliki, pliki[0].name.replace(/\.[^.]+$/, "")); }
    catch (e) { console.error("składanie stron dokumentu", e); setBladPliku(e?.message || String(e)); return null; }
  };
  const zapiszSkan = async (wybor) => { const plik = await plikDoZapisu(); return plik ? onZapiszSkan(k, plik, wybor) : false; };
  const zapiszUmowe = async (id, f) => { const plik = await plikDoZapisu(); return plik ? onZapiszUmowe(k, null, f, plik) : false; };
  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: "rgba(0,0,0,0.35)" }}>
      <div role="dialog" aria-modal="true" aria-label={tytul} className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col" style={{ maxHeight: "92vh" }}>
        <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-100">
          <h3 className="flex-1 text-base font-bold text-gray-900 min-w-0 truncate">{tytul}</h3>
          {zostalo > 0 && <span className="text-xs text-gray-600 whitespace-nowrap">w kolejce jeszcze {zostalo}</span>}
          <button type="button" onClick={onClose} aria-label="Zamknij bez zapisu" className="w-8 h-8 rounded-lg bg-gray-100 text-gray-600 text-sm">✕</button>
        </div>
        <div className="p-5 overflow-y-auto">
          {stan === "grupuje" && <p className="text-sm text-gray-600" role="status">Rozpoznaję {pliki.length} plików i łączę strony tych samych dokumentów… to może potrwać pół minuty.</p>}
          {stan === "czytam" && <p className="text-sm text-gray-600" role="status">Rozpoznaję dokument… to trwa kilkanaście sekund.</p>}
          {stan === "blad" && <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-4">Nie udało się odczytać pliku: {pozycja.blad}. Wybierz rodzaj i wpisz dane ręcznie — plik i tak się zapisze.</p>}
          {(stan === "gotowe" || stan === "blad") && (
            <>
              {kilka && (
                <div className="mb-4 rounded-lg border px-3 py-2 text-sm" style={{ background: "#eff6ff", borderColor: "#bfdbfe", color: "#1e3a8a" }}>
                  <p><b>Połączono {pliki.length} strony w jeden dokument:</b> {pliki.map(p => p.name).join(", ")}. Zapiszą się jako jeden plik PDF.</p>
                  <button type="button" onClick={onRozdziel} className="mt-1 text-xs font-semibold underline underline-offset-2">To osobne dokumenty — rozdziel</button>
                </div>
              )}
              {wlasciwy && (
                <p role="alert" className="mb-4 rounded-lg border px-3 py-2 text-sm" style={{ background: "#fffbeb", borderColor: "#fde68a", color: "#78350f" }}>
                  Ten dokument jest na nazwisko <b>{`${dane.imie || ""} ${dane.nazwisko || ""}`.trim()}</b>, a otwarta jest karta kierowcy {nazwaKierowcy(otwarty)}. Zapisze się u kierowcy <b>{nazwaKierowcy(k)}</b> — zmień poniżej, jeśli ma być inaczej.
                </p>
              )}
              {kierowcy.length > 1 && (
                <label className="block text-xs text-gray-600 mb-4">Zapisz u kierowcy
                  <select value={celId} onChange={e => setCelId(e.target.value)} className={POLE}>
                    {[...kierowcy].sort((a, b) => nazwaKierowcy(a).localeCompare(nazwaKierowcy(b), "pl")).map(x => <option key={x.id} value={x.id}>{nazwaKierowcy(x)}{x.id === otwarty.id ? " (otwarta karta)" : ""}</option>)}
                  </select>
                </label>
              )}
              <label className="block text-xs text-gray-600 mb-4">{stan === "gotowe" ? "Rozpoznano jako — popraw, jeśli to coś innego" : "Co to za dokument"}
                <select value={rodzaj} onChange={e => setRodzaj(e.target.value)} className={POLE}>
                  {!rodzaj && <option value="">— wybierz —</option>}
                  {GRUPY_NOWEGO.map(g => <optgroup key={g} label={g}>{RODZAJE_NOWEGO.filter(r => r.grupa === g).map(r => <option key={r.id} value={r.id}>{r.label}</option>)}</optgroup>)}
                </select>
              </label>
              {bladPliku && <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-4">Nie zapisano: {bladPliku}. Możesz rozdzielić strony i zapisać je osobno.</p>}
              {rodzaj === RODZAJ_UMOWA && (
                <FormularzUmowy u={null} plikStaly={pliki[0]} poczatkowe={dane ? umowaZOdczytu(umowaZRozpoznania(dane)) : null} onZapisz={zapiszUmowe} onAnuluj={onClose} />
              )}
              {rodzaj && rodzaj !== RODZAJ_UMOWA && (
                <FormularzNowegoSkanu key={`${rodzaj}-${k.id}`} k={k} rodzaj={rodzaj} dane={dane || null} nazwaPliku={pliki[0].name} umowy={umowyKierowcy} onZapisz={zapiszSkan} onAnuluj={onClose} />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Fakt({ etykieta, children }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium" style={{ color: "#c7cbf5" }}>{etykieta}</div>
      <div className="text-sm font-semibold text-white break-words">{children || "—"}</div>
    </div>
  );
}

function KartaKierowcy({ k, docs, wszystkieDocs = [], auto, dzis, pozostali, wszyscy, onZapiszKierowce, onUstawTermin, onRozpoznaj, onRozpoznajWiele, onZapiszNowySkan, onEdytujDokument, onUsunDokument, onOryginal, onOtwarto, onOdczytaj, onZapiszOdczyt, onZapiszUmowe, onOdczytajUmowe, listy, uzytkownik, onZapiszListe, safeHref }) {
  const [edycja, setEdycja] = useState(false);
  const [odczyt, setOdczyt] = useState(null);
  // Umowy leżą w tej samej kolekcji co skany (rodzaj `umowa`), ale mają własną sekcję.
  const umowy = umowyZDokumentow(docs);
  const skany = docs.filter(d => d.kind !== KIND_UMOWA);
  // Odpowiedź AI wraca po kilkunastu sekundach — przyjmujemy ją tylko, gdy okno nadal dotyczy tego skanu.
  const czytaj = async (d) => {
    setOdczyt({ doc: d, stan: "czytam" });
    try {
      const dane = await onOdczytaj(d);
      setOdczyt(o => (o?.doc.id === d.id ? { doc: d, stan: "gotowe", propozycja: propozycjaZOdczytu(k, d, dane) } : o));
    } catch (e) {
      console.error("odczyt skanu kierowcy", e);
      setOdczyt(o => (o?.doc.id === d.id ? { doc: d, stan: "blad", blad: e?.message || String(e) } : o));
    }
  };
  // „Wgraj dokument”: kolejka DOKUMENTÓW do zatwierdzenia. Jeden plik = jeden dokument; przy kilku plikach naraz
  // AI samo łączy przód i tył tej samej karty w jeden dokument (user, 30.11.2026), a różne dokumenty zostawia
  // osobno. Każda pozycja ze stanem „czytam” albo „grupuje” ma odczyt już w toku — startuje on tu, w obsłudze
  // kliknięcia, nie w efekcie. Pozycja: { klucz, pliki: [File…], stan, dane?, blad? }.
  const [kolejka, setKolejka] = useState([]);
  const plikRef = useRef(null);
  const licznik = useRef(0);
  const nowyKlucz = () => `d${Date.now()}-${licznik.current++}`;
  const rozpoznaj = async (poz) => {
    try {
      const dane = await onRozpoznaj(k, poz.pliki[0]);
      setKolejka(l => l.map(x => (x.klucz === poz.klucz ? { ...x, stan: "gotowe", dane } : x)));
    } catch (e) {
      console.error("rozpoznanie dokumentu kierowcy", e);
      setKolejka(l => l.map(x => (x.klucz === poz.klucz ? { ...x, stan: "blad", blad: e?.message || String(e) } : x)));
    }
  };
  // Pojedyncze pliki: każdy jako osobna pozycja, odczyt rusza od razu.
  const osobno = (pliki) => { const nowe = pliki.map(plik => ({ klucz: nowyKlucz(), pliki: [plik], stan: "czytam" })); nowe.forEach(rozpoznaj); return nowe; };
  const pogrupuj = async (poz) => {
    let nowe;
    try {
      const odp = await onRozpoznajWiele(k, poz.pliki);
      nowe = dokumentyZGrupowania(odp, poz.pliki.length, i => czyZdjecie(poz.pliki[i])).flatMap(d => {
        const pliki = d.strony.map(i => poz.pliki[i]);
        return d.dane ? [{ klucz: nowyKlucz(), pliki, stan: "gotowe", dane: d.dane }] : osobno(pliki);   // bez danych → rozpoznaj pojedynczo
      });
    } catch (e) {
      console.error("grupowanie dokumentów kierowcy — czytam pliki pojedynczo", e);
      nowe = osobno(poz.pliki);
    }
    setKolejka(l => l.flatMap(x => (x.klucz === poz.klucz ? nowe : [x])));
  };
  const wybranoPliki = (e) => {
    const pliki = [...(e.target.files || [])];
    e.target.value = "";
    if (!pliki.length) return;
    // Do 10 plików naraz idzie jednym zapytaniem z grupowaniem; większa paczka — każdy plik osobno.
    if (pliki.length > 1 && pliki.length <= 10 && onRozpoznajWiele) {
      const poz = { klucz: nowyKlucz(), pliki, stan: "grupuje" };
      setKolejka(l => [...l, poz]);
      pogrupuj(poz);
    } else {
      const nowe = osobno(pliki);
      setKolejka(l => [...l, ...nowe]);
    }
  };
  const nastepnyPlik = () => setKolejka(l => l.slice(1));
  // „To osobne dokumenty”: strony z pierwszej pozycji wracają do kolejki jako pojedyncze pliki.
  const rozdziel = () => {
    const pierwsza = kolejka[0];
    if (!pierwsza || pierwsza.pliki.length < 2) return;
    const nowe = osobno(pierwsza.pliki);
    setKolejka(l => [...nowe, ...l.slice(1)]);
  };
  const terminy = terminyKierowcy(k, dzis);
  return (
    <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
      {kolejka[0] && (
        <OknoDokumentu key={`${kolejka[0].klucz}-${kolejka[0].stan}`} k={k} kierowcy={wszyscy} pozycja={kolejka[0]} zostalo={kolejka.length - 1}
          docs={wszystkieDocs} onZapiszSkan={onZapiszNowySkan} onZapiszUmowe={onZapiszUmowe} onRozdziel={rozdziel} onClose={nastepnyPlik} />
      )}
      {odczyt && <OknoOdczytu key={`${odczyt.doc.id}-${odczyt.stan}`} odczyt={odczyt} onZapisz={(d, zapis) => onZapiszOdczyt(k, d, zapis)} onPonow={czytaj} onClose={() => setOdczyt(null)} />}
      <header className="px-5 py-4" style={{ background: KOLOR.granat, borderBottom: `4px solid ${KOLOR.zolty}` }}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="flex-1 text-xl font-bold text-white">{nazwaKierowcy(k)}</h2>
          <ZnaczekStatusu status={k.status} />
          {onRozpoznaj && (
            <>
              <input ref={plikRef} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,application/pdf,image/*" onChange={wybranoPliki} className="sr-only" aria-label="Wybierz pliki dokumentów kierowcy" />
              <button type="button" onClick={() => plikRef.current?.click()} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold" style={{ background: KOLOR.zolty, color: "#1f2156" }}>
                <Ikona d={I.wgraj} /> Wgraj dokument
              </button>
            </>
          )}
          <button type="button" onClick={() => setEdycja(e => !e)} aria-expanded={edycja}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold" style={{ background: "#fff", color: KOLOR.granat }}>
            <Ikona d={I.olowek} /> {edycja ? "Zamknij edycję" : "Edytuj dane"}
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 mt-3">
          <Fakt etykieta="Auto">{auto?.plate}</Fakt>
          <Fakt etykieta="Obywatelstwo">{k.obywatelstwo}</Fakt>
          <Fakt etykieta="Forma współpracy">{FORMA_WSPOLPRACY[k.forma]?.label}</Fakt>
          <Fakt etykieta="Telefon">{k.telefon}</Fakt>
          <Fakt etykieta="Karta kierowcy">{k.nrKarty}</Fakt>
          <Fakt etykieta="Konto">{k.email}</Fakt>
        </div>
      </header>

      {edycja && (
        <div className="px-5 py-4" style={{ background: KOLOR.tlo, borderBottom: `1px solid ${KOLOR.ramka}` }}>
          <FormularzKierowcy k={k} pozostali={pozostali} onZapisz={onZapiszKierowce} onAnuluj={() => setEdycja(false)} />
        </div>
      )}

      <Sekcja tytul="Terminy dokumentów" licznik={terminy.length}>
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
          {terminy.map(t => <WierszTerminu key={t.id} t={t} moznaEdytowac onZapisz={(pole, wartosc) => onUstawTermin(k, pole, wartosc)} />)}
        </ul>
        {!k.cudzoziemiec && <p className="text-xs text-gray-500 mt-2">Dokumenty cudzoziemca (paszport, pobyt, oświadczenie, świadectwo kierowcy) pojawią się po zaznaczeniu „Cudzoziemiec” w danych kierowcy.</p>}
      </Sekcja>

      {onZapiszUmowe && (
        <SekcjaUmow k={k} umowy={umowy} dzis={dzis} onZapiszUmowe={onZapiszUmowe} onUsun={onUsunDokument} onOdczytajPlik={onOdczytajUmowe}
          onOryginal={onOryginal} onOtwarto={onOtwarto} safeHref={safeHref} />
      )}

      {onZapiszListe && <ListyKierowcy k={k} listy={listy} auto={auto} uzytkownik={uzytkownik} onZapisz={onZapiszListe} />}

      <Sekcja tytul="Skany dokumentów" licznik={skany.length}>
        <ListaSkanow docs={skany} onEdytuj={onEdytujDokument} onUsun={onUsunDokument} onOryginal={onOryginal} onOtwarto={onOtwarto} onOdczytaj={onOdczytaj ? czytaj : null} safeHref={safeHref} />
        <p className="text-xs text-gray-500 mt-2">Nowy dokument wgrywasz przyciskiem „Wgraj dokument” u góry karty — prawo jazdy, paszport, orzeczenie czy umowę. Możesz wybrać kilka zdjęć naraz: przód i tył tej samej karty aplikacja połączy w jeden dokument, różne dokumenty zostawi osobno. Rozpozna, co to jest, odczyta daty i pokaże je do sprawdzenia; zapisuje się dopiero po Twoim zatwierdzeniu. Skany widzi tylko administrator.</p>
      </Sekcja>
    </div>
  );
}

export default function KierowcyPanel({ kierowcy = [], docs = [], vehicles = [], isAdmin = false, dzis, onZapiszKierowce, onUstawTermin, onRozpoznaj, onRozpoznajWiele, onZapiszNowySkan, onEdytujDokument, onUsunDokument, onOryginal, onOtwarto, onOdczytaj, onZapiszOdczyt, onZapiszUmowe, onOdczytajUmowe, listy = {}, uzytkownik = "", onZapiszListe, safeHref }) {
  const teraz = useMemo(() => dzis ?? new Date().setHours(0, 0, 0, 0), [dzis]);
  const [zakonczeni, setZakonczeni] = useState(false);
  const [szukaj, setSzukaj] = useState("");
  const [wybrany, setWybrany] = useState(null);
  const [nowy, setNowy] = useState(false);
  const gora = useRef(null);

  const docsWg = useMemo(() => {
    const m = {};
    for (const d of docs) (m[d.kierowcaId] ||= []).push(d);
    return m;
  }, [docs]);
  const auta = useMemo(() => Object.fromEntries(kierowcy.map(k => [k.id, autoKierowcy(k, vehicles)?.plate || ""])), [kierowcy, vehicles]);
  const wszystkieTerminy = useMemo(() => terminyWszystkich(kierowcy, teraz), [kierowcy, teraz]);
  const liczniki = licznikiTerminow(wszystkieTerminy);
  // Uwagi do umów — tylko u admina (dyspozytor nie dostaje dokumentów, więc lista jest u niego pusta).
  const uwagiUmow = useMemo(() => (isAdmin ? Object.fromEntries(kierowcy.map(k => [k.id, ostrzezeniaUmow(k, umowyZDokumentow(docsWg[k.id] || []), teraz)])) : {}), [isAdmin, kierowcy, docsWg, teraz]);

  // ── Dyspozytor: sama lista terminów ──
  if (!isAdmin) {
    return (
      <div>
        <h1 className="text-xl font-bold text-gray-900 mb-1">Terminy kierowców</h1>
        <p className="text-sm text-gray-600 mb-4">Ważność dokumentów kierowców. Najpilniejsze na górze.</p>
        <Podsumowanie liczniki={liczniki} />
        <div className="bg-white rounded-2xl border border-gray-100 p-5">
          <TabelaTerminow lista={wszystkieTerminy} auta={auta} />
        </div>
      </div>
    );
  }

  const posortowani = [...kierowcy].sort((a, b) => nazwaKierowcy(a).localeCompare(nazwaKierowcy(b), "pl"));
  const ileZak = kierowcy.filter(k => k.status === "zakonczony").length;
  const fraza = szukaj.trim().toLowerCase();
  const widoczni = posortowani.filter(k => (k.status === "zakonczony") === zakonczeni)
    .filter(k => !fraza || `${nazwaKierowcy(k)} ${k.telefon || ""} ${k.email || ""} ${auta[k.id] || ""}`.toLowerCase().includes(fraza));
  const aktywny = nowy ? null : (widoczni.find(k => k.id === wybrany) || widoczni[0] || null);

  const pokazKierowce = (id) => {
    const k = kierowcy.find(x => x.id === id);
    if (!k) return;
    setNowy(false); setSzukaj(""); setZakonczeni(k.status === "zakonczony"); setWybrany(id);
    gora.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <h1 className="text-xl font-bold text-gray-900 flex-1">Kierowcy</h1>
        <button type="button" onClick={() => setNowy(true)} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-white" style={CIEMNY}>
          <Ikona d={I.plus} /> Dodaj kierowcę
        </button>
      </div>

      <div ref={gora} className="grid lg:grid-cols-[280px_minmax(0,1fr)] gap-4 items-start">
        <aside className="bg-white rounded-2xl border border-gray-100 p-3 lg:sticky lg:top-4">
          <input type="search" value={szukaj} onChange={e => setSzukaj(e.target.value)} placeholder="Szukaj: nazwisko, auto, telefon" aria-label="Szukaj kierowcy"
            className="w-full px-3 py-2 rounded-lg text-sm bg-gray-50 border border-gray-200 mb-2" />
          <div className="flex gap-1 mb-2" role="tablist">
            {[[false, `Aktualni (${kierowcy.length - ileZak})`], [true, `Zakończeni (${ileZak})`]].map(([z, opis]) => (
              <button key={String(z)} type="button" role="tab" aria-selected={zakonczeni === z} onClick={() => { setZakonczeni(z); setWybrany(null); setNowy(false); }}
                className="flex-1 px-2 py-1.5 rounded-lg text-xs font-medium" style={zakonczeni === z ? { background: "#111827", color: "#fff" } : { background: "#f3f4f6", color: "#374151" }}>{opis}</button>
            ))}
          </div>
          <ul className="space-y-1">
            {widoczni.map(k => {
              const t = terminyKierowcy(k, teraz);
              const um = uwagiUmow[k.id] || [];
              const kropka = t.some(x => x.stan === "po") || um.some(x => x.waga === "pilne") ? "#dc2626" : t.some(x => x.stan === "blisko" || x.stan === "brak") || um.length ? "#d97706" : "#16a34a";
              const wybr = aktywny?.id === k.id;
              return (
                <li key={k.id}>
                  <button type="button" onClick={() => { setNowy(false); setWybrany(k.id); }} aria-current={wybr ? "true" : undefined}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left" style={wybr ? { background: "#eff6ff", boxShadow: "inset 0 0 0 1.5px #2563eb" } : undefined}>
                    <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: kropka }} aria-hidden="true" />
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-semibold text-gray-900 truncate">{nazwaKierowcy(k)}</span>
                      <span className="block text-xs text-gray-600 truncate">{auta[k.id] || (k.status === "kandydat" ? "kandydat" : "bez auta")}</span>
                    </span>
                    <span className="text-xs text-gray-500">{(docsWg[k.id] || []).length || ""}</span>
                  </button>
                </li>
              );
            })}
            {widoczni.length === 0 && <li className="text-sm text-gray-500 px-3 py-4">{kierowcy.length ? "Brak kierowców na tej liście." : "Kartoteka jest pusta — dodaj pierwszego kierowcę."}</li>}
          </ul>
        </aside>

        {nowy ? (
          <div className="bg-white rounded-2xl border border-gray-100 p-5">
            <h2 className="text-base font-bold text-gray-900 mb-3">Nowy kierowca</h2>
            <FormularzKierowcy k={null} pozostali={kierowcy} onZapisz={onZapiszKierowce}
              onAnuluj={(id) => { setNowy(false); if (typeof id === "string") { setZakonczeni(false); setWybrany(id); } }} />
          </div>
        ) : aktywny ? (
          <KartaKierowcy key={aktywny.id} k={aktywny} docs={docsWg[aktywny.id] || []} wszystkieDocs={docs} auto={autoKierowcy(aktywny, vehicles)} dzis={teraz}
            pozostali={kierowcy.filter(x => x.id !== aktywny.id)} wszyscy={kierowcy}
            onZapiszKierowce={onZapiszKierowce} onUstawTermin={onUstawTermin} onRozpoznaj={onRozpoznaj} onRozpoznajWiele={onRozpoznajWiele} onZapiszNowySkan={onZapiszNowySkan}
            onEdytujDokument={onEdytujDokument} onUsunDokument={onUsunDokument} onOryginal={onOryginal} onOtwarto={onOtwarto}
            onOdczytaj={onOdczytaj} onZapiszOdczyt={onZapiszOdczyt} onZapiszUmowe={onZapiszUmowe} onOdczytajUmowe={onOdczytajUmowe}
            listy={listy[aktywny.id] || null} uzytkownik={uzytkownik} onZapiszListe={onZapiszListe} safeHref={safeHref} />
        ) : (
          <div className="bg-white rounded-2xl border border-gray-100 p-8 text-sm text-gray-500">Wybierz kierowcę z listy albo dodaj nowego.</div>
        )}
      </div>

      {kierowcy.some(k => (uwagiUmow[k.id] || []).length > 0) && (
        <div className="bg-white rounded-2xl border border-gray-100 mt-4 p-5">
          <h2 className="text-sm font-semibold text-gray-900 mb-1">Umowy — do załatwienia</h2>
          <p className="text-xs text-gray-500 mb-3">Widzi to tylko administrator.</p>
          <ul className="space-y-3">
            {posortowani.filter(k => (uwagiUmow[k.id] || []).length > 0).map(k => (
              <li key={k.id}>
                <button type="button" onClick={() => pokazKierowce(k.id)} className="text-sm font-semibold text-gray-900 underline decoration-gray-300 underline-offset-2 mb-1">{nazwaKierowcy(k)}</button>
                <Ostrzezenia lista={uwagiUmow[k.id]} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-gray-100 mt-4 p-5">
        <h2 className="text-sm font-semibold text-gray-900 mb-1">Terminy wszystkich kierowców</h2>
        <p className="text-xs text-gray-500 mb-3">Tę listę — i tylko ją — widzą dyspozytorzy.</p>
        <Podsumowanie liczniki={liczniki} />
        <TabelaTerminow lista={wszystkieTerminy} auta={auta} onWybierz={pokazKierowce} />
      </div>
    </div>
  );
}
