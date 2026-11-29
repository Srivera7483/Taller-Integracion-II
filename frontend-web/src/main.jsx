import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import App from './App.jsx'
import { iniciarSincronizacionAutomatica } from './services/sync/syncManager'

// Activamos la hoja de estilos de Google Fonts fuera de atributos inline para mantener CSP estricto sin bloquear el primer pintado.
const hojaFuenteInter = document.getElementById('google-fonts-inter')
if (hojaFuenteInter instanceof HTMLLinkElement && hojaFuenteInter.media !== 'all') {
  hojaFuenteInter.media = 'all'
}

// TAL-170 / TAL-203: Registro automático del Service Worker tras el evento load para no competir con FCP/LCP
registerSW({ immediate: false })

// TAL-196: Sincronización automática de la cola offline (Background Sync con fallback en primer plano)
iniciarSincronizacionAutomatica()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
