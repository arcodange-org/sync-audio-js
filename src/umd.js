/**
 * UMD entry point.
 *
 * The bundle mixes a default export (the SyncAudio class) with named exports.
 * Rollup resolves that combination to `exports: 'named'`, which makes the
 * browser global a *namespace object* rather than the class — so
 * `new SyncAudio(config)` throws "SyncAudio is not a constructor" and
 * `SyncAudio.isSetSinkIdSupported()` is undefined. That is what the README
 * and every page in example/ actually call.
 *
 * This entry hangs the named exports off the class and exports it as the sole
 * default, so the global is the constructor *and* still carries the rest of
 * the API:
 *
 *   new SyncAudio({ ... })          // the class
 *   SyncAudio.AudioPlayer           // named export
 *   SyncAudio.isSetSinkIdSupported() // static method
 *
 * The ESM build keeps plain named exports and does not go through here.
 */
import SyncAudio from './index.js';
import * as api from './index.js';

Object.keys(api).forEach((key) => {
  // Skip `default` (that is the class itself) and never clobber an existing
  // property — `name`, `length` and `prototype` belong to the constructor.
  if (key === 'default') return;
  if (Object.prototype.hasOwnProperty.call(SyncAudio, key)) return;
  SyncAudio[key] = api[key];
});

export default SyncAudio;
