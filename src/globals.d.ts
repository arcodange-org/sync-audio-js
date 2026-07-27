/**
 * Ambient declarations for browser APIs that TypeScript's `lib.dom` does not
 * ship, because they are not on the standards track.
 *
 * Web Bluetooth is a WICG draft implemented only in Chromium, so `tsc` has no
 * type for `navigator.bluetooth`. Declaring the narrow slice we actually call
 * keeps the typecheck meaningful instead of silencing it with `any` casts at
 * every use site.
 */

interface BluetoothDeviceLike {
  id: string;
  name?: string;
}

interface BluetoothLike {
  getDevices?(): Promise<BluetoothDeviceLike[]>;
  requestDevice?(options?: unknown): Promise<BluetoothDeviceLike>;
}

interface Navigator {
  readonly bluetooth?: BluetoothLike;
}

/** Prefixed AudioContext, still the only constructor on older Safari. */
interface Window {
  webkitAudioContext?: typeof AudioContext;
}

declare var webkitAudioContext: typeof AudioContext | undefined;
