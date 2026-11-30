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
import {
  BEZTERMINOWO, DOKUMENTY_KIEROWCY, RODZAJE_SKANOW, DOKUMENT, GRUPY_DOKUMENTOW, RODZAJ_INNE, STATUSY, STATUS,
  KRAJE, nazwaKierowcy, pustyKierowca, bladKierowcy, autoKierowcy, terminyKierowcy, terminyWszystkich, licznikiTerminow,
} from "../utils/kierowcy";
import { RODZAJE_BEZ_AI, czyCzytaAI, propozycjaZOdczytu, zapisZOdczytu } from "../utils/odczytKierowcy";
import {
  KIND_UMOWA, RODZAJE_UMOW, pustaUmowa, bladUmowy, nazwaUmowy, okresUmowy, stanUmowy, dniDoKonca,
  umowyZDokumentow, biezacaUmowa, ostrzezeniaUmow, umowaZOdczytu,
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
  const [f, setF] = useState({ label: d.label || "", kind: d.kind || RODZAJ_INNE.id, number: d.number || "", issueDate: d.issueDate || "", expiryDate: d.expiryDate || "", notes: d.notes || "" });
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
      <label className="text-xs text-gray-600 sm:col-span-6">Uwagi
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

/** Wgrywanie skanu: rodzaj + termin ważności + plik. Termin z pilnowanego dokumentu trafia do kartoteki. */
function WgrajSkan({ onDodaj, czytaAI }) {
  const [kind, setKind] = useState(DOKUMENTY_KIEROWCY[0].id);
  const [expiryDate, setExpiryDate] = useState("");
  const [number, setNumber] = useState("");
  const [wgrywam, setWgrywam] = useState(false);
  const plikRef = useRef(null);
  const maTermin = kind !== RODZAJ_INNE.id;
  const wybrano = async (e) => {
    const pliki = [...(e.target.files || [])];
    e.target.value = "";
    if (!pliki.length) return;
    setWgrywam(true);
    try {
      const wgrane = await onDodaj(pliki, { kind, label: DOKUMENT[kind]?.label || "", expiryDate: maTermin ? expiryDate : "", number: number.trim() });
      if (wgrane?.length) { setExpiryDate(""); setNumber(""); }
    } finally { setWgrywam(false); }
  };
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
      <div className="grid sm:grid-cols-6 gap-2 items-end">
        <label className="text-xs text-gray-600 sm:col-span-3">Rodzaj dokumentu
          <select value={kind} onChange={e => setKind(e.target.value)} className={POLE} style={BIALE}>
            {GRUPY_DOKUMENTOW.map(g => <optgroup key={g} label={g}>{RODZAJE_SKANOW.filter(r => r.grupa === g).map(r => <option key={r.id} value={r.id}>{r.label}</option>)}</optgroup>)}
          </select>
        </label>
        <label className="text-xs text-gray-600 sm:col-span-1">Ważny do
          <input type="date" value={expiryDate} disabled={!maTermin} onChange={e => setExpiryDate(e.target.value)} className={POLE} style={BIALE} />
        </label>
        <label className="text-xs text-gray-600 sm:col-span-2">Numer (opcjonalnie)
          <input type="text" value={number} onChange={e => setNumber(e.target.value)} className={POLE} style={BIALE} autoComplete="off" />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3 mt-3">
        <input ref={plikRef} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,application/pdf,image/*" onChange={wybrano} className="sr-only" aria-label="Wybierz pliki skanu" />
        <button type="button" disabled={wgrywam} onClick={() => plikRef.current?.click()} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-60" style={CIEMNY}>
          <Ikona d={I.wgraj} /> {wgrywam ? "Wgrywam…" : "Wgraj skan"}
        </button>
        <p className="flex-1 min-w-48 text-xs text-gray-500">
          {!maTermin ? "„Inny dokument” nie ma pilnowanego terminu."
            : !czytaAI ? "Data „Ważny do” ustawi termin tego dokumentu w kartotece."
            : RODZAJE_BEZ_AI.includes(kind) ? "Paszportu i dokumentu pobytowego aplikacja nie wysyła do odczytu — wpisz datę „Ważny do” ręcznie, ustawi termin w kartotece."
            : "Datę możesz zostawić pustą — aplikacja odczyta ją ze skanu i pokaże do sprawdzenia. Zapisuje się dopiero po Twoim „Zapisz”."}
          {" "}Skan dostaje znak wodny (logo VBS i data), czysty oryginał zostaje w pamięci.
        </p>
      </div>
    </div>
  );
}

function ListaSkanow({ docs, onEdytuj, onUsun, onOryginal, onOtwarto, onOdczytaj, safeHref }) {
  const [edytowany, setEdytowany] = useState(null);
  const wGrupach = GRUPY_DOKUMENTOW
    .map(g => [g, docs.filter(d => (DOKUMENT[d.kind]?.grupa || RODZAJ_INNE.grupa) === g).sort((a, b) => (b.uploadedAt || "").localeCompare(a.uploadedAt || ""))])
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
                <div className="flex items-center gap-3 px-3 py-2">
                  <span className="text-gray-400 flex-shrink-0"><Ikona d={I.plik} /></span>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-gray-900 truncate">{d.label}</div>
                    <div className="text-xs text-gray-500 truncate">
                      {[d.number && `nr ${d.number}`, d.issueDate && `z ${fmtData(d.issueDate)}`, d.expiryDate && `ważny do ${fmtData(d.expiryDate)}`, d.notes].filter(Boolean).join(" · ") || DOKUMENT[d.kind]?.label}
                    </div>
                  </div>
                  {d.fileUrl
                    ? <a href={safeHref ? safeHref(d.fileUrl) : "#"} target="_blank" rel="noopener noreferrer" onClick={() => onOtwarto?.(d)}
                        className="flex items-center gap-1 text-xs font-medium text-blue-700 px-2 py-1.5 rounded-lg hover:bg-blue-50" aria-label={`Otwórz: ${d.label}`}>
                        <Ikona d={I.oko} /> Otwórz
                      </a>
                    : <span className="text-xs text-gray-500 px-2">bez pliku</span>}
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

/**
 * Odczyt AI ze skanu — do zatwierdzenia. `odczyt`: { doc, stan: "czytam" | "gotowe" | "blad", propozycja?, blad? }.
 * Nic nie zapisuje się samo: admin poprawia daty, zaznacza terminy i dopiero „Zapisz” idzie do bazy.
 */
function OknoOdczytu({ odczyt, onZapisz, onPonow, onClose }) {
  const { doc: d, stan, propozycja } = odczyt;
  // Okno dostaje `key` ze stanu odczytu (patrz KartaKierowcy), więc każdy nowy odczyt zaczyna z czystym formularzem.
  const [w, setW] = useState(() => (stan === "gotowe" ? { opis: { ...propozycja.opis }, terminy: propozycja.terminy.map(t => ({ ...t })), nrKarty: propozycja.nrKarty ? { ...propozycja.nrKarty } : null } : null));
  const [zapis, setZapis] = useState(false);
  useEffect(() => {
    const klawisz = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", klawisz);
    return () => window.removeEventListener("keydown", klawisz);
  }, [onClose]);
  const opis = (pole) => (e) => setW(p => ({ ...p, opis: { ...p.opis, [pole]: e.target.value } }));
  const termin = (i, zmiana) => setW(p => ({ ...p, terminy: p.terminy.map((t, j) => (j === i ? { ...t, ...zmiana } : t)) }));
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
          {stan === "gotowe" && w && (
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
                          <input type="checkbox" checked={w.nrKarty.zaznacz} onChange={e => setW(p => ({ ...p, nrKarty: { ...p.nrKarty, zaznacz: e.target.checked } }))} className="w-4 h-4" />
                          Numer karty kierowcy: <b>{w.nrKarty.nowy}</b>
                        </label>
                        <p className="text-xs text-gray-500 mt-1 ml-6">{w.nrKarty.obecny ? `w kartotece: ${w.nrKarty.obecny}` : "w kartotece brak numeru"}</p>
                      </li>
                    )}
                  </ul>
                </fieldset>
              )}
              <p className="text-xs text-gray-500">Sprawdź daty ze skanem — odczyt bywa błędny przy pieczątkach i piśmie odręcznym. Do bazy idzie tylko to, co tu zatwierdzisz.</p>
            </div>
          )}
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
function FormularzUmowy({ u, onZapisz, onAnuluj, onOdczytajPlik, start }) {
  const [f, setF] = useState(() => ({ ...pustaUmowa(), ...(u ? { rodzajUmowy: u.rodzajUmowy, number: u.number || "", issueDate: u.issueDate || "", od: u.od || "", do: u.do || "", stawka: u.stawka === "" || u.stawka == null ? "" : String(u.stawka).replace(".", ","), notes: u.notes || "" } : {}) }));
  // `start` = plik wybrany przyciskiem „Wgraj umowę” razem z trwającym już odczytem AI (obietnica).
  const [plik, setPlik] = useState(start?.plik || null);
  const [odczyt, setOdczyt] = useState(start?.odczyt ? { stan: "czytam" } : null); // { stan: "czytam" | "gotowe" | "blad", uwagi?, wykonawca?, blad? }
  useEffect(() => {
    if (!start?.odczyt) return undefined;
    let aktualny = true;
    start.odczyt.then(
      (dane) => { if (!aktualny) return; const w = umowaZOdczytu(dane, pustaUmowa()); setF(w.pola); setOdczyt({ stan: "gotowe", uwagi: w.uwagi, wykonawca: w.wykonawca }); },
      (e) => { console.error("odczyt umowy kierowcy", e); if (aktualny) setOdczyt({ stan: "blad", blad: e?.message || String(e) }); },
    );
    return () => { aktualny = false; };
  }, [start]);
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
      {start?.plik && plik === start.plik
        ? <p className="sm:col-span-6 text-sm text-gray-800">Plik: <b>{plik.name}</b></p>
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
        <button type="submit" disabled={zapis || czytam} className="px-4 py-1.5 rounded-lg text-sm font-semibold text-white disabled:opacity-60" style={CIEMNY}>{zapis ? "Zapisuję…" : u ? "Zapisz umowę" : "Dodaj umowę"}</button>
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
  const [start, setStart] = useState(null);         // plik z przycisku „Wgraj umowę” + trwający odczyt AI
  const plikRef = useRef(null);
  // Główna droga (user, 30.11.2026: „umowy też musimy przez AI wczytywać”): wybierasz plik, AI czyta,
  // formularz otwiera się wypełniony. Odczyt startuje tu, w obsłudze kliknięcia.
  const wgrano = (e) => {
    const plik = e.target.files?.[0];
    e.target.value = "";
    if (!plik) return;
    setStart({ plik, odczyt: onOdczytajPlik && PLIK_DO_ODCZYTU.test(plik.name) ? onOdczytajPlik(k, plik) : null });
    setEdytowana("nowa");
  };
  const zamknij = () => { setEdytowana(null); setStart(null); };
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
      akcja={edytowana !== "nowa" && (
        <span className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => { setStart(null); setEdytowana("nowa"); }} className="text-xs font-medium text-gray-700 underline underline-offset-2">Wpisz ręcznie</button>
          <input ref={plikRef} type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,.doc,.docx,application/pdf,image/*" onChange={wgrano} className="sr-only" aria-label="Wybierz plik umowy" />
          <button type="button" onClick={() => plikRef.current?.click()} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white" style={CIEMNY}><Ikona d={I.wgraj} /> Wgraj umowę</button>
        </span>
      )}>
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
        <FormularzUmowy key={start?.plik ? `${start.plik.name}-${start.plik.lastModified}` : "reczna"} u={null} start={start} onZapisz={(id, f, plik) => onZapiszUmowe(k, id, f, plik)} onAnuluj={zamknij} onOdczytajPlik={onOdczytajPlik ? (plik) => onOdczytajPlik(k, plik) : null} />
      )}
      <p className="text-xs text-gray-500 mt-2">„Wgraj umowę” — aplikacja odczyta z pliku rodzaj, daty i stawkę i pokaże je do sprawdzenia; zapisuje się dopiero po Twoim „Dodaj umowę”. Umowy widzi tylko administrator.</p>
    </Sekcja>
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

function KartaKierowcy({ k, docs, auto, dzis, pozostali, onZapiszKierowce, onUstawTermin, onDodajDokumenty, onEdytujDokument, onUsunDokument, onOryginal, onOtwarto, onOdczytaj, onZapiszOdczyt, onZapiszUmowe, onOdczytajUmowe, safeHref }) {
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
  // Po wgraniu jednego skanu bez wpisanej daty odczyt startuje sam — po to jest AI.
  const dodaj = async (pliki, meta) => {
    const wgrane = await onDodajDokumenty(k, pliki, meta);
    if (onOdczytaj && wgrane?.length === 1 && !meta.expiryDate && czyCzytaAI(wgrane[0])) czytaj(wgrane[0]);
    return wgrane;
  };
  const terminy = terminyKierowcy(k, dzis);
  return (
    <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
      {odczyt && <OknoOdczytu key={`${odczyt.doc.id}-${odczyt.stan}`} odczyt={odczyt} onZapisz={(d, zapis) => onZapiszOdczyt(k, d, zapis)} onPonow={czytaj} onClose={() => setOdczyt(null)} />}
      <header className="px-5 py-4" style={{ background: KOLOR.granat, borderBottom: `4px solid ${KOLOR.zolty}` }}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="flex-1 text-xl font-bold text-white">{nazwaKierowcy(k)}</h2>
          <ZnaczekStatusu status={k.status} />
          <button type="button" onClick={() => setEdycja(e => !e)} aria-expanded={edycja}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold" style={{ background: "#fff", color: KOLOR.granat }}>
            <Ikona d={I.olowek} /> {edycja ? "Zamknij edycję" : "Edytuj dane"}
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-3">
          <Fakt etykieta="Auto">{auto?.plate}</Fakt>
          <Fakt etykieta="Obywatelstwo">{k.obywatelstwo}</Fakt>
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

      <Sekcja tytul="Skany dokumentów" licznik={skany.length}>
        <ListaSkanow docs={skany} onEdytuj={onEdytujDokument} onUsun={onUsunDokument} onOryginal={onOryginal} onOtwarto={onOtwarto} onOdczytaj={onOdczytaj ? czytaj : null} safeHref={safeHref} />
        <WgrajSkan onDodaj={dodaj} czytaAI={!!onOdczytaj} />
        <p className="text-xs text-gray-500 mt-2">Skany widzi tylko administrator. Dyspozytorzy widzą samą listę terminów.</p>
      </Sekcja>
    </div>
  );
}

export default function KierowcyPanel({ kierowcy = [], docs = [], vehicles = [], isAdmin = false, dzis, onZapiszKierowce, onUstawTermin, onDodajDokumenty, onEdytujDokument, onUsunDokument, onOryginal, onOtwarto, onOdczytaj, onZapiszOdczyt, onZapiszUmowe, onOdczytajUmowe, safeHref }) {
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
          <KartaKierowcy key={aktywny.id} k={aktywny} docs={docsWg[aktywny.id] || []} auto={autoKierowcy(aktywny, vehicles)} dzis={teraz}
            pozostali={kierowcy.filter(x => x.id !== aktywny.id)}
            onZapiszKierowce={onZapiszKierowce} onUstawTermin={onUstawTermin} onDodajDokumenty={onDodajDokumenty}
            onEdytujDokument={onEdytujDokument} onUsunDokument={onUsunDokument} onOryginal={onOryginal} onOtwarto={onOtwarto}
            onOdczytaj={onOdczytaj} onZapiszOdczyt={onZapiszOdczyt} onZapiszUmowe={onZapiszUmowe} onOdczytajUmowe={onOdczytajUmowe} safeHref={safeHref} />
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
