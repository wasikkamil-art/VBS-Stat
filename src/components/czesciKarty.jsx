// Wspólne części „karty" — te same w panelu Pojazdy i w panelu Kierowcy (kolory z logo VBS,
// znaczek terminu, ikony, styl pola). Wyniesione z PojazdyPanel.jsx 30.11.2026, żeby oba panele
// wyglądały identycznie i nie rozjeżdżały się przy poprawkach.

// Kolory z logo VBS — nagłówek karty (granat + żółty akcent). Granat na jasnym tle: kontrast 10:1.
export const KOLOR = { granat: "#2e3192", zolty: "#fdb913", tlo: "#eef0fb", ramka: "#d9dcf3" };

export const DZIEN = 86400000;
export const dniDo = (data, dzis) => {
  if (!data) return null;
  const t = Date.parse(`${data}T00:00:00`);
  return isNaN(t) ? null : Math.round((t - dzis) / DZIEN);
};
export const fmtData = (d) => (d ? d.split("-").reverse().join(".") : "—");

export const POLE = "block w-full mt-1 px-3 py-2 rounded-lg text-sm bg-gray-50 border border-gray-200";

export function Znaczek({ dni }) {
  if (dni == null) return null;
  const [tlo, kolor, tekst] =
    dni < 0 ? ["#fee2e2", "#991b1b", `${-dni} dni po terminie`]
    : dni <= 30 ? ["#fef3c7", "#92400e", dni === 0 ? "dziś" : `za ${dni} dni`]
    : ["#f3f4f6", "#374151", dni > 365 ? `za ${Math.round(dni / 30.4)} mies.` : `za ${dni} dni`];
  return <span className="text-xs font-medium px-2 py-0.5 rounded-md whitespace-nowrap" style={{ background: tlo, color: kolor }}>{tekst}</span>;
}

export function Ikona({ d, size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
  );
}
export const I = {
  plik: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></>,
  pobierz: <><path d="M12 4v11" /><path d="m7 11 5 5 5-5" /><path d="M5 20h14" /></>,
  strzalka: <path d="m6 9 6 6 6-6" />,
  kopiuj: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></>,
  olowek: <><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m13 7 4 4" /></>,
  plus: <><path d="M12 5v14" /><path d="M5 12h14" /></>,
  kosz: <><path d="M4 7h16" /><path d="M9 7V4h6v3" /><path d="M6 7l1 13h10l1-13" /></>,
  oko: <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></>,
  wgraj: <><path d="M12 16V5" /><path d="m7 9 5-5 5 5" /><path d="M5 20h14" /></>,
  skan: <><path d="M4 8V6a2 2 0 0 1 2-2h2" /><path d="M16 4h2a2 2 0 0 1 2 2v2" /><path d="M20 16v2a2 2 0 0 1-2 2h-2" /><path d="M8 20H6a2 2 0 0 1-2-2v-2" /><path d="M7 12h10" /></>,
};
