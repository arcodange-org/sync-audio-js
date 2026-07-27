import commonjs from '@rollup/plugin-commonjs';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import terser from '@rollup/plugin-terser';

const plugins = [nodeResolve(), commonjs(), terser()];

export default [
  {
    // UMD build goes through src/umd.js, which attaches the named exports to
    // the class. With `exports: 'default'` the browser global is therefore the
    // constructor itself — `new SyncAudio(...)` works, as the README and the
    // pages in example/ have always assumed.
    //
    // Bundling src/index.js directly here yields `exports: 'named'` (mixed
    // default + named exports), which makes the global a namespace object and
    // breaks every one of those call sites.
    input: 'src/umd.js',
    output: {
      file: 'dist/index.js',
      format: 'umd',
      name: 'SyncAudio',
      exports: 'default'
    },
    plugins
  },
  {
    // ESM consumers import by name, so this build keeps the plain shape.
    input: 'src/index.js',
    output: {
      file: 'dist/index.esm.js',
      format: 'esm',
      exports: 'named'
    },
    plugins
  }
];
