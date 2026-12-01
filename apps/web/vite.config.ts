import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],

  // cho env về root
  envDir: "../../",

  server: {
    port: 5173,
  },

  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "vendor-ethers",
              test: /node_modules[\\/]ethers/,
              priority: 20,
            },
            {
              name: "vendor-charts",
              test: /node_modules[\\/]lightweight-charts/,
              priority: 20,
            },
            {
              name: "vendor-react",
              test: /node_modules[\\/](react|react-dom|react-router|react-router-dom)/,
              priority: 15,
            },
          ],
        },
      },
    },
  },
});
