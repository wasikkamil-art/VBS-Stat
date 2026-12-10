// Tekst → bezpieczny fragment HTML. Leaflet (`bindPopup`, `bindTooltip`) i wydruki wstawiają
// napis jako HTML, więc nazwa urządzenia z Atlas albo etykieta punktu trasy muszą przez to przejść.
export const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
