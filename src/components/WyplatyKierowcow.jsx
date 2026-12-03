// Wypłaty i czas pracy kierowców — zestawienie miesięczne (etap 6 panelu kierowców, XII.2026). TYLKO ADMIN.
//
// Wzór wskazał user: `Zestawienie_wynagrodzen_kierowcy_IX-X_2026.pdf`. Godziny z karty przychodzą same
// (pliki DDD → `raportMiesiaca`, ten sam potok co „Raport czasu pracy”), kwoty z rachunku wpisuje admin,
// a gotowość do świadczenia usług i godziny łącznie wylicza `wierszZestawienia`. Wydruk: strona zbiorcza
// (pozioma, z podpisami) + ewidencja dzienna z karty jako załącznik (pionowa, strona na kierowcę).
//
// Komponent jest prezentacyjny: `pobierz(email, odIso, doIso)` oddaje surowe segmenty `driverActivities`
// (w atrapie — dane z pliku), zapis idzie przez `onZapisz`.
import { useEffect, useMemo, useState } from "react";
import { POLE, KOLOR } from "./czesciKarty";
import { nazwaKierowcy, FORMA_WSPOLPRACY } from "../utils/kierowcy";
import { raportMiesiaca, zakresZapytania, listaMiesiecy } from "../utils/raportCzasuPracy";
import { przelewyWyplaty,
  ZLECENIODAWCA, nazwaMiesiaca, idWyplaty, fmtHM, fmtKwota, daneWyplaty, bladWyplaty, umowyWMiesiacu, umowaDoWyplaty, opisUmowy,
  wierszZestawienia, sumyZestawienia, wspolnaStawka, godzinyNaMinuty, bruttoZGodzin, propozycjaZRachunku,
} from "../utils/wyplatyKierowcow";
import { nazwaUmowy, okresUmowy } from "../utils/umowyKierowcy";
import { pobierzPdfZestawienia } from "../utils/wyplatyPdf";

const PIERWSZY_MIESIAC = "2026-09";
// Kolory VBS — te same co w „Kartoteka i terminy” (user, 1.12.2026): granat, żółta kreska, jasne tło.
const CIEMNY = { background: KOLOR.granat };
const NAGLOWEK_KARTY = { background: KOLOR.granat, borderBottom: `4px solid ${KOLOR.zolty}` };
const KARTA = "bg-white rounded-2xl border border-gray-100 overflow-hidden";
const BIALE = { background: "#fff" };
const naPole = (n) => (typeof n === "number" ? String(n).replace(".", ",") : "");
const hm = (min) => (min == null ? "—" : fmtHM(min));
const hmDnia = (min) => (min > 0 ? fmtHM(min) : "—");

function FormularzWyplaty({ wiersz, umowy, wyplata, onZapisz, onAnuluj }) {
  const [f, setF] = useState({ gotowosc: typeof wyplata?.gotowoscMin === "number" ? fmtHM(wyplata.gotowoscMin) : "", brutto: naPole(wyplata?.brutto), skladki: naPole(wyplata?.skladki), netto: naPole(wyplata?.netto), faktura: naPole(wyplata?.faktura), umowaId: wiersz.umowa?.id || "", uwagi: wyplata?.uwagi || "",
    rachunekUrl: wyplata?.rachunekUrl || "", rachunekPath: wyplata?.rachunekPath || "", rachunekNazwa: wyplata?.rachunekNazwa || "",
    przelewUrl: wyplata?.przelewUrl || "", przelewPath: wyplata?.przelewPath || "", przelewNazwa: wyplata?.przelewNazwa || "" });
  const [zapis, setZapis] = useState(false);
  const [blad, setBlad] = useState("");
  const ustaw = (pole) => (e) => setF(p => ({ ...p, [pole]: e.target.value }));
  const rodzaj = umowy.find(u => u.id === f.umowaId)?.rodzajUmowy || wiersz.rodzaj;
  const naFakture = rodzaj === "faktura", naEtacie = rodzaj === "etat";
  // Podgląd liczenia na żywo: godziny z karty + wpisana gotowość, razy stawka wybranej umowy.
  const stawka = (() => { const u = umowy.find(x => x.id === f.umowaId) || wiersz.umowa; return typeof u?.stawka === "number" && u.stawka > 0 ? u.stawka : null; })();
  const gotowosc = godzinyNaMinuty(f.gotowosc);
  const lacznie = wiersz.kartaMin != null ? wiersz.kartaMin + (gotowosc === "" ? 0 : gotowosc) : null;
  const zGodzin = stawka && lacznie != null ? bruttoZGodzin(lacznie, stawka) : null;
  const zapisz = async (e) => {
    e.preventDefault();
    const b = bladWyplaty(f, naFakture);
    setBlad(b);
    if (b) return;
    setZapis(true);
    // Znacznik dla zapisu: wybrana umowa inna niż domyślna (pierwsza w miesiącu) to świadoma decyzja,
    // więc wpis bez kwot NIE jest „pusty” i nie wolno go skasować.
    const ok = await onZapisz({ ...daneWyplaty(f), umowaInnaNizDomyslna: !!f.umowaId && f.umowaId !== (umowy[0]?.id || "") });
    setZapis(false);
    if (ok !== false) onAnuluj();
  };
  return (
    <form onSubmit={zapisz} className="grid sm:grid-cols-6 gap-2 p-3 rounded-xl border border-gray-200 bg-gray-50">
      {umowy.length > 1 && (
        <label className="text-xs text-gray-600 sm:col-span-6">Umowa, której dotyczy rachunek (w tym miesiącu obowiązują {umowy.length})
          <select value={f.umowaId} onChange={ustaw("umowaId")} className={POLE} style={BIALE}>
            {umowy.map(u => <option key={u.id} value={u.id}>{nazwaUmowy(u)} · {okresUmowy(u)}</option>)}
          </select>
        </label>
      )}
      {naFakture ? (
        <label className="text-xs text-gray-600 sm:col-span-2">Kwota faktury netto (zł)
          <input type="text" inputMode="decimal" value={f.faktura} onChange={ustaw("faktura")} className={POLE} style={BIALE} autoComplete="off" />
        </label>
      ) : naEtacie ? (
        <>
          <label className="text-xs text-gray-600 sm:col-span-2">Wynagrodzenie brutto (zł)
            <input type="text" inputMode="decimal" value={f.brutto} onChange={ustaw("brutto")} className={POLE} style={BIALE} autoComplete="off" />
          </label>
          <label className="text-xs text-gray-600 sm:col-span-2">Składki pracownika (zł)
            <input type="text" inputMode="decimal" value={f.skladki} onChange={ustaw("skladki")} className={POLE} style={BIALE} autoComplete="off" />
          </label>
          <label className="text-xs text-gray-600 sm:col-span-2">Do wypłaty netto (zł)
            <input type="text" inputMode="decimal" value={f.netto} onChange={ustaw("netto")} className={POLE} style={BIALE} autoComplete="off" />
          </label>
        </>
      ) : (
        <>
          <label className="text-xs text-gray-600 sm:col-span-3">Gotowość do świadczenia usług — godziny w miesiącu
            <input type="text" inputMode="decimal" value={f.gotowosc} onChange={ustaw("gotowosc")} className={POLE} style={BIALE} autoComplete="off" placeholder="np. 20:30 albo 20,5" />
          </label>
          <label className="text-xs text-gray-600 sm:col-span-3">Wynagrodzenie brutto (zł) — zostaw puste, policzy się samo
            <input type="text" inputMode="decimal" value={f.brutto} onChange={ustaw("brutto")} className={POLE} style={BIALE} autoComplete="off" placeholder={zGodzin != null ? `z godzin: ${fmtKwota(zGodzin)}` : "np. 4706,92"} />
          </label>
          <p className="sm:col-span-6 text-xs rounded-lg px-3 py-2 border border-gray-200 bg-white text-gray-800" aria-live="polite">
            {zGodzin != null
              ? <>Z godzin: karta <b>{fmtHM(wiersz.kartaMin)}</b> + gotowość <b>{fmtHM(gotowosc === "" ? 0 : gotowosc)}</b> = <b>{fmtHM(lacznie)}</b> × {fmtKwota(stawka)} zł = <b>{fmtKwota(zGodzin)} zł brutto</b>.{f.brutto.trim() !== "" && (f.gotowosc.trim() !== ""
                ? " Wpisane brutto zastąpi tę kwotę (korekta ręczna) — godziny zostaną bez zmian."
                : " Wpisane samo brutto, bez gotowości: gotowość i godziny łącznie wyliczą się wstecz z kwoty (brutto ÷ stawka).")}</>
              : !stawka ? "Przy umowie nie ma stawki za godzinę — brutto trzeba wpisać ręcznie." : "Nie ma godzin z karty — brutto trzeba wpisać ręcznie."}
          </p>
          <label className="text-xs text-gray-600 sm:col-span-3">w tym składki zleceniobiorcy (zł)
            <input type="text" inputMode="decimal" value={f.skladki} onChange={ustaw("skladki")} className={POLE} style={BIALE} autoComplete="off" />
          </label>
          <label className="text-xs text-gray-600 sm:col-span-3">Do wypłaty netto (zł)
            <input type="text" inputMode="decimal" value={f.netto} onChange={ustaw("netto")} className={POLE} style={BIALE} autoComplete="off" />
          </label>
        </>
      )}
      <label className={`text-xs text-gray-600 ${naFakture ? "sm:col-span-4" : "sm:col-span-6"}`}>Uwagi
        <input type="text" value={f.uwagi} onChange={ustaw("uwagi")} className={POLE} style={BIALE} />
      </label>
      {!naFakture && !naEtacie && <p className="sm:col-span-6 text-xs text-gray-500">Brutto to kwota razem ze składkami zleceniobiorcy. Składki i netto wpisujesz z rachunku — nie liczą się same. Puste pola i „Zapisz” usuwają wpis: zostaje samo brutto z godzin karty.</p>}
      {blad && <p role="alert" className="sm:col-span-6 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{blad}</p>}
      <div className="sm:col-span-6 flex justify-end gap-2">
        <button type="button" onClick={onAnuluj} className="px-3 py-1.5 rounded-lg text-sm font-medium text-gray-700 bg-gray-200">Anuluj</button>
        <button type="submit" disabled={zapis} className="px-4 py-1.5 rounded-lg text-sm font-semibold text-white disabled:opacity-60" style={CIEMNY}>{zapis ? "Zapisuję…" : "Zapisz"}</button>
      </div>
    </form>
  );
}

const MALE = "w-20 px-2 py-1 rounded-md text-sm text-right tabular-nums bg-white border border-gray-300";
const szkicZWyplaty = (wyplata) => ({
  gotowosc: typeof wyplata?.gotowoscMin === "number" ? fmtHM(wyplata.gotowoscMin) : "", brutto: naPole(wyplata?.brutto), skladki: naPole(wyplata?.skladki), netto: naPole(wyplata?.netto),
  rachunekUrl: wyplata?.rachunekUrl || "", rachunekPath: wyplata?.rachunekPath || "", rachunekNazwa: wyplata?.rachunekNazwa || "",
  przelewUrl: wyplata?.przelewUrl || "", przelewPath: wyplata?.przelewPath || "", przelewNazwa: wyplata?.przelewNazwa || "",
});

/**
 * Wiersz zlecenia z polami wprost w tabeli (user, 1.12.2026: „gotowość ręcznie, ale na głównej karcie, składki
 * też i wgraj rachunek też”). Pola są szkicem — do bazy idą po „Zapisz” (albo Enter). Łącznie i brutto
 * przeliczają się na żywo ze szkicu. Rachunek: plik + odczyt AI, który tylko PROPONUJE wartości pól.
 */
function WierszZlecenia({ w, miesiac, drukowany, onDruk, onZapisz, onRachunek, onUsunPrzelew, safeHref, wiecej, pod }) {
  const [f, setF] = useState(() => szkicZWyplaty(w.wyplata));
  const [stan, setStan] = useState({ zapis: false, czytam: false, blad: "", info: [] });
  const ustaw = (pole) => (e) => setF(p => ({ ...p, [pole]: e.target.value }));
  const pelne = (x) => daneWyplaty({ ...x, faktura: naPole(w.wyplata?.faktura), umowaId: w.wyplata?.umowaId || w.umowa?.id || "", uwagi: w.wyplata?.uwagi || "" });
  const dane = pelne(f);
  const zmienione = JSON.stringify(dane) !== JSON.stringify(pelne(szkicZWyplaty(w.wyplata)));
  // Podgląd na żywo: ten sam rachunek co po zapisie, tylko ze szkicu.
  const p = zmienione ? wierszZestawienia({ k: w.k, umowa: w.umowa, karta: w.raport ? w.raport.suma : null, wyplata: dane }) : w;
  const zapisz = async () => {
    const b = bladWyplaty(f, false);
    if (b) { setStan(x => ({ ...x, blad: b })); return; }
    setStan(x => ({ ...x, zapis: true, blad: "" }));
    const ok = await onZapisz(w.k, miesiac, dane);
    setStan(x => ({ ...x, zapis: false, info: ok === false ? x.info : [] }));
  };
  const enter = (e) => { if (e.key === "Enter") { e.preventDefault(); if (zmienione) zapisz(); } };
  const rachunek = async (e) => {
    const plik = e.target.files?.[0]; e.target.value = "";
    if (!plik || !onRachunek) return;
    setStan(x => ({ ...x, czytam: true, blad: "", info: [] }));
    try {
      const r = await onRachunek(w.k, miesiac, plik);
      const prop = r.odczyt ? propozycjaZRachunku(r.odczyt, { kartaMin: w.kartaMin, stawka: w.stawka }) : { pola: {}, uwagi: [`Plik wgrany, ale AI nie odczytało rachunku${r.blad ? ` (${r.blad})` : ""} — wpisz kwoty ręcznie.`] };
      setF(x => ({ ...x, ...r.plik,
        ...(prop.pola.skladki != null ? { skladki: naPole(prop.pola.skladki) } : {}), ...(prop.pola.netto != null ? { netto: naPole(prop.pola.netto) } : {}),
        ...(prop.pola.gotowoscMin != null ? { gotowosc: fmtHM(prop.pola.gotowoscMin) } : {}), ...(prop.pola.brutto != null ? { brutto: naPole(prop.pola.brutto) } : {}) }));
      setStan(x => ({ ...x, czytam: false, info: [...prop.uwagi, "Sprawdź pola i kliknij „Zapisz” — bez zapisu rachunek nie zostanie przy wypłacie."] }));
    } catch (err) { setStan(x => ({ ...x, czytam: false, blad: `Nie wgrano rachunku: ${err?.message || err}` })); }
  };
  const imie = nazwaKierowcy(w.k);
  const edycja = !!w.umowa;
  const url = f.rachunekUrl ? (safeHref ? safeHref(f.rachunekUrl) : f.rachunekUrl) : "";
  // Potwierdzenia przelewów — wgrywane z karty kierowcy („Wgraj dokument”), może być kilka w miesiącu.
  // Bierzemy je z zapisanej wypłaty (nie ze szkicu), więc nowy plik widać od razu.
  const przelewy = przelewyWyplaty(w.wyplata);
  return (
    <tbody className="border-t border-gray-100">
      <tr>
        <td className={TD}>
          <input type="checkbox" disabled={!w.umowa} checked={drukowany} onChange={onDruk}
            aria-label={`Na wydruk i do PDF: ${imie}`} title={w.umowa ? "Na wydruk i do PDF" : "Bez umowy w tym miesiącu — nie wchodzi na wydruk"} />
        </td>
        <td className={`${TD} font-semibold text-gray-900`}>{imie}</td>
        <td className={`${TD} text-gray-700`}>{w.umowa ? opisUmowy(w.umowa) : "—"}</td>
        <td className={NUM}>{hm(w.jazda)}</td><td className={NUM}>{hm(w.inna)}</td><td className={NUM}>{hm(w.dyspozycyjnosc)}</td><td className={`${NUM} font-semibold`}>{hm(w.kartaMin)}</td>
        <td className={NUM} style={edycja ? undefined : NAD_POLEM}>{edycja
          ? <input type="text" inputMode="decimal" value={f.gotowosc} onChange={ustaw("gotowosc")} onKeyDown={enter} className={MALE} autoComplete="off" aria-label={`Gotowość, godziny: ${imie}`}
              placeholder={p.gotowoscMin != null && f.gotowosc === "" ? fmtHM(p.gotowoscMin) : "0:00"} title="Godziny gotowości w miesiącu, np. 20:30 albo 20,5" />
          : hm(w.gotowoscMin)}</td>
        <td className={`${NUM} font-semibold`}>{hm(p.lacznieMin)}</td><td className={NUM}>{w.stawka ? fmtKwota(w.stawka) : "—"}</td>
        <td className={`${NUM} relative`} style={edycja ? undefined : NAD_POLEM}>{edycja
          ? <input type="text" inputMode="decimal" value={f.brutto} onChange={ustaw("brutto")} onKeyDown={enter} className={`${MALE} font-semibold`} autoComplete="off" aria-label={`Brutto — korekta ręczna: ${imie}`}
              placeholder={p.bruttoWyliczone != null ? fmtKwota(p.bruttoWyliczone) : "—"} title="Puste = liczy się samo z godzin i stawki. Wpisana kwota to korekta ręczna." />
          : fmtKwota(w.brutto)}{p.skorygowano && <span aria-hidden="true" className="absolute font-bold" style={{ right: 2, top: 6 }} title="Skorygowane ręcznie">*</span>}</td>
        <td className={NUM} style={edycja ? undefined : NAD_POLEM}>{edycja ? <input type="text" inputMode="decimal" value={f.skladki} onChange={ustaw("skladki")} onKeyDown={enter} className={MALE} autoComplete="off" aria-label={`Składki zleceniobiorcy: ${imie}`} /> : fmtKwota(w.skladki)}</td>
        <td className={NUM} style={edycja ? undefined : NAD_POLEM}>{edycja ? <input type="text" inputMode="decimal" value={f.netto} onChange={ustaw("netto")} onKeyDown={enter} className={MALE} autoComplete="off" aria-label={`Netto do wypłaty: ${imie}`} /> : fmtKwota(w.netto)}</td>
        <td className={TD}>
          {url && <a href={url} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-[#2e3192] underline underline-offset-2 mr-2" title={f.rachunekNazwa}>otwórz</a>}
          {przelewy.map((p, i) => (
            <span key={p.path} className="mr-2 whitespace-nowrap">
              <a href={safeHref ? safeHref(p.url) : p.url} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-[#166534] underline underline-offset-2" title={`Potwierdzenie przelewu: ${p.nazwa}`}>✓ przelew{przelewy.length > 1 ? ` ${i + 1}` : ""}</a>
              {edycja && onUsunPrzelew && <button type="button" onClick={() => onUsunPrzelew(w.k, miesiac, p)} className="ml-0.5 px-1 text-xs font-bold text-gray-500 hover:text-red-700" aria-label={`Usuń potwierdzenie przelewu ${p.nazwa}: ${imie}`} title="Usuń to potwierdzenie przelewu">×</button>}
            </span>
          ))}
          {edycja && onRachunek && (
            <label className="text-xs font-semibold text-gray-800 underline underline-offset-2" style={{ cursor: stan.czytam ? "wait" : "pointer" }}>
              {stan.czytam ? "AI czyta…" : url ? "zmień" : "wgraj rachunek"}
              <input type="file" accept="application/pdf,image/*,.heic,.heif" className="hidden" disabled={stan.czytam} onChange={rachunek} aria-label={`Wgraj rachunek: ${imie}`} />
            </label>
          )}
        </td>
        <td className={TD}>
          {zmienione
            ? <span className="flex items-center gap-2">
                <button type="button" onClick={zapisz} disabled={stan.zapis} className="px-3 py-1 rounded-md text-xs font-semibold text-white disabled:opacity-60" style={CIEMNY}>{stan.zapis ? "Zapisuję…" : "Zapisz"}</button>
                <button type="button" onClick={() => { setF(szkicZWyplaty(w.wyplata)); setStan({ zapis: false, czytam: false, blad: "", info: [] }); }} className="text-xs font-medium text-gray-700 underline">cofnij</button>
              </span>
            : wiecej}
        </td>
      </tr>
      {(stan.blad || stan.info.length > 0) && (
        <tr><td colSpan={15} className="pb-2">
          {stan.blad && <p role="alert" className="text-xs rounded-md px-2 py-1 border mb-1" style={{ background: "#fef2f2", borderColor: "#fecaca", color: "#991b1b" }}>{stan.blad}</p>}
          {stan.info.map((t, i) => <p key={i} className="text-xs rounded-md px-2 py-1 border mb-1" style={{ background: "#eff6ff", borderColor: "#bfdbfe", color: "#1e3a8a" }}>{t}</p>)}
        </td></tr>
      )}
      {w.bezUslug && !zmienione && <tr><td colSpan={15} className="pb-2 text-xs text-gray-600">Brak godzin na karcie i brak wypłaty — na wydruku: „nie świadczył usług — brak wynagrodzenia”.</td></tr>}
      {pod}
    </tbody>
  );
}

const TH_BAZA = "py-2 pr-3 text-xs font-semibold text-[#2e3192] uppercase tracking-wider whitespace-nowrap";
const TH = `${TH_BAZA} text-left`;
// Nagłówek kolumny liczbowej: do prawej, jak cyfry pod nim (wcześniej `text-left` i `text-right` stały obok siebie).
const TH_NUM = `${TH_BAZA} text-right`;
// Kolumna z polem do wpisywania: cyfry w polu są odsunięte od krawędzi o wnętrze pola (8 px + ramka),
// więc nagłówek dostaje to samo odsunięcie — tekst nagłówka kończy się dokładnie nad cyframi.
const NAD_POLEM = { paddingRight: "calc(0.75rem + 9px)" };
const TD = "py-2 pr-3 whitespace-nowrap";
const NUM = `${TD} text-right tabular-nums`;

export default function WyplatyKierowcow({ kierowcy = [], docs = [], wyplaty = [], pobierz, onZapisz, onRachunek, onUsunPrzelew, onPobranoPdf, safeHref, teraz }) {
  const now = useMemo(() => teraz || new Date(), [teraz]);
  const miesiace = useMemo(() => listaMiesiecy(PIERWSZY_MIESIAC, now), [now]);
  // Wypłaty rozlicza się po zamknięciu miesiąca, więc startujemy od poprzedniego.
  const [miesiac, setMiesiac] = useState(() => miesiace[1] || miesiace[0]);
  const [godziny, setGodziny] = useState({});   // { "RRRR-MM": { kierowcaId: raport | null } }
  const [edytowany, setEdytowany] = useState(null);
  // Kierowcy odznaczeni z wydruku i PDF (user, 1.12.2026: „musimy mieć opcję, co generujemy — wybór kierowców”).
  const [pominieci, setPominieci] = useState([]);
  const przelaczDruk = (id) => setPominieci(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));
  const [rok, mies] = miesiac.split("-").map(Number);

  // Godziny z karty dla wybranego miesiąca: raz na miesiąc, wynik zostaje w pamięci komponentu.
  useEffect(() => {
    if (godziny[miesiac] || !pobierz) return undefined;
    let aktualny = true;
    const { odIso, doIso } = zakresZapytania(rok, mies);
    Promise.all(kierowcy.map(async (k) => {
      if (!k.email) return [k.id, null];
      try { return [k.id, raportMiesiaca(await pobierz(k.email, odIso, doIso), rok, mies, now)]; }
      catch (e) { console.error("wypłaty: godziny z karty", k.id, e); return [k.id, { blad: e?.message || String(e) }]; }
    })).then(pary => { if (aktualny) setGodziny(g => ({ ...g, [miesiac]: Object.fromEntries(pary) })); });
    return () => { aktualny = false; };
  }, [miesiac, rok, mies, kierowcy, pobierz, now, godziny]);

  const zaladowane = godziny[miesiac];
  const wiersze = useMemo(() => {
    if (!zaladowane) return [];
    return [...kierowcy].sort((a, b) => nazwaKierowcy(a).localeCompare(nazwaKierowcy(b), "pl")).map(k => {
      const umowy = umowyWMiesiacu(docs, k.id, miesiac);
      const wyplata = wyplaty.find(w => w.id === idWyplaty(k.id, miesiac)) || null;
      const raport = zaladowane[k.id];
      const karta = raport && !raport.blad ? raport.suma : null;
      const w = wierszZestawienia({ k, umowa: umowaDoWyplaty(umowy, wyplata), karta, wyplata });
      return { ...w, k, umowy, wyplata, raport: raport && !raport.blad ? raport : null, bladGodzin: raport?.blad || (!k.email ? "kierowca nie ma e-maila konta — nie da się dopasować karty" : "") };
    }).filter(w => w.umowy.length || w.wyplata || (w.kartaMin || 0) > 0);
  }, [zaladowane, kierowcy, docs, wyplaty, miesiac]);

  const zlecenia = wiersze.filter(w => !w.naFakture && !w.naEtacie), faktury = wiersze.filter(w => w.naFakture), etaty = wiersze.filter(w => w.naEtacie);
  // W kolumnie „Umowa”: umowa z panelu, a gdy jej nie ma — forma współpracy zaznaczona w kartotece.
  const opisWiersza = (w) => (w.umowa ? opisUmowy(w.umowa) : w.rodzaj ? `${FORMA_WSPOLPRACY[w.rodzaj].label} — z kartoteki` : "—");
  const sumy = sumyZestawienia(zlecenia);
  const zUmowa = zlecenia.filter(w => w.umowa);
  const doDruku = zUmowa.filter(w => !pominieci.includes(w.kierowcaId));
  // Wydruk i PDF mają własne sumy i stawkę — tylko z zaznaczonych kierowców.
  const sumyDruku = sumyZestawienia(doDruku);
  const stawka = wspolnaStawka(doDruku);
  const korektaWDruku = doDruku.some(w => w.skorygowano);
  const zalaczniki = doDruku.filter(w => w.raport && !w.bezUslug);

  // PDF do wysłania (user, 30.11.2026) — ten sam układ co wydruk; powstaje w przeglądarce, nic nie idzie na serwer.
  const [pdf, setPdf] = useState({ stan: "" });
  const pobierzPdf = async () => {
    setPdf({ stan: "tworze" });
    try {
      let logo = null;
      try {
        const obraz = await (await fetch("/app-fleetstat.png")).blob();
        logo = await new Promise((ok, zle) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = zle; r.readAsDataURL(obraz); });
      } catch (e) { console.warn("zestawienie PDF: bez logo", e); }
      await pobierzPdfZestawienia({ miesiac, wiersze: doDruku, sumy: sumyDruku, stawka, sporzadzono: now.toLocaleDateString("pl-PL"), logo });
      onPobranoPdf?.(miesiac);
      setPdf({ stan: "" });
    } catch (e) {
      console.error("zestawienie PDF", e);
      setPdf({ stan: "blad", blad: e?.message || String(e) });
    }
  };

  const drukuj = () => {
    const src = document.getElementById("zestawienie-wyplat-print");
    if (!src) return;
    const holder = document.createElement("div");
    holder.id = "zestawienie-wyplat-portal"; holder.innerHTML = src.innerHTML;
    document.body.appendChild(holder); document.body.classList.add("zestawienie-wyplat-printing");
    const sprzatnij = () => { document.body.classList.remove("zestawienie-wyplat-printing"); holder.remove(); window.removeEventListener("afterprint", sprzatnij); };
    window.addEventListener("afterprint", sprzatnij);
    const obrazy = [...holder.querySelectorAll("img")];
    const gotowy = (i) => (i.complete ? Promise.resolve() : new Promise(r => { i.addEventListener("load", r, { once: true }); i.addEventListener("error", r, { once: true }); }));
    Promise.race([Promise.all(obrazy.map(gotowy)), new Promise(r => setTimeout(r, 1500))]).then(() => { try { window.print(); } finally { setTimeout(sprzatnij, 500); } });
  };

  const formularz = (w) => edytowany === w.kierowcaId && (
    <tr><td colSpan={15} className="pb-3">
      <FormularzWyplaty wiersz={w} umowy={w.umowy} wyplata={w.wyplata} onZapisz={(dane) => onZapisz(w.k, miesiac, dane)} onAnuluj={() => setEdytowany(null)} />
    </td></tr>
  );
  // Ostatni dzień miesiąca z zapisem pracy na karcie — informacja, nie alarm (patrz `wierszZestawienia`).
  const ostatniZapis = (w) => { const d = w.raport ? [...w.raport.dni].reverse().find(x => x.razem > 0) : null; return d ? `${String(d.dzienMies).padStart(2, "0")}.${String(mies).padStart(2, "0")}` : ""; };
  const uwagi = (w) => (w.ostrzezenia.length > 0 || w.bladGodzin || ostatniZapis(w)) && (
    <tr><td colSpan={15} className="pb-2">
      {ostatniZapis(w) && <p className="text-xs text-gray-500 mb-1">Dni z pracą na karcie: {w.raport.suma.dniPracy} · ostatni zapis pracy w tym miesiącu: {ostatniZapis(w)}</p>}
      <ul className="space-y-1">
        {w.bladGodzin && <li className="text-xs rounded-md px-2 py-1 border" style={{ background: "#fffbeb", borderColor: "#fde68a", color: "#78350f" }}>Godzin z karty nie ma: {w.bladGodzin}.</li>}
        {w.ostrzezenia.map((o, i) => <li key={i} className="text-xs rounded-md px-2 py-1 border" style={o.waga === "pilne" ? { background: "#fef2f2", borderColor: "#fecaca", color: "#991b1b" } : { background: "#fffbeb", borderColor: "#fde68a", color: "#78350f" }}>{o.tekst}</li>)}
      </ul>
    </td></tr>
  );
  const przycisk = (w) => (
    <button type="button" onClick={() => setEdytowany(e => (e === w.kierowcaId ? null : w.kierowcaId))} aria-expanded={edytowany === w.kierowcaId}
      className="text-xs font-semibold text-[#2e3192] underline underline-offset-2" aria-label={`${w.wpisano ? "Zmień" : "Wpisz"} wypłatę: ${nazwaKierowcy(w.k)}`}>{w.naFakture ? (w.wpisano ? "zmień" : "wpisz fakturę") : w.naEtacie ? (w.wpisano ? "zmień" : "wpisz wypłatę") : "uwagi / umowa"}</button>
  );

  return (
    <div>
      <style>{`
        #zestawienie-wyplat-portal { display: none; }
        @media print {
          @page { size: A4 portrait; margin: 10mm; }
          @page zbiorcza { size: A4 landscape; margin: 8mm; }
          html, body { height: auto !important; overflow: visible !important; background: #fff !important; }
          body.zestawienie-wyplat-printing > *:not(#zestawienie-wyplat-portal) { display: none !important; }
          body.zestawienie-wyplat-printing #zestawienie-wyplat-portal { display: block !important; }
          #zestawienie-wyplat-portal, #zestawienie-wyplat-portal * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
          .zw-zbiorcza { page: zbiorcza; }
          .zw-zalacznik { break-before: page; }
        }
        .zw-doc { font-family: Arial, Helvetica, sans-serif; color: #0f172a; font-size: 10px; }
        .zw-doc h1 { font-size: 17px; font-weight: 700; margin: 0; }
        .zw-doc .zw-pod { color: #475569; font-size: 10.5px; margin-top: 2px; }
        .zw-doc table { width: 100%; border-collapse: collapse; margin-top: 10px; }
        .zw-doc th { background: #0f172a; color: #fff; font-weight: 600; padding: 5px 5px; text-align: right; font-size: 9px; line-height: 1.2; vertical-align: bottom; }
        .zw-doc th.l, .zw-doc td.l { text-align: left; }
        .zw-doc td { border-bottom: 1px solid #cbd5e1; padding: 4px 5px; text-align: right; white-space: nowrap; }
        .zw-doc tr.zw-suma td { font-weight: 700; border-top: 2px solid #0f172a; border-bottom: none; }
        .zw-doc .zw-przypisy { margin-top: 10px; color: #334155; font-size: 9px; line-height: 1.45; }
        .zw-doc .zw-podpisy { display: grid; grid-template-columns: 1fr 1fr; gap: 60px; margin-top: 34px; break-inside: avoid; }
        .zw-doc .zw-podpisy div { border-top: 1px solid #0f172a; padding-top: 4px; }
        .zw-zalacznik td, .zw-zalacznik th { padding: 3px 6px; }
      `}</style>

      <div className="flex flex-wrap items-center gap-3 mb-4">
        <h1 className="text-xl font-bold flex-1" style={{ color: KOLOR.granat }}>Wypłaty i czas pracy</h1>
        <label className="text-xs text-gray-600">Miesiąc
          <select value={miesiac} onChange={e => { setMiesiac(e.target.value); setEdytowany(null); }} className="block mt-1 px-3 py-2 rounded-lg text-sm bg-white border border-gray-200">
            {miesiace.map(m => <option key={m} value={m}>{nazwaMiesiaca(m)}</option>)}
          </select>
        </label>
        <button type="button" onClick={drukuj} disabled={!doDruku.length} className="self-end px-4 py-2 rounded-lg text-sm font-semibold bg-white disabled:opacity-50" style={{ color: KOLOR.granat, border: `1.5px solid ${KOLOR.granat}` }}>Drukuj zestawienie{zUmowa.length > 0 && ` (${doDruku.length} z ${zUmowa.length})`}</button>
        <button type="button" onClick={pobierzPdf} disabled={!doDruku.length || pdf.stan === "tworze"} className="self-end px-4 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-50" style={CIEMNY}>{pdf.stan === "tworze" ? "Tworzę PDF…" : `Pobierz PDF${zUmowa.length > 0 ? ` (${doDruku.length} z ${zUmowa.length})` : ""}`}</button>
      </div>
      {pdf.stan === "blad" && <p role="alert" className="mb-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">Nie udało się utworzyć PDF: {pdf.blad}. Możesz użyć „Drukuj zestawienie” i w oknie druku wybrać „Zapisz jako PDF”.</p>}

      {!zaladowane ? (
        <div className="bg-white rounded-2xl border border-gray-100 p-8 text-sm text-gray-600" role="status">Pobieram godziny z kart kierowców za {nazwaMiesiaca(miesiac)}…</div>
      ) : (
        <>
          <div className={KARTA}>
            <header className="px-5 py-3" style={NAGLOWEK_KARTY}>
              <h2 className="text-sm font-bold text-white">Umowy zlecenia — {nazwaMiesiaca(miesiac)}</h2>
              <p className="text-xs mt-0.5" style={{ color: "#dfe1f7" }}>Godziny z karty wchodzą same z plików DDD. Brutto liczy się samo: (godziny z karty + gotowość) × stawka z umowy. Gotowość, składki i netto wpisujesz wprost w wierszu i klikasz „Zapisz”; wpisane brutto to korekta ręczna. „Wgraj rachunek” zapisuje plik, a AI proponuje z niego wartości. Pole „Druk” wybiera, kto trafi na wydruk i do PDF.</p>
            </header>
            <div className="p-5">
            {zlecenia.length === 0 ? <p className="text-sm text-gray-500">W tym miesiącu nie ma kierowcy z umową zlecenia, wypłatą ani godzinami na karcie.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr>
                    <th className={TH}>Druk</th><th className={TH}>Kierowca</th><th className={TH}>Umowa</th>
                    <th className={TH_NUM}>Jazda</th><th className={TH_NUM}>Inna praca</th><th className={TH_NUM}>Dyspoz.</th><th className={TH_NUM}>Z karty</th>
                    <th className={TH_NUM} style={NAD_POLEM}>Gotowość</th><th className={TH_NUM}>Łącznie</th><th className={TH_NUM}>Stawka</th>
                    <th className={TH_NUM} style={NAD_POLEM}>Brutto</th><th className={TH_NUM} style={NAD_POLEM}>Składki</th><th className={TH_NUM} style={NAD_POLEM}>Netto</th><th className={TH}>Rachunek</th><th className={TH}><span className="sr-only">Akcja</span></th>
                  </tr></thead>
                  {zlecenia.map(w => (
                    <WierszZlecenia key={`${w.kierowcaId}|${miesiac}|${w.wyplata?.updatedAt || ""}`} w={w} miesiac={miesiac}
                      drukowany={!!w.umowa && !pominieci.includes(w.kierowcaId)} onDruk={() => przelaczDruk(w.kierowcaId)}
                      onZapisz={onZapisz} onRachunek={onRachunek} onUsunPrzelew={onUsunPrzelew} safeHref={safeHref} wiecej={przycisk(w)} pod={<>{uwagi(w)}{formularz(w)}</>} />
                  ))}
                  <tfoot><tr className="border-t-2 font-bold" style={{ borderColor: KOLOR.granat, background: KOLOR.tlo, color: KOLOR.granat }}>
                    <td className={`${TD} pl-2`} colSpan={3}>Razem</td>
                    <td className={NUM}>{fmtHM(sumy.jazda)}</td><td className={NUM}>{fmtHM(sumy.inna)}</td><td className={NUM}>{fmtHM(sumy.dyspozycyjnosc)}</td><td className={NUM}>{fmtHM(sumy.kartaMin)}</td>
                    <td className={NUM} style={NAD_POLEM}>{fmtHM(sumy.gotowoscMin)}</td><td className={NUM}>{fmtHM(sumy.lacznieMin)}</td><td className={NUM} />
                    <td className={NUM} style={NAD_POLEM}>{fmtKwota(sumy.brutto)}</td><td className={NUM} style={NAD_POLEM}>{fmtKwota(sumy.skladki)}</td><td className={NUM} style={NAD_POLEM}>{fmtKwota(sumy.netto)}</td><td /><td />
                  </tr></tfoot>
                </table>
              </div>
            )}
            </div>
          </div>

          {faktury.length > 0 && (
            <div className={`${KARTA} mt-4`}>
              <header className="px-5 py-3" style={NAGLOWEK_KARTY}>
                <h2 className="text-sm font-bold text-white">Kontrakt B2B (faktura) — {nazwaMiesiaca(miesiac)}</h2>
                <p className="text-xs mt-0.5" style={{ color: "#dfe1f7" }}>Bez stawki godzinowej i gotowości. Te wiersze nie wchodzą na wydruk zestawienia zleceń.</p>
              </header>
              <div className="p-5">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr>
                    <th className={TH}>Kierowca</th><th className={TH}>Umowa</th>
                    <th className={TH_NUM}>Jazda</th><th className={TH_NUM}>Inna praca</th><th className={TH_NUM}>Dyspoz.</th><th className={TH_NUM}>Z karty</th>
                    <th className={TH_NUM}>Faktura netto</th><th className={TH}><span className="sr-only">Akcja</span></th>
                  </tr></thead>
                  {faktury.map(w => (
                    <tbody key={w.kierowcaId} className="border-t border-gray-100">
                      <tr>
                        <td className={`${TD} font-semibold text-gray-900`}>{nazwaKierowcy(w.k)}</td>
                        <td className={`${TD} text-gray-700`}>{opisWiersza(w)}</td>
                        <td className={NUM}>{hm(w.jazda)}</td><td className={NUM}>{hm(w.inna)}</td><td className={NUM}>{hm(w.dyspozycyjnosc)}</td><td className={`${NUM} font-semibold`}>{hm(w.kartaMin)}</td>
                        <td className={`${NUM} font-semibold`}>{fmtKwota(w.faktura)}</td><td className={TD}>{przycisk(w)}</td>
                      </tr>
                      {uwagi(w)}
                      {formularz(w)}
                    </tbody>
                  ))}
                </table>
              </div>
              </div>
            </div>
          )}
          {etaty.length > 0 && (
            <div className={`${KARTA} mt-4`}>
              <header className="px-5 py-3" style={NAGLOWEK_KARTY}>
                <h2 className="text-sm font-bold text-white">Umowa o pracę — {nazwaMiesiaca(miesiac)}</h2>
                <p className="text-xs mt-0.5" style={{ color: "#dfe1f7" }}>Wynagrodzenie z listy płac wpisujesz ręcznie — bez stawki godzinowej i gotowości. Te wiersze nie wchodzą na wydruk zestawienia zleceń.</p>
              </header>
              <div className="p-5">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr>
                    <th className={TH}>Kierowca</th><th className={TH}>Umowa</th>
                    <th className={TH_NUM}>Jazda</th><th className={TH_NUM}>Inna praca</th><th className={TH_NUM}>Dyspoz.</th><th className={TH_NUM}>Z karty</th>
                    <th className={TH_NUM}>Brutto</th><th className={TH_NUM}>Składki</th><th className={TH_NUM}>Netto</th><th className={TH}><span className="sr-only">Akcja</span></th>
                  </tr></thead>
                  {etaty.map(w => (
                    <tbody key={w.kierowcaId} className="border-t border-gray-100">
                      <tr>
                        <td className={`${TD} font-semibold text-gray-900`}>{nazwaKierowcy(w.k)}</td>
                        <td className={`${TD} text-gray-700`}>{opisWiersza(w)}</td>
                        <td className={NUM}>{hm(w.jazda)}</td><td className={NUM}>{hm(w.inna)}</td><td className={NUM}>{hm(w.dyspozycyjnosc)}</td><td className={`${NUM} font-semibold`}>{hm(w.kartaMin)}</td>
                        <td className={`${NUM} font-semibold`}>{fmtKwota(w.brutto)}</td><td className={NUM}>{fmtKwota(w.skladki)}</td><td className={NUM}>{fmtKwota(w.netto)}</td>
                        <td className={TD}>{przycisk(w)}</td>
                      </tr>
                      {uwagi(w)}
                      {formularz(w)}
                    </tbody>
                  ))}
                </table>
              </div>
              </div>
            </div>
          )}
          <p className="text-xs text-gray-500 mt-3">Gotowość do świadczenia usług to suma miesięczna poza zapisem karty — nie jest rozpisana na dni. Wypłaty widzi tylko administrator.</p>
        </>
      )}

      {/* ═══ WYDRUK: strona zbiorcza (pozioma) + załączniki dzienne (pionowe) ═══ */}
      {zaladowane && doDruku.length > 0 && (
        <div id="zestawienie-wyplat-print" style={{ display: "none" }}>
          <div className="zw-doc zw-zbiorcza">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", borderBottom: "2.5px solid #0f172a", paddingBottom: 6 }}>
              <div>
                <h1>Zestawienie wynagrodzeń kierowców — {nazwaMiesiaca(miesiac)}</h1>
                <div className="zw-pod">{[ZLECENIODAWCA, "umowy zlecenia", stawka && `stawka godzinowa ${fmtKwota(stawka)} zł brutto`, `sporządzono ${now.toLocaleDateString("pl-PL")}`].filter(Boolean).join(" · ")}</div>
              </div>
              <img src="/app-fleetstat.png" alt="FleetStat" style={{ height: 30 }} />
            </div>
            <table>
              <thead><tr>
                <th className="l">Zleceniobiorca</th><th className="l">Umowa zlecenia</th>
                <th>Jazda</th><th>Inna<br />praca</th><th>Dyspozy-<br />cyjność</th><th>Razem<br />z karty</th>
                <th>Gotowość do<br />świadczenia usług</th><th>Łącznie<br />godzin</th>{!stawka && <th>Stawka<br />zł/h brutto</th>}
                <th>Wynagrodzenie<br />brutto (zł)</th><th>w tym składki<br />zleceniobiorcy (zł)</th><th>Do wypłaty<br />netto (zł)</th>
              </tr></thead>
              <tbody>
                {doDruku.map(w => (w.bezUslug ? (
                  <tr key={w.kierowcaId}><td className="l"><b>{nazwaKierowcy(w.k)}</b></td><td className="l">{opisUmowy(w.umowa)}</td><td className="l" colSpan={stawka ? 9 : 10} style={{ color: "#475569" }}>nie świadczył usług — brak wynagrodzenia</td></tr>
                ) : (
                  <tr key={w.kierowcaId}>
                    <td className="l"><b>{nazwaKierowcy(w.k)}</b></td><td className="l">{opisUmowy(w.umowa)}</td>
                    <td>{hm(w.jazda)}</td><td>{hm(w.inna)}</td><td>{hm(w.dyspozycyjnosc)}</td><td><b>{hm(w.kartaMin)}</b></td>
                    <td>{hm(w.gotowoscMin)}</td><td><b>{hm(w.lacznieMin)}</b></td>{!stawka && <td>{w.stawka ? fmtKwota(w.stawka) : "—"}</td>}
                    <td><b>{fmtKwota(w.brutto)}{w.skorygowano && " *"}</b></td><td>{fmtKwota(w.skladki)}</td><td>{fmtKwota(w.netto)}</td>
                  </tr>
                )))}
                <tr className="zw-suma">
                  <td className="l" colSpan={2}>Razem</td>
                  <td>{fmtHM(sumyDruku.jazda)}</td><td>{fmtHM(sumyDruku.inna)}</td><td>{fmtHM(sumyDruku.dyspozycyjnosc)}</td><td>{fmtHM(sumyDruku.kartaMin)}</td>
                  <td>{fmtHM(sumyDruku.gotowoscMin)}</td><td>{fmtHM(sumyDruku.lacznieMin)}</td>{!stawka && <td />}
                  <td>{fmtKwota(sumyDruku.brutto)}</td><td>{fmtKwota(sumyDruku.skladki)}</td><td>{fmtKwota(sumyDruku.netto)}</td>
                </tr>
              </tbody>
            </table>
            <div className="zw-przypisy">
              1. Godziny z karty kierowcy pochodzą z plików DDD odczytanych z kart kierowców (jazda, inna praca, dyspozycyjność). Ewidencja dzień po dniu stanowi załącznik do zestawienia.<br />
              2. Gotowość do świadczenia usług to czas pozostawania w dyspozycji Zleceniodawcy poza zapisem karty kierowcy, podany łącznie za miesiąc.<br />
              3. Łączna liczba godzin × stawka = wynagrodzenie brutto z rachunku do umowy zlecenia (zaokrąglenie godzin do pełnej minuty). Wynagrodzenie brutto obejmuje składki na ubezpieczenia społeczne finansowane przez zleceniobiorcę; kwota do wypłaty jest zgodna z rachunkiem i przelewem.<br />
              4. Godziny podano w formacie godziny:minuty.
              {korektaWDruku && <><br />* Wynagrodzenie brutto ustalone kwotowo — odbiega od iloczynu łącznej liczby godzin i stawki.</>}
            </div>
            <div className="zw-podpisy"><div>data i podpis sporządzającego</div><div>data i podpis Zleceniodawcy</div></div>
          </div>

          {zalaczniki.map(w => (
            <div key={w.kierowcaId} className="zw-doc zw-zalacznik">
              <div style={{ borderBottom: "2.5px solid #0f172a", paddingBottom: 6 }}>
                <h1>{nazwaKierowcy(w.k)} — {nazwaMiesiaca(miesiac)}</h1>
                <div className="zw-pod">Załącznik do zestawienia wynagrodzeń · ewidencja dzienna z karty kierowcy (pliki DDD) · umowa zlecenia {opisUmowy(w.umowa)} · godziny w czasie polskim</div>
              </div>
              <table>
                <thead><tr><th className="l">Dzień</th><th>Początek</th><th>Koniec</th><th>Jazda</th><th>Inna praca</th><th>Dyspozycyjność</th><th>Razem</th><th className="l">Źródło</th></tr></thead>
                <tbody>
                  {w.raport.dni.map(d => (
                    <tr key={d.data} style={d.weekend ? { background: "#f8fafc" } : undefined}>
                      <td className="l">{String(d.dzienMies).padStart(2, "0")}.{String(mies).padStart(2, "0")} {d.dzienTyg}</td>
                      <td>{d.poczatek || "—"}</td><td>{d.koniec || "—"}</td>
                      <td>{hmDnia(d.drive)}</td><td>{hmDnia(d.work)}</td><td>{hmDnia(d.avail)}</td><td><b>{hmDnia(d.razem)}</b></td>
                      <td className="l">{d.razem > 0 ? (d.korekta ? "karta + korekta" : "karta") : d.zrodlo === "inne" ? "brak karty" : "—"}</td>
                    </tr>
                  ))}
                  <tr className="zw-suma"><td className="l" colSpan={3}>Razem z karty kierowcy ({w.raport.suma.dniPracy} dni)</td><td>{fmtHM(w.jazda)}</td><td>{fmtHM(w.inna)}</td><td>{fmtHM(w.dyspozycyjnosc)}</td><td>{fmtHM(w.kartaMin)}</td><td /></tr>
                  {w.gotowoscMin != null && <tr><td className="l" colSpan={6}>Gotowość do świadczenia usług — łącznie za miesiąc (poza zapisem karty)</td><td><b>{fmtHM(w.gotowoscMin)}</b></td><td /></tr>}
                  {w.lacznieMin != null && <tr><td className="l" colSpan={6}><b>Łącznie godzin w miesiącu</b></td><td><b>{fmtHM(w.lacznieMin)}</b></td><td /></tr>}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
