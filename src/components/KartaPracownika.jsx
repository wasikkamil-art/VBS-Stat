// Karta pracownika biura — podgląd dla admina: dane, umowy (zawarcie i zakończenie), dokumenty (XII.2026).
// Prezentacyjna: zapis i odczyt AI idą przez callbacki. Generowanie treści umów z wzorów firmy dojdzie
// po wgraniu wzorów przez usera — tu jest rejestr umów i wgrywanie podpisanych plików.
import { useMemo, useRef, useState } from "react";
import { KOLOR, fmtData, POLE, Znaczek, Ikona, I } from "./czesciKarty";
import { DZIAL, nazwaPracownika, inicjaly } from "../utils/pracownicy";
import { pustaUmowa, bladUmowy, nazwaUmowy, okresUmowy, stanUmowy, dniDoKonca, umowaZOdczytu } from "../utils/umowyKierowcy";
import {
  RODZAJE_UMOW_BIURA, SPOSOBY_ZAKONCZENIA, RODZAJE_DOKUMENTOW_PRACOWNIKA, RODZAJ_DOKUMENTU_PRACOWNIKA,
  umowyPracownika, dokumentyPracownika, bladZakonczenia, opisZakonczenia, ostrzezeniaPracownika,
} from "../utils/pracownicyDocs";

const BIALE = { background: "#fff" };
const UWAGA = {
  pilne: { background: "#fef2f2", borderColor: "#fecaca", color: "#991b1b" },
  uwaga: { background: "#fffbeb", borderColor: "#fde68a", color: "#78350f" },
  info: { background: "#eff6ff", borderColor: "#bfdbfe", color: "#1e3a8a" },
};
const ROLE = { admin: "administrator", dyspozytor: "dyspozytor", podglad: "podgląd", kierowca: "kierowca" };
const STAN = { trwa: ["obowiązuje", "#dcfce7", "#166534"], przyszla: ["jeszcze się nie zaczęła", "#dbeafe", "#1e40af"], zakonczona: ["zakończona", "#f3f4f6", "#374151"] };

function Okno({ tytul, onClose, onSubmit, stopka, children }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: "rgba(0,0,0,0.35)" }}>
      <form onSubmit={onSubmit} role="dialog" aria-label={tytul} className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col" style={{ maxHeight: "92vh" }}>
        <div className="flex items-center gap-3 px-5 py-4" style={{ background: KOLOR.granat, borderBottom: `4px solid ${KOLOR.zolty}`, borderRadius: "1rem 1rem 0 0" }}>
          <h3 className="flex-1 text-base font-bold text-white min-w-0 truncate">{tytul}</h3>
          <button type="button" onClick={onClose} aria-label="Zamknij" className="w-8 h-8 rounded-lg text-sm" style={{ background: "#fff", color: KOLOR.granat }}>✕</button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
        <div className="flex flex-wrap justify-end gap-2 px-5 py-4 border-t border-gray-100">{stopka}</div>
      </form>
    </div>
  );
}
const Przyciski = ({ onClose, zapis, etykieta }) => (<>
  <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg text-sm font-medium text-gray-700 bg-gray-100">Anuluj</button>
  <button type="submit" disabled={zapis} className="px-4 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-60" style={{ background: KOLOR.granat }}>{zapis ? "Zapisuję…" : etykieta}</button>
</>);

/** Nowa umowa albo edycja. Plik jest opcjonalny; po wybraniu pliku AI wypełnia pola (do sprawdzenia). */
function OknoUmowy({ p, u, onZapisz, onOdczytaj, onClose }) {
  const [f, setF] = useState(() => ({ ...pustaUmowa(), ...(u ? { rodzajUmowy: u.rodzajUmowy, number: u.number || "", issueDate: u.issueDate || "", od: u.od || "", do: u.do || "", stawka: u.stawka === "" || u.stawka == null ? "" : String(u.stawka).replace(".", ","), notes: u.notes || "" } : {}) }));
  const [plik, setPlik] = useState(null);
  const [stan, setStan] = useState({ zapis: false, czytam: false, blad: "", uwagi: [] });
  const ustaw = (pole) => (e) => setF(x => ({ ...x, [pole]: e.target.value }));
  const wybierz = async (e) => {
    const nowy = e.target.files?.[0]; e.target.value = "";
    if (!nowy) return;
    setPlik(nowy);
    if (!onOdczytaj) return;
    setStan(s => ({ ...s, czytam: true, uwagi: [], blad: "" }));
    try {
      const w = umowaZOdczytu(await onOdczytaj(p, nowy), f);
      setF(x => ({ ...x, ...w.pola, rodzajUmowy: RODZAJE_UMOW_BIURA.some(r => r.id === w.pola.rodzajUmowy) ? w.pola.rodzajUmowy : x.rodzajUmowy }));
      setStan(s => ({ ...s, czytam: false, uwagi: [...w.uwagi, ...(w.wykonawca ? [`W umowie jako wykonawca: ${w.wykonawca}.`] : []), "Sprawdź odczytane pola z dokumentem."] }));
    } catch (err) { console.error("umowa pracownika: odczyt AI", err); setStan(s => ({ ...s, czytam: false, uwagi: [`AI nie odczytało pliku (${err?.message || err}) — uzupełnij pola ręcznie. Plik zostanie zapisany.`] })); }
  };
  const zapisz = async (e) => {
    e.preventDefault();
    const b = bladUmowy(f);
    if (b) { setStan(s => ({ ...s, blad: b })); return; }
    setStan(s => ({ ...s, zapis: true, blad: "" }));
    const ok = await onZapisz(p, u?.id || null, f, plik);
    setStan(s => ({ ...s, zapis: false }));
    if (ok !== false) onClose();
  };
  const zlecenie = f.rodzajUmowy === "zlecenie";
  return (
    <Okno tytul={u ? "Edycja umowy" : `Nowa umowa — ${nazwaPracownika(p)}`} onClose={onClose} onSubmit={zapisz} stopka={<Przyciski onClose={onClose} zapis={stan.zapis || stan.czytam} etykieta="Zapisz umowę" />}>
      <label className="block text-xs text-gray-600 mb-3">Plik podpisanej umowy (PDF albo zdjęcie) — AI odczyta daty i rodzaj
        <input type="file" accept="application/pdf,image/*,.heic,.heif" onChange={wybierz} disabled={stan.czytam} className="block w-full mt-1 text-sm" />
        {stan.czytam && <span className="block mt-1 font-semibold" style={{ color: KOLOR.granat }}>AI czyta umowę…</span>}
        {plik && !stan.czytam && <span className="block mt-1 text-gray-800">Wybrano: {plik.name}</span>}
        {!plik && u?.fileName && <span className="block mt-1 text-gray-500">Obecny plik: {u.fileName} (nowy go zastąpi)</span>}
      </label>
      {stan.uwagi.map((x, i) => <p key={i} className="text-sm rounded-lg px-3 py-2 mb-2 border" style={UWAGA.info}>{x}</p>)}
      <div className="grid sm:grid-cols-6 gap-2">
        <label className="text-xs text-gray-600 sm:col-span-3">Rodzaj umowy
          <select value={f.rodzajUmowy} onChange={ustaw("rodzajUmowy")} className={POLE} style={BIALE}>{RODZAJE_UMOW_BIURA.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}</select>
        </label>
        <label className="text-xs text-gray-600 sm:col-span-3">Numer umowy<input type="text" value={f.number} onChange={ustaw("number")} className={POLE} style={BIALE} autoComplete="off" /></label>
        <label className="text-xs text-gray-600 sm:col-span-2">Data zawarcia<input type="date" value={f.issueDate} onChange={ustaw("issueDate")} className={POLE} style={BIALE} /></label>
        <label className="text-xs text-gray-600 sm:col-span-2">Obowiązuje od<input type="date" required value={f.od} onChange={ustaw("od")} className={POLE} style={BIALE} /></label>
        <label className="text-xs text-gray-600 sm:col-span-2">Do <span className="text-gray-500">(puste = czas nieokreślony)</span><input type="date" value={f.do} onChange={ustaw("do")} className={POLE} style={BIALE} /></label>
        {zlecenie && <label className="text-xs text-gray-600 sm:col-span-2">Stawka zł/h brutto<input type="text" inputMode="decimal" value={f.stawka} onChange={ustaw("stawka")} className={POLE} style={BIALE} autoComplete="off" /></label>}
        <label className={`text-xs text-gray-600 ${zlecenie ? "sm:col-span-4" : "sm:col-span-6"}`}>Uwagi<input type="text" value={f.notes} onChange={ustaw("notes")} className={POLE} style={BIALE} autoComplete="off" /></label>
      </div>
      {stan.blad && <p role="alert" className="mt-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{stan.blad}</p>}
    </Okno>
  );
}

/** Zakończenie umowy: sposób, ostatni dzień, opcjonalnie skan pisma. Wpisuje koniec w umowie. */
function OknoZakonczenia({ p, u, onZakoncz, onClose }) {
  const [f, setF] = useState({ sposob: "wypowiedzenie", data: u.do || "", dataPisma: "", uwagi: "" });
  const [plik, setPlik] = useState(null);
  const [stan, setStan] = useState({ zapis: false, blad: "" });
  const ustaw = (pole) => (e) => setF(x => ({ ...x, [pole]: e.target.value }));
  const zapisz = async (e) => {
    e.preventDefault();
    const b = bladZakonczenia(f, u);
    if (b) { setStan({ zapis: false, blad: b }); return; }
    setStan({ zapis: true, blad: "" });
    const ok = await onZakoncz(p, u, f, plik);
    setStan({ zapis: false, blad: "" });
    if (ok !== false) onClose();
  };
  return (
    <Okno tytul={`Zakończenie umowy — ${nazwaPracownika(p)}`} onClose={onClose} onSubmit={zapisz} stopka={<Przyciski onClose={onClose} zapis={stan.zapis} etykieta="Zapisz zakończenie" />}>
      <p className="text-sm rounded-lg px-3 py-2 mb-3" style={{ background: KOLOR.tlo, border: `1px solid ${KOLOR.ramka}`, color: "#1f2156" }}><b>{nazwaUmowy(u)}</b> · {okresUmowy(u)}</p>
      <div className="grid sm:grid-cols-6 gap-2">
        <label className="text-xs text-gray-600 sm:col-span-3">Sposób zakończenia
          <select value={f.sposob} onChange={ustaw("sposob")} className={POLE} style={BIALE}>{SPOSOBY_ZAKONCZENIA.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
        </label>
        <label className="text-xs text-gray-600 sm:col-span-3">Data pisma<input type="date" value={f.dataPisma} onChange={ustaw("dataPisma")} className={POLE} style={BIALE} /></label>
        <label className="text-xs text-gray-600 sm:col-span-3">Ostatni dzień obowiązywania umowy<input type="date" required value={f.data} onChange={ustaw("data")} className={POLE} style={BIALE} /></label>
        <label className="text-xs text-gray-600 sm:col-span-3">Uwagi<input type="text" value={f.uwagi} onChange={ustaw("uwagi")} className={POLE} style={BIALE} autoComplete="off" /></label>
        <label className="text-xs text-gray-600 sm:col-span-6">Skan podpisanego pisma (opcjonalnie)
          <input type="file" accept="application/pdf,image/*,.heic,.heif" onChange={e => setPlik(e.target.files?.[0] || null)} className="block w-full mt-1 text-sm" />
        </label>
      </div>
      <p className="text-xs text-gray-500 mt-3">Zapis wpisze koniec w umowie i — jeśli dodasz skan — zapisze pismo w dokumentach pracownika. Okres wypowiedzenia policz według umowy; aplikacja go nie wylicza.</p>
      {stan.blad && <p role="alert" className="mt-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{stan.blad}</p>}
    </Okno>
  );
}

function Fakt({ etykieta, children }) {
  return (<div><div className="text-xs" style={{ color: "#dfe1f7" }}>{etykieta}</div><div className="text-sm font-semibold text-white">{children || "—"}</div></div>);
}

export default function KartaPracownika({ p, docs = [], konto, dzis, onWroc, onEdytuj, onZapiszUmowe, onOdczytajUmowe, onZakoncz, onWgrajDokument, onUsunDokument, safeHref }) {
  const [okno, setOkno] = useState(null);         // { umowa: u | null } | { zakoncz: u }
  const [rodzaj, setRodzaj] = useState("inne");
  const [wgrywam, setWgrywam] = useState(false);
  const plikRef = useRef(null);
  const umowy = useMemo(() => umowyPracownika(docs, p.id), [docs, p.id]);
  const dokumenty = useMemo(() => dokumentyPracownika(docs, p.id), [docs, p.id]);
  const ostrzezenia = useMemo(() => ostrzezeniaPracownika(p, umowy, dzis), [p, umowy, dzis]);
  const link = (d) => (safeHref ? safeHref(d.fileUrl) : d.fileUrl);
  const wgraj = async (e) => {
    const pliki = [...(e.target.files || [])]; e.target.value = "";
    if (!pliki.length) return;
    setWgrywam(true);
    // `finally`, bo błąd przy jednym pliku zostawiał przycisk na wiecznym „Wgrywam…".
    try { for (const plik of pliki) await onWgrajDokument(p, plik, { kind: rodzaj }); }
    finally { setWgrywam(false); }
  };
  return (
    <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
      <header className="px-5 py-4" style={{ background: KOLOR.granat, borderBottom: `4px solid ${KOLOR.zolty}` }}>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={onWroc} className="px-3 py-1.5 rounded-lg text-sm font-semibold" style={{ background: "#fff", color: KOLOR.granat }}>← Lista pracowników</button>
          <span className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold flex-shrink-0" style={{ background: KOLOR.zolty, color: "#1f2156" }} aria-hidden="true">{inicjaly(p)}</span>
          <div className="flex-1 min-w-0">
            <h2 className="text-xl font-bold text-white">{nazwaPracownika(p)}</h2>
            <p className="text-xs" style={{ color: "#dfe1f7" }}>{[p.stanowisko, p.status === "zakonczony" && "współpraca zakończona"].filter(Boolean).join(" · ") || "pracownik biura"}</p>
          </div>
          <button type="button" onClick={() => onEdytuj(p)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold" style={{ background: "#fff", color: KOLOR.granat }}><Ikona d={I.olowek} /> Edytuj dane</button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3">
          <Fakt etykieta="Dział">{DZIAL[p.dzial]?.label || "Inne"}</Fakt>
          <Fakt etykieta="Telefon">{p.telefon}</Fakt>
          <Fakt etykieta="E-mail">{p.email}</Fakt>
          <Fakt etykieta="Dostęp do FleetStat">{konto ? `ma konto · ${ROLE[konto.role] || konto.role || "bez roli"}` : "bez konta"}</Fakt>
        </div>
      </header>

      <div className="p-5">
        {ostrzezenia.map((o, i) => <p key={i} className="text-sm rounded-lg px-3 py-2 mb-3 border" style={UWAGA[o.waga]}>{o.tekst}</p>)}

        <div className="flex flex-wrap items-center gap-3 mb-2">
          <h3 className="flex-1 text-sm font-bold" style={{ color: KOLOR.granat }}>Umowy ({umowy.length})</h3>
          <button type="button" onClick={() => setOkno({ umowa: null })} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold text-white" style={{ background: KOLOR.granat }}><Ikona d={I.plus} /> Dodaj umowę</button>
        </div>
        {umowy.length === 0 ? <p className="text-sm text-gray-600 mb-4">Brak umów. Dodaj pierwszą — z plikiem podpisanej umowy albo samymi datami.</p> : (
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100 mb-4">
            {umowy.map(u => {
              const stan = stanUmowy(u, dzis), [opis, tlo, kolor] = STAN[stan], dni = stan === "trwa" ? dniDoKonca(u, dzis) : null;
              return (
                <li key={u.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5" style={stan === "trwa" ? { background: KOLOR.tlo } : undefined}>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-gray-900">{nazwaUmowy(u)}</div>
                    <div className="text-xs text-gray-600">{[okresUmowy(u), u.rodzajUmowy === "zlecenie" && u.stawka && `${String(u.stawka).replace(".", ",")} zł/h`, opisZakonczenia(u), u.notes].filter(Boolean).join(" · ")}</div>
                  </div>
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-md whitespace-nowrap" style={{ background: tlo, color: kolor }}>{opis}</span>
                  {dni != null && dni <= 60 && <Znaczek dni={dni} />}
                  {u.fileUrl ? <a href={link(u)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-xs font-medium px-2 py-1.5 rounded-lg hover:bg-white" style={{ color: KOLOR.granat }}><Ikona d={I.oko} /> Otwórz</a> : <span className="text-xs text-gray-500 px-2">bez pliku</span>}
                  {stan !== "zakonczona" && !u.zakonczenie && <button type="button" onClick={() => setOkno({ zakoncz: u })} className="text-xs font-semibold px-2 py-1.5 rounded-lg" style={{ color: "#991b1b", border: "1px solid #fecaca", background: "#fff" }}>Zakończ umowę</button>}
                  <button type="button" onClick={() => setOkno({ umowa: u })} aria-label={`Edytuj: ${nazwaUmowy(u)}`} className="text-gray-500 hover:text-gray-900 p-1.5"><Ikona d={I.olowek} /></button>
                  <button type="button" onClick={() => onUsunDokument(u)} aria-label={`Usuń: ${nazwaUmowy(u)}`} className="text-gray-500 hover:text-red-700 p-1.5"><Ikona d={I.kosz} /></button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-xs rounded-lg px-3 py-2 mb-5 border" style={UWAGA.info}>Generowanie treści umowy, wypowiedzenia i porozumienia z wzorów firmy dojdzie po wgraniu wzorów. Dziś umowę zawierasz poza aplikacją i wgrywasz tu podpisany plik.</p>

        <div className="flex flex-wrap items-center gap-2 mb-2">
          <h3 className="flex-1 text-sm font-bold" style={{ color: KOLOR.granat }}>Dokumenty ({dokumenty.length})</h3>
          <select value={rodzaj} onChange={e => setRodzaj(e.target.value)} aria-label="Rodzaj wgrywanego dokumentu" className="px-2 py-1.5 rounded-lg text-sm bg-white border border-gray-200">
            {RODZAJE_DOKUMENTOW_PRACOWNIKA.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
          <input ref={plikRef} type="file" multiple accept="application/pdf,image/*,.heic,.heif,.doc,.docx" className="hidden" onChange={wgraj} />
          <button type="button" disabled={wgrywam} onClick={() => plikRef.current?.click()} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold disabled:opacity-60" style={{ background: KOLOR.zolty, color: "#1f2156" }}><Ikona d={I.wgraj} /> {wgrywam ? "Wgrywam…" : "Wgraj dokument"}</button>
        </div>
        {dokumenty.length === 0 ? <p className="text-sm text-gray-600">Brak dokumentów przy tej osobie.</p> : (
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
            {dokumenty.map(d => (
              <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
                <span style={{ color: KOLOR.granat }}><Ikona d={I.plik} /></span>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-gray-900 truncate">{d.label || d.fileName || "Dokument"}</div>
                  <div className="text-xs text-gray-600">{[RODZAJ_DOKUMENTU_PRACOWNIKA[d.kind]?.label || "Inny dokument", d.uploadedAt && `wgrano ${fmtData(d.uploadedAt.slice(0, 10))}`, d.notes].filter(Boolean).join(" · ")}</div>
                </div>
                {d.fileUrl && <a href={link(d)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-xs font-medium px-2 py-1.5 rounded-lg hover:bg-gray-100" style={{ color: KOLOR.granat }}><Ikona d={I.oko} /> Otwórz</a>}
                <button type="button" onClick={() => onUsunDokument(d)} aria-label={`Usuń: ${d.label || d.fileName}`} className="text-gray-500 hover:text-red-700 p-1.5"><Ikona d={I.kosz} /></button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {okno && "umowa" in okno && <OknoUmowy key={okno.umowa?.id || "nowa"} p={p} u={okno.umowa} onZapisz={onZapiszUmowe} onOdczytaj={onOdczytajUmowe} onClose={() => setOkno(null)} />}
      {okno?.zakoncz && <OknoZakonczenia key={okno.zakoncz.id} p={p} u={okno.zakoncz} onZakoncz={onZakoncz} onClose={() => setOkno(null)} />}
    </div>
  );
}
