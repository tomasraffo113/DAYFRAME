import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { argentinaHolidaysPlugin } from './server/vite-holidays-plugin.mjs';

export default defineConfig({
  plugins: [react(), argentinaHolidaysPlugin()],
});
