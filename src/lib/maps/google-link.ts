/** A Google Maps link that opens the exact point: coordinates rounded to 6 decimals (about 0.1 m). */
export function googleMapsHref(lat: number, lng: number): string {
  const r = (n: number) => String(Number(n.toFixed(6)));
  return `https://www.google.com/maps/search/?api=1&query=${r(lat)},${r(lng)}`;
}
