import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'bin/mockforge': 'src/bin/mockforge.ts',
  },
  format: ['esm'],
  platform: 'node',
  target: 'node26',
  dts: {
    entry: 'src/index.ts',
  },
  sourcemap: true,
  clean: true,
  splitting: false,
});
