import type { View } from './view';
import type { Scroll } from './scroll';
import { encodeSmoothCorners, type SmoothCorners } from './smooth-corners-config';
export type { SmoothCornerCurve, SmoothCorner, SmoothCorners } from './smooth-corners-config';

/** Mason View/Scroll native surface. No additional view or plugin registration. */
export type SmoothCornerSurface = View | Scroll | { readonly _view: unknown };

/** Shape the existing surface; overflow decides descendant clipping. Pass null
 * to restore authored CSS radii. Unsupported native hosts throw explicitly. */
export function setSmoothCorners(surface: SmoothCornerSurface, options: SmoothCorners | null): void {
  type NativeStyle = { setSmoothCorners?: (values: unknown) => boolean };
  const native = (surface as { readonly _view: unknown })._view as {
    SetSmoothCorners?: (values: string) => boolean;
    style?: NativeStyle;
    getStyle?: () => NativeStyle;
  };
  if (typeof native?.SetSmoothCorners === 'function') {
    // A scalar string crosses the Windows projection without array marshaling.
    const values = options === null ? '' : encodeSmoothCorners(options).join(',');
    if (!native.SetSmoothCorners(values)) throw new RangeError('The native Mason surface rejected smooth corner settings');
    return;
  }
  const style = native?.style ?? native?.getStyle?.();
  if (typeof style?.setSmoothCorners !== 'function') {
    throw new Error('This Mason native host does not support smooth corners; a compatible native Mason adapter is required');
  }
  const values = options === null ? null : encodeSmoothCorners(options);
  let input: unknown = values;
  if (__ANDROID__ && values !== null) {
    const array = Array.create('double', values.length);
    values.forEach((value, index) => { array[index] = value; });
    input = array;
  }
  if (!style.setSmoothCorners(input)) throw new RangeError('The native Mason surface rejected smooth corner settings');
}
