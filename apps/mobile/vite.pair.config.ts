import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

/** Phone page of "Configurar através do telemóvel" (pair.html): its own build, no chunks shared with the app. */
export default defineConfig({
  base: './',
  build: {
    target: 'es2022', sourcemap: true, emptyOutDir: false,
    rollupOptions: { input: { pair: fileURLToPath(new URL('./pair.html', import.meta.url)) } },
  },
});
