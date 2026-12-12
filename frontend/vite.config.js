import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Em dev, o Vite repassa /api para o FastAPI em :8000.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:8000' } },
})
