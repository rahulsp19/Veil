import { resolve } from "node:path"
import { createReadStream, readFileSync } from "node:fs"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

function localOcrLanguages(): Plugin {
  const assets = new Map(
    ["eng", "hin"].map((language) => [
      `/ocr/${language}.traineddata.gz`,
      resolve(
        import.meta.dirname,
        `node_modules/@tesseract.js-data/${language}/4.0.0_best_int/${language}.traineddata.gz`
      ),
    ])
  )
  return {
    name: "veil-ocr-languages",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const filename = assets.get(req.url ?? "")
        if (!filename) return next()
        res.setHeader("Content-Type", "application/gzip")
        const data = createReadStream(filename)
        data.on("error", () => res.destroy())
        data.pipe(res)
      })
    },
    generateBundle() {
      for (const [url, filename] of assets)
        this.emitFile({
          type: "asset",
          fileName: url.slice(1),
          source: readFileSync(filename),
        })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localOcrLanguages()],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 4317,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4318",
        changeOrigin: false,
      },
    },
  },
})
