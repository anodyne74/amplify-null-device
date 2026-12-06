import { MIN_TAP_TARGET, stopMarkerIconBox } from './stopMarkerIcon';

describe('stopMarkerIconBox', () => {
  it('is a tap target of at least the 44px minimum, since a marker taps as its whole icon box', () => {
    const { iconSize } = stopMarkerIconBox();
    expect(MIN_TAP_TARGET).toBe(44);
    expect(iconSize[0]).toBeGreaterThanOrEqual(44);
    expect(iconSize[1]).toBeGreaterThanOrEqual(44);
  });

  it('is anchored on its centre, so the pin stays on the Stop', () => {
    const { iconSize, iconAnchor } = stopMarkerIconBox();
    expect(iconAnchor).toEqual([iconSize[0] / 2, iconSize[1] / 2]);
  });
});
