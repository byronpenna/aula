import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// Variables que un build de producción necesita sí o sí. Sin ellas el bundle
// cae en los valores por defecto de desarrollo (API en localhost:8000 y login
// local) y el sitio desplegado queda roto sin ningún error visible en el build.
// En Amplify Hosting se definen como variables de entorno de la app (no en
// .env.production, que está en .gitignore y no llega al build).
const REQUIRED_IN_PRODUCTION = ['VITE_API_BASE_URL']

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  if (command === 'build' && mode === 'production') {
    const env = loadEnv(mode, process.cwd(), 'VITE_')
    const missing = REQUIRED_IN_PRODUCTION.filter((name) => !env[name])
    if (missing.length > 0) {
      throw new Error(
        `Faltan variables de entorno para el build de producción: ${missing.join(', ')}. ` +
          'Defínelas en la app de Amplify (o en apps/web/.env.production para un build local).',
      )
    }
  }
  return { plugins: [react()] }
})
