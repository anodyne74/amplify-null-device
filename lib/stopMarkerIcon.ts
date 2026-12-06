/**
 * The box a Stop marker taps as on the map (#761). Leaflet makes a marker's
 * whole icon box its tap target, whatever is drawn inside it, so the box is the
 * 44px minimum while the numbered circle in it stays 34px and centred (see
 * .stopMarker in RouteStopsMap.module.css), and the map looks as it did.
 */
export const MIN_TAP_TARGET = 44;

export function stopMarkerIconBox(): { iconSize: [number, number]; iconAnchor: [number, number] } {
  return {
    iconSize: [MIN_TAP_TARGET, MIN_TAP_TARGET],
    iconAnchor: [MIN_TAP_TARGET / 2, MIN_TAP_TARGET / 2],
  };
}
