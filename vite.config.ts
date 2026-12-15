import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: '/play/wordezy-ladder/', // served at bgameworld.com/play/wordezy-ladder/ (see worker.js)
  plugins: [react()],
});
