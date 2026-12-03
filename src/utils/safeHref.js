// safeHref — sanityzacja dynamicznych href= przeciw URL injection
// (`javascript:`, `data:`, etc). Każdy `<a href={dynamicUrl}>` w aplikacji powinien
// przejść przez ten helper.
//
// Wydzielone z App.jsx 2026-04-29 (TODO #5c krok 6) — używane w 10+ miejscach
// w App.jsx + lazy-loaded komponentach (FrachtyModal, etc).
//
// Zwraca "#" gdy URL jest puste/nieprawidłowe lub używa niebezpiecznego protokołu.
// Akceptuje `http:`, `https:` i lokalne `blob:`. Względne URL-e są normalizowane do origin.

export const safeHref = (url) => {
  if (!url || typeof url !== "string") return "#";
  try {
    const parsed = new URL(url, window.location.origin);
    // `blob:` to plik wybrany przed chwilą w TEJ przeglądarce (podgląd świeżego skanu przed zapisem) —
    // adres tworzy przeglądarka, nie da się go podłożyć z bazy. Bez niego link „otwórz, żeby sprawdzić”
    // przy odczycie AI prowadził donikąd (audyt 2026-12-03, W22).
    return ["http:", "https:", "blob:"].includes(parsed.protocol) ? url : "#";
  } catch { return "#"; }
};
