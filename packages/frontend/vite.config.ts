import path from 'path'
import react from '@vitejs/plugin-react'
import fs from 'fs'
import { defineConfig } from 'vite'

// Identificador desta versão: a página compara com /version.json e se atualiza sozinha após cada deploy
const BUILD_ID = String(Date.now())
const versaoPlugin = {
  name: 'ea-versao',
  writeBundle(opts: { dir?: string }) {
    fs.writeFileSync(path.join(opts.dir || 'dist', 'version.json'), JSON.stringify({ build: BUILD_ID }))
  },
}

export default defineConfig({
  plugins: [react(), versaoPlugin],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://localhost:3001', changeOrigin: true } },
  },
  define: {
    'import.meta.env.VITE_API_URL': JSON.stringify(process.env.VITE_API_URL || ''),
    __BUILD_ID__: JSON.stringify(BUILD_ID),
  },
})
