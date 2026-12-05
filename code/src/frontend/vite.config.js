import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The UI only talks to same-origin paths; in Docker nginx provides the same proxies.
//   /api   -> Go indexer (read model, audit, reports)
//   /genai -> Python GenAI service (uploads, verification, dispute assistant)
//   /rpc   -> Hardhat JSON-RPC (local chain 31337 only)
const INDEXER = process.env.INDEXER_URL || 'http://127.0.0.1:8081'
const GENAI = process.env.GENAI_URL || 'http://127.0.0.1:8000'
const RPC = process.env.RPC_URL || 'http://127.0.0.1:8545'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/api': INDEXER,
      '/genai': { target: GENAI, rewrite: (p) => p.replace(/^\/genai/, '') },
      '/rpc': { target: RPC, rewrite: () => '/' },
    },
  },
})
