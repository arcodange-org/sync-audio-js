import commonjs from '@rollup/plugin-commonjs';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import terser from '@rollup/plugin-terser';

export default {
  input: 'src/index.js',
  output: [
    // exports: 'named' silences the mixed named/default warning and makes
    // the UMD global's shape explicit: SyncAudio.default is the class.
    { file: 'dist/index.js', format: 'umd', name: 'SyncAudio', exports: 'named' },
    { file: 'dist/index.esm.js', format: 'esm', exports: 'named' }
  ],
  plugins: [
    nodeResolve(),
    commonjs(),
    terser()
  ]
};
