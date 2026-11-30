# Evaluación de TALs

Este documento registra la auditoría técnica y funcional de las historias/tareas (`TAL`) revisadas en el proyecto. Para cada TAL se evalúan:

1. **Cumplimiento del objetivo y criterios de aceptación** (justificando tanto los puntos cumplidos como los incumplidos o parcialmente cumplidos).
2. **Limpieza y calidad de implementación** (arquitectura, legibilidad, acoplamiento, mantenibilidad).
3. **Errores detectados** (fallos funcionales, técnicos o de integración encontrados en el código).
4. **Manejo de errores, casos borde y riesgos potenciales** (comportamiento ante acciones inesperadas del usuario, estados límite, caídas de red/servicios o datos atípicos).
5. **Uso de tecnica de Mocks y no utilizar datos reales de la DB** (utilizar datos de prueba en vez de utilizar datos reales del backend tambien es considerado un error).
6. **Las dependencias requerida por TALs ya estan cumplidas** (las dependencias que requieren las tals, estan ya cumplidas, pero en caso que notes que la dependencia que solicitaba la TAL en evaluacion no se encuentra en condiciones de uso, es decir, presenta errores y ese error lo trajo a la TAL, entonces debes de documentarlo igualmente, ya que se considera errores de dependencia y no error de TAL).

> Todas las referencias a archivos y directorios en este documento utilizan rutas relativas respecto a la raíz del repositorio.

---

## Resumen General

| TAL | Título | Estado del Objetivo | Calidad / Limpieza | Errores Críticos / Riesgos |
| --- | --- | --- | --- | --- |
| **TAL-184** | Autenticación y Validación de Tokens JWT en Handshake WebSocket | **Parcialmente cumplido** | **Media** (bien estructurado en helpers, pero monolítico en Gateway y con huecos de integración) | 5 errores reales (puente `ms-incidencias` roto/sin JWT, sin corte al expirar token, `useWebSocket` no reconecta en `4401` ni en `tecnico-cambiado`, tormenta de refresh en múltiples instancias, pérdida de eventos al reconectar) |
| **TAL-203** | Auditoría Google Lighthouse y Optimización Web Vitals | **Cumplido con observaciones críticas offline** | **Buena** (optimizaciones reales y medibles de bundle, fuentes y a11y; deuda menor en dependencias y `sourcemap`) | 4 errores/regresiones relevantes (App Shell offline roto por `rolldown-runtime` y `api` ausentes del precaché, chunks lazy sin recuperación ante fallo offline/deploy y `PWAInstallPrompt` fuera de `ErrorBoundary`, `<link rel="manifest">` duplicado, evidencia Lighthouse sobre mock local en vez de backend real) |
| **TAL-205** | Pulido Estético Final: Estados Esqueleto (Skeletons) y Microinteracciones | **Parcialmente cumplido** | **Media** (buenos componentes base `SkeletonCard`/`SkeletonTable`, pero integración incompleta, CSS sin usar y sin tests) | 4 fallos/incumplimientos claros (`DataTable.jsx` sin integrar, `prefers-reduced-motion` no detiene `animate-pulse` ni `transform`, clases `.btn-hover-emerald`/`.btn-hover-subtle` sin uso y `.btn-hover-primary` solo en 1 botón, CLS/parpadeo en `Mantenimientos.jsx` y `Incidencias.jsx`) |
| **TAL-206** | Guía Visual Interactiva de Usuario (Onboarding Tour para Técnicos) | **Cumplido parcialmente (con bugs de accesibilidad y PBAC)** | **Buena** (UI cuidada, portal limpio, spotlight nítido y buena doc; falta modularizar catálogo, `React.lazy` y tests) | 5 errores reales (tecla `Enter` sobre «Anterior»/«Saltar»/«X» avanza al siguiente paso en vez de activar el botón, sin focus trap en diálogo modal, `scrollIntoView` dentro del listener `scroll`, `useEffect` sin dependencias, acoplamiento a `nombreRol` además de `hasPermission` y omisión de trazabilidad en `REPORTANTE`) |
| **TAL-199** | Validación Final de Compatibilidad de Contrato OpenAPI con App Móvil | **Incumplido en alineación 1:1 del contrato (cumplimiento parcial en backend)** | **Baja–Media** (acuerdos clave implementados en `ms-auth`/`ms-incidencias`, pero `openapi.yaml` desfasado de las rutas y payloads reales) | 6 errores críticos (7 rutas en `openapi.yaml` que devuelven `404` real, rutas QR/trazabilidad reales ausentes del YAML, payloads incompatibles en `/activos` e `Incidencia`, 3 copias de `openapi.yaml` con una `v1.1.0`, endpoints GET de `ms-activos` públicos sin JWT, `ms-activos` acoplado a `ms-incidencias`) |
| **TAL-178** | Capa de Registro de Auditoría de Transacciones en Gateway | **Cumplido (con detalles de monitoreo y casos borde)** | **Alta** (modular, `O(1)`, `< 2 ms`, PBAC real sin depender del rol, bien alineado a MER/OpenAPI y bien probado) | 4 detalles/riesgos reales (health check da `UP` ante `401`/`404` sin verificar BD/broker, `SENSITIVE_QUERY_KEY_REGEX` omite camelCase como `accessToken`/`refreshToken`, `publicarAuditoria` reporta éxito aunque el canal RabbitMQ esté caído, sin caché en health checks y `POST /refresh` clasificado como `CREACION`) |
| **TAL-179** | Vista de Bitácora de Auditoría y Estado de Servicios en Frontend | **Cumplido (con 2 bugs sutiles de estado y casos borde)** | **Alta** (servicio puro desacoplado, PBAC real, `React.lazy`, accesible, `0` errores/warnings en `oxlint` y tests en verde) | 3 bugs reales de estado (botón «Actualizar ahora» puede quedar bloqueado permanentemente si el usuario filtra durante un refresco manual, reset de página dependiente de mutación en updater de `setState`, tarjetas quedan en `UP` obsoleto si el Gateway cae tras carga inicial) |
| **TAL-204** | Pruebas y Certificación de Accesibilidad Web (WCAG 2.1 AA) | **Cumplido mayoritariamente (con brechas en componentes secundarios y regresión posterior)** | **Alta** (`useFocusTrap.js` sólido con pila de modales, skip-link, landmarks, correcciones reales en 31 archivos y buena doc) | 4 brechas/regresiones detectadas (contraste `text-gray-400 < 4.5:1` aún vivo en `BotonExportarExcel`, `OfflineActionModal`, `ModalNuevaIncidenciaMobile`, `EvidenciaUploader`, `NotFound`/`ServerError`; `OfflineActionModal` y `UserTourGuide` de `TAL-206` sin `useFocusTrap`; pruebas de regresión solo por regex sin `axe-core` en CI) |
| **TAL-10** | Pruebas de estrés y optimización de concurrencia | **Parcialmente cumplido** | **Media** (escenarios Artillery claros e informe honesto/útil para `TAL-200`, pero scripts frágiles y sin optimización de concurrencia aplicada) | 6 errores/brechas reales (HTTP `429` del Gateway NO cumple el esquema `Error` de OpenAPI, rutas duales de login duplican cuota a 10 intentos/IP, `12` errores `500` y `p95 = 3.01s` sin `ensure` en Artillery, UUIDs hardcodeados en `processor.js`, uso de `npx` y proceso oculto en `load-tests-starter.ps1`, datos basura sin limpieza) |

---

## Evaluaciones Detalladas

### TAL-184 — Autenticación y Validación de Tokens JWT en Handshake WebSocket

**Veredicto general:** **Cumplido parcialmente.**  
La protección perimetral del handshake en el API Gateway (`:3000`) y el bloqueo de spoofing de roles/salas privilegiadas funcionan correctamente y tienen pruebas automatizadas en verde (`31/31` en `api gateway/index.test.js`). Sin embargo, **no se cumple el objetivo completo** porque el puente hacia `ms-incidencias` (`:3002`) quedó desprotegido y roto, el servidor nunca corta la sesión WebSocket si el cliente ignora `token_expirado`, y el ciclo de renovación/reconexión en `frontend-web/src/hooks/useWebSocket.js` presenta varios fallos reales y pérdida potencial de eventos.

---

#### 1. Evaluación del Objetivo y Criterios de Aceptación

##### Objetivo general
> *Proteger el componente WebSocket Gateway (Socket.io) en el API Gateway :3000 (y su puente con ms-incidencias :3002) exigiendo validación criptográfica del JWT durante el handshake.*

- **API Gateway (`:3000`) — Cumplido:**  
  En `api gateway/index.js` (líneas 535–572) se implementó el middleware `io.use(...)` integrado junto al middleware CORS previo y compatible con el adaptador Redis Pub/Sub de `api gateway/redis-adapter.js` (que acopla `io.adapter(createAdapter(pubClient, subClient))` con fallback local). Extrae el token en el orden especificado (`socket.handshake.auth.token`, cabecera `Authorization: Bearer ...`, parámetro `?token=...` y fallback adicional a cookies `access_token` / `token`), verifica firma HS256 y vigencia con `JWT_SECRET`, y adjunta `socket.data.user`.
- **Puente con `ms-incidencias` (`:3002`) — Incumplido:**  
  1. `ms-incidencias/src/websockets/incidencias.gateway.ts` (líneas 54–99) **no valida JWT en el handshake**: `handleConnection` acepta cualquier cliente anónimo (`cors: { origin: '*', credentials: true }`) y confía directamente en `client.handshake?.query?.rol` para unirlo a `rol_*` y `coordinadores`.
  2. El puente `upstreamSocket` en `api gateway/index.js` (líneas 574–583) conecta hacia `ms-incidencias` **sin JWT**, pasando solo `query: { rol: 'COORDINADOR', userId: 'api-gateway-bridge' }`.
  3. Cuando el Gateway reenvía `upstreamSocket.emit('join_room', ...)` o `leave_room` (líneas 667, 672, 724 y 742), choca contra el guard HTTP global `JwtAuthGuard` en `ms-incidencias/src/auth/jwt-auth.guard.ts` (línea 17), provocando `TypeError: Cannot read properties of undefined (reading 'authorization')`.

##### Criterio de Aceptación 1
> *Toda conexión Socket.io anónima o con JWT inválido/expirado es rechazada inmediatamente en el handshake (4401).*

- **Estado:** **Cumplido parcialmente.**
- **Por qué se cumple en el API Gateway (`:3000`):**  
  `extractTokenFromHandshake` y `verifyJWT` (`api gateway/index.js`, líneas 67–143) rechazan conexiones sin token, con firma inválida, expiradas o enviadas con un `refresh` token (`payload.tokenUse !== 'access'`), retornando siempre `err.data = { code: 4401 }` en `connect_error` (validado en `api gateway/index.test.js`, líneas 764–806). Además fija explícitamente `algorithms: ['HS256']`, evitando ataques de confusión de algoritmo (`alg: none`).
- **Por qué no se cumple totalmente / observaciones:**
  - En `ms-incidencias` (`:3002`), las conexiones anónimas **sí son aceptadas** en `handleConnection` porque no existe middleware/guard de handshake WebSocket.
  - En `api gateway/index.js` (líneas 73 y 78), la detección del prefijo `Bearer ` es sensible a mayúsculas (`startsWith('Bearer ')`). Si un cliente envía `bearer <jwt>` o `BEARER <jwt>` (válido según RFC 6750/7235), el token se rechaza con `4401`.
  - En `api gateway/index.js` (línea 136), la verificación `if (payload?.tokenUse && payload.tokenUse !== 'access')` solo rechaza si `tokenUse` viene presente; si existiera un JWT firmado con el mismo secreto sin el campo `tokenUse`, sería aceptado en lugar de exigir explícitamente `payload?.tokenUse === 'access'`.

##### Criterio de Aceptación 2
> *Los claims `sub`, `rol` y `permissions` se obtienen exclusivamente del JWT verificado (ignorando `query.rol` o `query.userId` no confiables del cliente).*

- **Estado:** **Cumplido en API Gateway (`:3000`) / Incumplido en `ms-incidencias` (`:3002`).**
- **Por qué se cumple en el API Gateway:**  
  `api gateway/index.js` (líneas 545–560) construye `socket.data.user` únicamente con el payload verificado por `jwt.verify` (que `ms-auth/src/auth/auth.service.ts` firma con `sub`, `rol`, `email`, `permissions` y `tokenUse: 'access'`). Las salas automáticas (`rol_*`, `coordinadores`) y dinámicas (`join_room` / `unirse_sala`) pasan por `esSalaAutorizadaPBAC` (líneas 176–200), bloqueando intentos de spoofing vía `query.rol`, `query.userId` o `join_room` (validado en `api gateway/index.test.js`, líneas 808–863).
- **Por qué tiene brechas importantes:**
  - `ms-incidencias/src/websockets/incidencias.gateway.ts` (líneas 88–98) **sigue usando `query.rol` directamente sin verificar JWT**, permitiendo spoofing si el puerto `:3002` es alcanzable.
  - **Exposición horizontal (IDOR) en salas de incidencias:** en `api gateway/index.js` (líneas 165–170, 194–197 y 651–653), cualquier usuario autenticado (`REPORTANTE`, `TECNICO`, etc.) entra automáticamente a la sala global `incidencias` y puede unirse a cualquier `incidencia_<id>` o `edificio_<id>`. Como el puente del Gateway emite **todas** las actualizaciones y nuevas incidencias a `io.to('incidencias')` (líneas 605 y 629), un `REPORTANTE` recibe en el socket eventos de incidencias ajenas; el filtrado real queda delegado al frontend (`Toast.jsx`), no al servidor.
  - **Precedencia RBAC sobre PBAC:** `tieneAccesoLecturaIncidencias` y `esUsuarioCoordinador` (`api gateway/index.js`, líneas 154–170) usan `||` entre permisos y nombre de rol (`perms.includes(...) || ROLES_...has(rol)`). Si a un rol se le revoca un permiso en BD (PBAC), seguirá entrando a las salas por su nombre de rol.

##### Criterio de Aceptación 3
> *Al vencer el Access Token durante una sesión activa, el cliente recibe `token_expirado` y logra reconectarse tras renovar su token sin perder eventos.*

- **Estado:** **Cumplido parcialmente (con errores reales en servidor y cliente).**
- **Qué sí está implementado:**  
  - `api gateway/index.js` (líneas 762–780) programa un `setTimeout` basado en `user.exp` para emitir `token_expirado` 30 segundos antes del vencimiento y limpia el temporizador en `disconnect` (líneas 786–789).
  - `frontend-web/src/hooks/useWebSocket.js` (líneas 651–713) escucha `token_expirado`, solicita renovación a `/api/v1/autenticacion/renovar-token` (con fallback a `/api/v1/auth/refresh` de TAL-125), actualiza `localStorage` y `socket.auth`, y realiza `disconnect()` seguido de `connect()`.
- **Por qué NO se cumple por completo:**
  - **No se garantiza "sin perder eventos":** la reconexión ejecuta `disconnect()` + `connect()` (líneas 701–704) sin `connectionStateRecovery` en Socket.io, sin mecanismo de re-autenticación en caliente (`reauth`) y sin re-sincronización de eventos emitidos durante la ventana de reconexión y re-unión a salas. Cualquier evento emitido en ese lapso se pierde.
  - **Falta el corte forzado en el servidor:** el Gateway emite `token_expirado`, pero nunca desconecta el socket cuando llega el instante real `user.exp`.
  - **Pruebas insuficientes para CA-3:** `api gateway/index.test.js` (líneas 865–903) solo verifica que se emite `token_expirado` y se limpia el timer al desconectar el cliente manualmente; no prueba la reconexión tras refresh ni el corte por vencimiento. A su vez, `frontend-web/src/hooks/useWebSocket.test.mjs` (líneas 204–208) solo inspecciona texto fuente con `hookSource.includes(...)` sin ejercitar el comportamiento real.

---

#### 2. Limpieza y Calidad de Implementación

- **Aspectos positivos:**
  - Helpers de extracción/verificación JWT y autorización de salas (`extractTokenFromHandshake`, `verifyJWT`, `esSalaAutorizadaPBAC`) son legibles, deterministas y están bien documentados.
  - Fijación explícita de algoritmo `HS256` en `jwt.verify` y limpieza correcta de timers (`tokenExpiryTimeout`) en `disconnect`.
  - Integración ordenada con `ms-auth` (`ms-auth/src/auth/auth.service.ts` firma `permissions` y `tokenUse: 'access'` con expiración corta de `15m` por defecto en `ms-auth/src/auth/auth.module.ts`).
- **Aspectos mejorables / deuda técnica:**
  - **Archivo monolítico:** `api gateway/index.js` supera las 860 líneas mezclando proxies HTTP, rate limiting, kill switch, auditoría, autenticación WebSocket, autorización PBAC de salas, puente `upstreamSocket` y adaptador Redis. Conviene extraer la lógica WebSocket a módulos dedicados.
  - **Código muerto menor:** en `api gateway/index.js` (líneas 125–131), `verifyJWT` decodifica el token expirado para asignar `err.exp` y `err.iat`, pero ningún consumidor utiliza esas propiedades.
  - **Duplicación de lógica de refresh en frontend:** el flujo de llamada a `/autenticacion/renovar-token` con fallback a `/auth/refresh` está replicado en 3 lugares distintos (`frontend-web/src/services/api.js`, `frontend-web/src/services/authService.js` y `frontend-web/src/hooks/useWebSocket.js`) sin compartir un único gestor/mutex de renovación.

---

#### 3. Errores Reales Detectados

1. **`TypeError` constante en `ms-incidencias` desde el puente del API Gateway:**  
   `api gateway/index.js` reenvía `join_room` / `leave_room` por `upstreamSocket` (sin JWT) hacia `ms-incidencias/src/websockets/incidencias.gateway.ts`, donde el guard global HTTP `ms-incidencias/src/auth/jwt-auth.guard.ts` (línea 17) intenta leer `request.headers.authorization` sobre el objeto `Socket` de Socket.io (`request.headers` es `undefined`), lanzando `TypeError: Cannot read properties of undefined (reading 'authorization')` y rechazando esas suscripciones de sala.
2. **Sesiones WebSocket zombis (el servidor nunca corta sockets vencidos):**  
   `api gateway/index.js` (líneas 762–780) solo envía el aviso `token_expirado`, pero nunca programa `socket.disconnect(true)` al cumplirse `user.exp`. Si un cliente ignora el evento, está offline temporalmente, o su refresh token falla (por ejemplo, usuario eliminado o refresh vencido), el socket sigue conectado recibiendo eventos en tiempo real indefinidamente con un JWT expirado.
3. **`useWebSocket.js` no reconecta el socket cuando el token cambia por `tecnico-cambiado` (`renovarTokenManualmente` / interceptor 401) ni desconecta al cerrar sesión:**  
   En `frontend-web/src/hooks/useWebSocket.js` (líneas 715–725), `handleSessionChange` únicamente sobreescribe `socketRef.current.auth`, sin reconectar el socket para revalidar el nuevo JWT en el handshake ni cerrar el socket si `nuevoToken` es `null` (logout en otra pestaña o expiración forzada). Solo `Toast.jsx` evade esto parcialmente porque remonta `ToastRealtimeSubscriber` mediante `key={sessionKey}`; los demás consumidores (`NotificacionesDropdown.jsx`, `Dashboard.jsx`, `Incidencias.jsx`, `Ordenes.jsx`, `DetalleOrden.jsx`) quedan atados al handshake y temporizador antiguo.
4. **Doble mecanismo de reconexión superpuesto y bucle infinito de `4401` sin refresh:**  
   En `frontend-web/src/hooks/useWebSocket.js` (líneas 539, 621 y 631), el hook habilita la reconexión automática nativa de Socket.io (`reconnection: true`) **al mismo tiempo** que ejecuta su propio `programarReintentoConBackoff()` manual en `disconnect` y `connect_error`, provocando intentos duplicados. Además, cuando `connect_error` devuelve `err.data?.code === 4401` (por ejemplo, tras despertar la pestaña con el Access Token ya vencido), el hook **no intenta renovar el token** antes de reintentar, reenviando el mismo token vencido hasta agotar los 10 intentos.
5. **Tormenta de peticiones `/renovar-token` concurrentes entre múltiples instancias de `useWebSocket`:**  
   En una misma pantalla coexisten varias instancias simultáneas de `useWebSocket` (por ejemplo `Toast.jsx` + `NotificacionesDropdown.jsx` + `Dashboard.jsx` o `Incidencias.jsx`), cada una abriendo su propio socket. Al vencer el token, todas reciben `token_expirado` a la vez y, como `renovandoTokenWs` es un flag local al `useEffect` (línea 652), todas disparan `POST /api/v1/autenticacion/renovar-token` en paralelo sin coordinación con `api.js` (`isRefreshing`) ni emiten `tecnico-cambiado` al completar la renovación.

---

#### 4. Manejo de Errores, Casos Borde y Riesgos ante Acciones Inesperadas

- **Usuario deja el computador suspendido / pestaña inactiva más de 15 minutos:**  
  Al volver, el aviso `token_expirado` ya pasó o la conexión se cayó. El navegador intenta reconectar con el Access Token expirado, el Gateway responde `4401`, y `useWebSocket.js` no renueva el token en `connect_error` (solo reintenta con el token vencido). El usuario queda **sin tiempo real silenciosamente** hasta que haga una petición HTTP que dispare el interceptor 401 de `api.js` (y aun así, las vistas que no remontan `useWebSocket` no reconectan el socket automáticamente).
- **Usuario tiene dos pestañas abiertas y cierra sesión o cambia de usuario en una pestaña:**  
  La otra pestaña recibe el evento `storage`, dispara `handleSessionChange` en `useWebSocket.js`, pero como `nuevoToken` es `null`, no cierra la conexión WebSocket existente; el socket queda abierto recibiendo eventos de la sesión cerrada en componentes distintos de `Toast.jsx`.
- **Refresh token caducado o usuario desactivado (`fechaEliminacion != null`) mientras solo observa el dashboard:**  
  El Gateway emite `token_expirado`, `useWebSocket.js` llama a `/renovar-token`, recibe `401` y lo ignora silenciosamente (líneas 708–710) asumiendo que un futuro 401 HTTP redirigirá a `/login`. Como el Gateway tampoco corta el socket, un usuario eliminado/expirado puede seguir viendo actividad en tiempo real en pantalla sin ser expulsado a `/login`.
- **Montaje de componentes con `useWebSocket({ autoConnect: true })` sin sesión activa:**  
  Mientras `Toast.jsx` protege el montaje con `sesionActiva`, `NotificacionesDropdown.jsx` (línea 345) llama a `useWebSocket` con `autoConnect: true` incondicionalmente; si se renderiza sin token en `localStorage`, intenta abrir un socket anónimo que recibe `4401` repetidamente.
- **Fallback de `JWT_SECRET` en entornos mal configurados:**  
  En `api gateway/index.js` (línea 533), si `JWT_SECRET` no está definido y `NODE_ENV` no es exactamente `'production'`, usa la clave hardcodeada `'super_secret_key_change_me'`.
- **Tildes en nombres de rol (`TÉCNICO` vs `TECNICO`):**  
  `ROLES_AUTENTICADOS_INCIDENCIAS` (`api gateway/index.js`, línea 148) solo contempla `'TECNICO'` sin tilde (a diferencia de `ms-incidencias/src/auth/roles.guard.ts` que normaliza ambos). Si llegara un JWT con `rol: 'TÉCNICO'` sin el permiso explícito `incidencias:ver`, se le denegaría la lectura de salas.
- **Desincronización de `extraHeaders` tras renovación:**  
  Al refrescar el token en `useWebSocket.js` (líneas 690–700) se actualizan `auth` y `query.token`, pero no `io.opts.extraHeaders.Authorization`. Hoy no falla porque el Gateway prioriza `auth.token`, pero deja un token vencido en cabeceras en entornos que usan `extraHeaders`.

---

### TAL-203 — Auditoría Google Lighthouse y Optimización Web Vitals

**Veredicto general:** **Cumplido con observaciones críticas en modo offline y metodología de evidencia.**  
Las optimizaciones de rendimiento, división de código (`React.lazy`/`Suspense` y grupos de vendors), carga no bloqueante de tipografías, SEO (`robots.txt`) y accesibilidad son reales, verificables en el build actual (`vite build` en `2.15s`, `index-*.js` de `102.30 kB` / `28.75 kB` gzip, `89/89` pruebas unitarias en verde y `0` errores en `oxlint`) y corrigieron un bug previo grave donde el Service Worker ni siquiera instalaba por duplicados en `Cache.addAll()`. Sin embargo, **al recortar el precaché para bajar su peso se introdujo una regresión grave de arranque offline** (faltan chunks críticos del App Shell en `globPatterns`), los fallos de carga de chunks lazy no se recuperan bien offline/tras deploy, y la auditoría Lighthouse se ejecutó contra un servidor mock local en `:3000` en lugar del ecosistema real.

---

#### 1. Evaluación del Objetivo y Criterios de Aceptación

##### Objetivo general
> *Alcanzar puntajes iguales o superiores a 90/100 en las categorías clave de Google Lighthouse sobre Web Admin (React :5173) optimizando los Core Web Vitals de producción.*

- **Estado:** **Cumplido técnicamente en la capa de frontend, con salvedad metodológica.**  
  Las optimizaciones implementadas atacan directamente las causas reales de LCP, TBT/INP, CLS, SEO y accesibilidad:
  - Eliminación del uso de `framer-motion` en `frontend-web/src/components/NotificacionesDropdown.jsx` reemplazándolo por animaciones CSS nativas en `frontend-web/src/index.css`.
  - División de código con `React.lazy`/`Suspense` en `frontend-web/src/App.jsx` (dejando `Login` en el chunk inicial para no retrasar el LCP de entrada) y carga diferida de modales/banners (`ColaPendientesModal`, `ModalNuevaIncidenciaMobile`, `PWAInstallBanner`).
  - Separación de vendors (`vendor-react`, `vendor-socket`, `vendor-http`) en `frontend-web/vite.config.js` (líneas 94–115).
  - Carga no bloqueante de Google Fonts en `frontend-web/index.html` (líneas 20–30) y estabilidad visual (`min-h-[60vh]` en `RouteFallback` y dimensiones explícitas en `PWAInstallBanner.jsx`).
  - **Salvedad metodológica:** Según consta en `docs/Sprint-3/semana-4/TAL-203-auditoria-google-lighthouse-optimizacion-web-vitals.md` (línea 33), las vistas protegidas se auditaron contra un **responder local sintético en `:3000`** con sesión inyectada en `localStorage`, no contra el stack real (`api gateway` + `ms-auth` + `ms-incidencias` + `ms-activos` + PostgreSQL). Esto valida bien el peso y renderizado del frontend, pero no mide el impacto real de la latencia de red/backend en el LCP de vistas con datos reales ni los errores reales de integración.

##### Criterio de Aceptación 1
> *Puntuación verificable superior a 90/100 en Accesibilidad, Buenas Prácticas y SEO, y optimización de Rendimiento con LCP < 2.2s y CLS < 0.05.*

- **Estado:** **Cumplido (en el reporte documentado y respaldado por el bundle actual).**
- **Por qué se cumple:**  
  - El reporte documenta `100/100` en Rendimiento, Accesibilidad, Buenas Prácticas y SEO en 4 vistas (`/login`, `/dashboard`, `/incidencias`, `/trazabilidad`) tanto en Mobile como Desktop, con `LCP <= 1.2s`, `TBT <= 10ms` y `CLS <= 0.011`.
  - Se creó `frontend-web/public/robots.txt` válido (`User-agent: *` / `Allow: /`) y se aplicaron correcciones verificables de contraste y semántica WCAG en `Layout.jsx`, `BotonExportarExcel.jsx`, `Incidencias.jsx`, `Trazabilidad.jsx` y `TimelineActivo.jsx`.
  - El build de producción verificado actualmente (`pnpm run build` en `frontend-web`) compila sin advertencias de tamaño de chunk (`index-*.js`: `102.30 kB`, `vendor-react`: `259.31 kB`, `vendor-http`: `55.76 kB`, `vendor-socket`: `41.25 kB`).
- **Observación:** No se adjuntan los archivos crudos de Lighthouse (`.json` / `.html`), solo las tablas resumidas en el `.md`, lo cual reduce la verificabilidad independiente de los puntajes exactos.

##### Criterio de Aceptación 2
> *Las optimizaciones preservan el funcionamiento del Service Worker PWA (TAL-170, TAL-196) y la conexión Socket.io sin errores de consola.*

- **Estado:** **Cumplido parcialmente (con regresión real en arranque offline de PWA).**
- **Qué sí se preservó y mejoró:**  
  - Se corrigió un fallo bloqueante en `frontend-web/src/sw.js` (líneas 21–23): al deduplicar `urlsPrecache` con `new Set(...)`, `cache.addAll(...)` dejó de fallar con `TypeError: Duplicate requests` y el Service Worker ahora se instala y activa correctamente.
  - Se mantuvo intacto el listener `sync` (`SYNC_TAG`) para Background Sync de `TAL-196` (`frontend-web/src/sw.js`, líneas 125–128) y la llamada a `iniciarSincronizacionAutomatica()` en `frontend-web/src/main.jsx` (línea 12), con `89/89` pruebas unitarias (incluyendo `TAL-170` y `TAL-196`) pasando.
- **Por qué NO se cumple completamente:**
  - **Regresión offline crítica en el App Shell (TAL-170):** Al restringir `injectManifest.globPatterns` en `frontend-web/vite.config.js` (líneas 75–83), quedaron fuera dos chunks obligatorios que `dist/index.html` importa directamente al arrancar (`rolldown-runtime-*.js` y `api-*.js`). Como además `registerSW({ immediate: false })` registra el SW después de `window.load`, esos dos archivos no entran ni en el precaché ni en la caché runtime durante la primera visita. Si el usuario pierde conexión antes de recargar la página online, **la PWA no arranca offline**.
  - **Vistas y modales offline no precacheados:** Al sacar los chunks lazy del precaché, cualquier vista o modal que el técnico no haya abierto previamente online (por ejemplo `/incidencias/nueva`, `ModalNuevaIncidenciaMobile` o `ColaPendientesModal`) falla al intentar abrirse sin conexión, comprometiendo el flujo offline de `TAL-195`/`TAL-196`.
  - **Socket.io "sin errores de consola" verificado solo contra mock:** Contra el stack real, sigue existiendo la apertura de 3 sockets simultáneos por pestaña en `/dashboard` (reconocido en el propio reporte) y el comportamiento dependiente de `TAL-184` (si se abre una vista con `NotificacionesDropdown` sin sesión o con token vencido, aparecen errores `4401`).

##### Criterio de Aceptación 3
> *Reporte de evidencia de Lighthouse documentado en `docs/Sprint-3/semana-4/`.*

- **Estado:** **Cumplido.**  
  Existe el reporte detallado y bien estructurado en `docs/Sprint-3/semana-4/TAL-203-auditoria-google-lighthouse-optimizacion-web-vitals.md` con tabla comparativa Antes vs. Después, métricas Core Web Vitals, pesos de bundle y matriz de archivos modificados.

---

#### 2. Limpieza y Calidad de Implementación

- **Aspectos positivos:**
  - Cambios muy quirúrgicos y bien enfocados en el cuello de botella real (reemplazo de `framer-motion` por CSS puro, `React.lazy`, `codeSplitting` de vendors, fuentes no bloqueantes y memoización de `obtenerRutasPrecache()` en `sw.js`).
  - Pruebas unitarias en verde (`89/89`) y `0` errores en `oxlint` (aunque existen `43` warnings preexistentes en el proyecto).
  - La decisión de mantener `Login` en el chunk inicial para evitar waterfalls en el LCP de entrada está bien razonada y comentada en `frontend-web/src/App.jsx` (línea 15).
- **Aspectos mejorables / deuda técnica:**
  - **Dependencia fantasma en `package.json`:** Se retiró todo uso de `framer-motion` en `frontend-web/src/`, pero `"framer-motion": "^14.9.0"` **sigue declarado en `frontend-web/package.json` (línea 18)** y en el lockfile.
  - **`sourcemap: true` en producción:** En `frontend-web/vite.config.js` (línea 93) se dejó `sourcemap: true` para pasar la auditoría `valid-source-maps`. Esto genera ~7 MB de archivos `.map` en `dist/assets/` y expone el código fuente original completo si `dist/` se publica tal cual (en producción se suele usar `'hidden'` o restringir acceso a `.map`).
  - **Prueba de regresión superficial en `pwa.test.mjs`:** La prueba agregada en `frontend-web/src/pwa.test.mjs` (líneas 150–159) solo verifica existencia de `robots.txt` y que `sw.js` contiene la cadena `'new Set('`; no valida que los scripts referenciados por `dist/index.html` estén efectivamente cubiertos por el precaché.
  - **Advertencia de build en SW:** Al compilar `src/sw.js`, Vite 8 / Rolldown emite `WARN inlineDynamicImports option is deprecated, please use codeSplitting: false instead` (proveniente de `vite-plugin-pwa`).

---

#### 3. Errores Reales Detectados

1. **App Shell offline incompleto en `vite.config.js` (fallo de arranque sin conexión tras primera visita):**  
   Al inspeccionar el build real (`frontend-web/dist/index.html`, líneas 31–36), la carga inicial de la app depende de 6 módulos JS: `index-*.js`, `rolldown-runtime-*.js`, `vendor-react-*.js`, `vendor-socket-*.js`, `vendor-http-*.js` y `api-*.js`. Sin embargo, `injectManifest.globPatterns` en `frontend-web/vite.config.js` (líneas 75–83) solo incluye `assets/index-*.{js,css}` y `assets/vendor-*.js`, dejando **fuera `rolldown-runtime-*.js` y `api-*.js`**. Como `sw.js` se registra tras `window.load` (`registerSW({ immediate: false })`), en la primera visita esos chunks no pasan por el `fetch` handler del SW; si el usuario pierde red e intenta abrir la PWA, la aplicación queda en blanco al fallar la carga de los módulos iniciales.
2. **Error de carga de chunks `React.lazy` sin recuperación útil y `PWAInstallPrompt` sin `ErrorBoundary`:**  
   - En `frontend-web/src/App.jsx` (línea 116), `<PWAInstallPrompt />` (que hace `lazy(() => import('./PWAInstallBanner'))`) está **fuera de `<ErrorBoundary>`**. Si el usuario dispara la apertura del banner offline sin haberlo cacheado antes, la excepción del `import()` dinámico no se captura y **crashea toda la aplicación**.
   - En `frontend-web/src/components/ErrorBoundary.jsx` (líneas 21–23), el botón «Reintentar» solo ejecuta `this.setState({ hasError: false })`. Cuando falla un `React.lazy()` (por caída de red o por un nuevo despliegue que cambió los hashes de chunks), React conserva la promesa rechazada del módulo lazy en caché interna, por lo que «Reintentar» vuelve a fallar inmediatamente sin recargar la página ni reintentar el módulo, mostrando además el error crudo en inglés al usuario.
   - En `frontend-web/src/components/FabNuevaIncidencia.jsx` (líneas 58–65) y `frontend-web/src/components/Layout.jsx` (`ColaPendientesModal`), los modales lazy usan `<Suspense fallback={null}>` sin `ErrorBoundary` local: si un técnico sin conexión pulsa el botón `+` móvil o el botón de cola pendiente sin haber abierto esos modales online previamente, **se desploma la vista entera** en vez de degradar limpiamente.
3. **Duplicación de `<link rel="manifest">` en `dist/index.html` y entradas duplicadas en el manifiesto crudo del SW:**  
   `frontend-web/index.html` (línea 17) declara `<link rel="manifest" href="/manifest.json" />` y `vite-plugin-pwa` inyecta una segunda etiqueta idéntica en `dist/index.html` (línea 38). Además, `self.__WB_MANIFEST` dentro de `dist/sw.js` sigue recibiendo 5 entradas repetidas (`manifest.json` y los 4 íconos `pwa-*.png`); aunque el `new Set(...)` en `src/sw.js` evita el crash de `cache.addAll()`, la duplicación en tiempo de build sigue presente.
4. **Dependencia no utilizada `framer-motion` retenida en `frontend-web/package.json`:**  
   Pese a haberse reemplazado por CSS nativo en `NotificacionesDropdown.jsx`, `framer-motion` continúa listado en `dependencies` (línea 18), incrementando innecesariamente el peso de instalación y mantenimiento.

---

#### 4. Manejo de Errores, Casos Borde y Riesgos ante Acciones Inesperadas

- **Técnico instala la PWA, entra al Dashboard y luego queda sin señal antes de abrir «Reportar Incidencia» o «Cola Pendiente»:**  
  Al pulsar el acceso directo o el FAB móvil (`+`) sin conexión, el navegador intenta descargar `ReporteIncidencia-*.js` o `ModalNuevaIncidenciaMobile-*.js`. Al no estar precacheados ni en la caché runtime (`inframanager-assets-*`), `fetch(request)` falla en `sw.js` (sin `try/catch` en la línea 114), React lanza un error de carga de chunk y la pantalla termina en `ErrorBoundary` con un botón «Reintentar» inoperante.
- **Usuario mantiene la pestaña abierta mientras se despliega una nueva versión en producción:**  
  Al navegar a otra ruta lazy cuyo hash cambió en el nuevo despliegue, el servidor ya no tiene el chunk viejo. Si el servidor/proxy devuelve `index.html` con HTTP `200` (fallback SPA mal acotado a `/assets/*`), `sw.js` (línea 115: `if (respuesta && respuesta.ok)`) **cachearía `index.html` como si fuera un archivo `.js`** en `inframanager-assets-*` al no verificar el header `Content-Type`, corrompiendo ese chunk en caché hasta un hard reload.
- **Navegación directa a `/robots.txt` con el Service Worker ya instalado:**  
  En `frontend-web/src/sw.js` (líneas 97–101), cualquier petición `request.mode === 'navigate'` que no empiece por `/api` responde con `index.html` desde caché. Si alguien abre `/robots.txt` directamente en la barra de direcciones tras activar el SW, recibirá la SPA (`NotFound`) en vez del archivo `robots.txt`.
- **Endurecimiento futuro de CSP (Content Security Policy):**  
  `frontend-web/index.html` (línea 26) utiliza el manejador inline `onload="this.media='all'"` para activar Google Fonts. Bajo una política CSP estricta sin `'unsafe-inline'`, el navegador bloqueará ese atributo y la fuente `Inter` nunca se cargará (quedará permanentemente en `media="print"`).
- **Usuario hace clic repetidas veces en un botón que abre un modal lazy en conexión 3G lenta:**  
  Como `ColaPendientesModal`, `ModalNuevaIncidenciaMobile` y `PWAInstallBanner` usan `<Suspense fallback={null}>`, durante la descarga lenta del chunk la interfaz no muestra ningún indicador de carga, lo que puede inducir al usuario a pensar que el botón no respondió y hacer múltiples clics.

---

### TAL-205 — Pulido Estético Final: Estados Esqueleto (Skeletons) y Microinteracciones

**Veredicto general:** **Cumplido parcialmente.**  
Se crearon los componentes reutilizables `SkeletonTable.jsx` y `SkeletonCard.jsx` y se reemplazaron los spinners de bloque completo en las 7 vistas principales listadas (más `Auditoria.jsx`). No obstante, **varios requisitos explícitos de la descripción y criterios de aceptación quedaron incompletos o con defectos verificables**: `DataTable.jsx` nunca fue integrado, la regla `@media (prefers-reduced-motion: reduce)` no detiene el `animate-pulse` de Tailwind aplicado a todos los skeletons, las clases de microinteracciones `.btn-hover-emerald` y `.btn-hover-subtle` definidas en `index.css` no se aplicaron en ningún componente (`.btn-hover-primary` solo en un único botón de `Auditoria.jsx`), y existen problemas de CLS/parpadeo en `Mantenimientos.jsx`, `Incidencias.jsx` y vistas de detalle.

---

#### 1. Evaluación del Objetivo y Criterios de Aceptación

##### Objetivo general y alcance de descripción
> *Crear `SkeletonTable.jsx` y `SkeletonCard.jsx` en `frontend-web/src/components/` con animación pulsante en Tailwind CSS e integrarlos en `DataTable.jsx` y en las vistas principales (`Dashboard.jsx`, `Inventario.jsx`, `Incidencias.jsx`, `DetalleIncidencia.jsx`, `DetalleOrden.jsx`, `Mantenimientos.jsx` y `Usuarios.jsx`), acompañados de microinteracciones hover/focus coherentes con la identidad visual institucional.*

- **Componentes base (`SkeletonTable.jsx` y `SkeletonCard.jsx`) — Cumplido:**  
  Ambos existen en `frontend-web/src/components/SkeletonTable.jsx` y `frontend-web/src/components/SkeletonCard.jsx` con animación combinada `.skeleton-shimmer` + `animate-pulse` y soporte de variantes (`modo="tabla"|"tarjetas"`, `soloFilas`, `tipo="metrica"|"item-movil"`).
- **Integración en `DataTable.jsx` — Incumplido:**  
  `frontend-web/src/components/DataTable.jsx` **no importa ni renderiza `SkeletonTable`**, ni expone una prop `loading` / `cargando` (es un componente huérfano que tampoco está importado por ninguna vista actualmente).
- **Integración en las 7 vistas principales — Cumplido con matices:**
  - `Dashboard.jsx`, `Inventario.jsx`, `Incidencias.jsx`, `Mantenimientos.jsx` y `Usuarios.jsx` (además de `Auditoria.jsx`) integran `SkeletonTable` y/o `SkeletonCard`.
  - `DetalleIncidencia.jsx` (líneas 482–501) y `DetalleOrden.jsx` (líneas 152–170) muestran esqueletos estructurales durante `loading`, pero están construidos con bloques `<div>` manuales inline en lugar de reutilizar `SkeletonCard` (o una variante dedicada de detalle).

##### Criterio de Aceptación 1
> *Sustitución efectiva de spinners de bloque completo por esqueletos estructurales en los listados, tarjetas KPI y vistas de detalle principales.*

- **Estado:** **Cumplido mayoritariamente (con excepciones menores).**
- **Por qué se cumple:**  
  Las 7 vistas principales nombradas ya no muestran spinners genéricos de bloque completo al cargar inicialmente: los KPIs usan `SkeletonCard`, los listados usan `SkeletonTable` y los detalles usan esqueletos estructurales. Los spinners pequeños que permanecen (`BotonExportarExcel`, botones de recarga `FiRefreshCw`, paginación infinita al pie de `Dashboard.jsx` y `Usuarios.jsx`) corresponden a indicadores inline legítimos, no de bloque completo.
- **Brechas:**  
  - `frontend-web/src/components/DataTable.jsx` quedó sin estado esqueleto.
  - `frontend-web/src/views/AsignarTecnico.jsx` (línea 320) mantiene un spinner genérico centrado de bloque completo (`animate-spin h-8 w-8`), y `frontend-web/src/views/DetalleIncidencia.jsx` (línea 61) usa un spinner al cargar cada imagen de evidencia desde Cloudinary.

##### Criterio de Aceptación 2
> *Transición suave sin saltos de diseño (CLS) al montar los datos reales provenientes del API Gateway y respeto por `prefers-reduced-motion`.*

- **Estado:** **Incumplido en `prefers-reduced-motion` y parcialmente cumplido en CLS/transiciones.**
- **Por qué falla `prefers-reduced-motion`:**  
  En `frontend-web/src/index.css` (líneas 236–242), la media query únicamente desactiva `.skeleton-shimmer::after`, `.animate-fade-in` y `.animate-timeline-ring`:
  ```css
  @media (prefers-reduced-motion: reduce) {
    .skeleton-shimmer::after,
    .animate-fade-in,
    .animate-timeline-ring {
      animation: none !important;
    }
  }
  ```
  Sin embargo, **todos** los esqueletos (`SkeletonTable.jsx`, `SkeletonCard.jsx`, `DetalleIncidencia.jsx` y `DetalleOrden.jsx`) llevan además la clase `animate-pulse` de Tailwind CSS. Como `animate-pulse` anima el propio elemento (no el `::after`) y no está cubierta por esa media query (ni usa `motion-safe:animate-pulse`), **los esqueletos siguen pulsando continuamente** aun cuando el usuario tiene activada la preferencia de movimiento reducido en su sistema operativo. Tampoco se desactivan las transiciones `translateY` de `.btn-hover-*`.
- **Por qué es parcial en CLS y transición suave:**
  - `.animate-fade-in` solo se aplicó a los contenedores KPI de `Dashboard.jsx` (línea 271) y `Mantenimientos.jsx` (línea 204); el resto de tablas y vistas de detalle montan los datos de golpe sin transición.
  - En `Mantenimientos.jsx` (líneas 199–246 y 301–305):
    - Las tarjetas KPI reales usan `p-4` e ícono a la izquierda, mientras `SkeletonCard tipo="metrica"` usa `p-6` e ícono a la derecha, generando diferencia de altura al intercambiarlos.
    - La tabla en carga renderiza `<SkeletonTable filas={5} columnas={5} mostrarCabecera={false} />` (formato tabla horizontal) **incluso en pantallas móviles (`< md`)**, donde el estado real muestra tarjetas apiladas (`md:hidden`), produciendo un salto visual completo en móvil.
  - En `DetalleIncidencia.jsx` y `DetalleOrden.jsx`, el skeleton solo simula una tarjeta superior de ~200 px de alto, frente a vistas reales de 900–1400 px con múltiples secciones.

##### Criterio de Aceptación 3
> *Efectos hover y estados interactivos consistentes en botones de acción principales sin generar advertencias en consola.*

- **Estado:** **Incumplido en consistencia de microinteracciones.**
- **Por qué no se cumple:**  
  Aunque `frontend-web/src/index.css` (líneas 188–219) define `.btn-hover-primary`, `.btn-hover-emerald` y `.btn-hover-subtle` —y `docs/Sprint-3/semana-4/TAL-205-skeleton-loaders.md` (línea 9) afirma que se aplicaron a los controles de acción principales—, una inspección de todo `frontend-web/src/` demuestra que:
  - `.btn-hover-primary` solo se aplica en **1 único botón** en toda la aplicación (`frontend-web/src/views/Auditoria.jsx`, línea 312).
  - `.btn-hover-emerald` se usa **0 veces** en todo el proyecto.
  - `.btn-hover-subtle` se usa **0 veces** en todo el proyecto.
  - Los botones principales de `Dashboard.jsx`, `Incidencias.jsx`, `Inventario.jsx`, `Mantenimientos.jsx`, `Usuarios.jsx`, `DetalleIncidencia.jsx` y `DetalleOrden.jsx` no usan ninguna de esas clases, quedando estilos hover heterogéneos entre vistas. (No se generan advertencias de consola por los skeletons).

---

#### 2. Limpieza y Calidad de Implementación

- **Aspectos positivos:**
  - `SkeletonCard.jsx` y `SkeletonTable.jsx` son compactos, fáciles de leer, con nomenclatura descriptiva en español y sin dependencias externas.
  - Buen patrón en `Dashboard.jsx`, `Inventario.jsx` y `Usuarios.jsx` al condicionar el skeleton a `loading && items.length === 0`, evitando borrar la tabla existente en recargas en segundo plano.
- **Aspectos mejorables / deuda técnica:**
  - **CSS muerto y documentación desalineada:** `.btn-hover-emerald` y `.btn-hover-subtle` son código muerto en `frontend-web/src/index.css`, y `docs/Sprint-3/semana-4/TAL-205-skeleton-loaders.md` (de apenas 9 líneas) documenta una aplicación de microinteracciones que no existe en las vistas.
  - **Contrato JSDoc roto en `SkeletonTable.jsx`:** El JSDoc (línea 11) promete `@param {number|string[]} [propiedades.columnas=5] - Cantidad de columnas o arreglo de anchos`, pero la implementación (línea 28) solo usa `columnas.length` e ignora por completo los anchos indicados en el arreglo.
  - **Ausencia total de pruebas automatizadas:** No existen pruebas unitarias para `SkeletonTable`, `SkeletonCard` ni validaciones de `prefers-reduced-motion` en `frontend-web/package.json` (`test:unit`).
  - **Duplicación de esqueleto en vistas de detalle:** `DetalleIncidencia.jsx` y `DetalleOrden.jsx` repiten bloques JSX casi idénticos en lugar de usar un componente o variante compartida.

---

#### 3. Errores Reales Detectados

1. **`prefers-reduced-motion: reduce` no detiene el parpadeo de los skeletons:**  
   Todos los esqueletos combinan `.skeleton-shimmer` con `animate-pulse` de Tailwind, pero `frontend-web/src/index.css` (líneas 236–242) solo anula `.skeleton-shimmer::after`. El `animate-pulse` sigue ejecutándose indefinidamente bajo movimiento reducido.
2. **`DataTable.jsx` sin integración de `SkeletonTable`:**  
   Incumple directamente la descripción de `TAL-205`; `frontend-web/src/components/DataTable.jsx` no contempla estado de carga alguno.
3. **Microinteracciones `.btn-hover-*` sin aplicar en las vistas de la TAL:**  
   Las clases definidas para unificar los efectos hover de botones principales prácticamente no existen en el JSX de las vistas (solo 1 ocurrencia en `Auditoria.jsx`).
4. **Parpadeo destructivo en recargas/filtros de `Incidencias.jsx` y `Mantenimientos.jsx`:**  
   A diferencia de `Dashboard.jsx`, `Inventario.jsx` y `Usuarios.jsx`, `Incidencias.jsx` (línea 499: `loading ? <SkeletonTable ... />`) y `Mantenimientos.jsx` (línea 301: `cargando ? <SkeletonTable ... />`) no verifican `items.length === 0`. Si el usuario ya tiene datos cargados y pulsa «Actualizar» o cambia un filtro de fechas, la tabla real desaparece por completo y parpadea a skeleton, haciendo perder el contexto visual y el scroll.

---

#### 4. Manejo de Errores, Casos Borde y Riesgos ante Acciones Inesperadas

- **Accesibilidad con lectores de pantalla (spam de anuncios y modo `soloFilas` mudo):**
  - En `SkeletonCard.jsx` (líneas 26–27 y 68–69), cada tarjeta generada por `.map(...)` porta `role="status" aria-label="Cargando métrica..."`. Al renderizar 4 KPIs simultáneos, los lectores de pantalla reciben 4 regiones `status` consecutivas anunciando lo mismo repetidamente (lo correcto es un único contenedor con `role="status"` / `aria-busy="true"` y `aria-hidden="true"` en las siluetas).
  - En `SkeletonTable.jsx` (líneas 79–101), cuando `soloFilas={true}` (el modo utilizado por `Dashboard`, `Incidencias`, `Inventario`, `Usuarios` y `Auditoria`), se devuelven únicamente `<tr>` sin `role="status"`, `aria-busy` ni texto `sr-only`, dejando a los usuarios de lector de pantalla sin notificación de carga en la tabla.
- **Usuario en dispositivo móvil abre `Mantenimientos.jsx`:**  
  Al no alternar a `modo="tarjetas"` en móvil (línea 303), el usuario ve brevemente una tabla horizontal comprimida de 5 columnas esqueleto que luego salta bruscamente a tarjetas verticales al llegar la respuesta del API Gateway.
- **Usuario pasa el cursor sobre filas esqueleto pensando que ya cargaron:**  
  `SkeletonTable.jsx` (línea 84) aplica `hover:bg-gray-50/40` sobre cada fila `<tr>` esqueleto, generando una señal visual interactiva engañosa sobre placeholders no clickeables (conviene además `pointer-events-none` o quitar el hover).
- **Uso defensivo ante props inválidas (`filas={0}`, `columnas={1}` o `columnas={2}`):**  
  En `SkeletonTable.jsx` (líneas 27–29 y 41–77), valores `<= 0` o `NaN` en `filas`/`columnas` producen una tabla completamente vacía sin aviso; con `columnas={1}` o `columnas={2}`, la lógica de `indiceColumna === 0 / 1` pisa la lógica de las últimas columnas (`cantidadColumnas - 2` / `- 1`).
- **Carga simultánea con filtro rápido en `Incidencias.jsx` / `Mantenimientos.jsx`:**  
  Si el usuario cambia rápidamente entre rangos de fechas o hace múltiples clics en «Actualizar», la sustitución total de la tabla por el skeleton en cada disparo multiplica el parpadeo en pantalla.

---

### TAL-206 — Guía Visual Interactiva de Usuario (Onboarding Tour para Técnicos)

**Veredicto general:** **Cumplido parcialmente (funcional en flujo con puntero, pero con bugs reales de accesibilidad por teclado, bucle de scroll y desviaciones respecto a PBAC puro / `casosdeuso.txt`).**  
Se implementó `UserTourGuide.jsx` (montado por portal con *spotlight* y adaptación móvil), el módulo de persistencia por usuario `userTourStorage.js` y la integración completa en `Layout.jsx` (activación en el primer inicio de sesión y botones de ayuda en Header y Sidebar), sin ninguna referencia al flujo descartado «Aprobar resolución». Sin embargo, se detectaron **fallos críticos en la navegación por teclado** (pulsar `Enter` con el foco sobre «Anterior», «Saltar recorrido» o «X» avanza al siguiente paso en lugar de ejecutar el botón enfocado, y falta *focus trap*), un bug de retroalimentación al llamar `scrollIntoView` dentro del listener `scroll`, acoplamiento innecesario al nombre del rol junto a `hasPermission()`, omisiones respecto a `casosdeuso.txt` y ausencia de pruebas unitarias.

---

#### 1. Evaluación del Objetivo y Criterios de Aceptación

##### Objetivo general y correspondencia con `casosdeuso.txt` / `TAL-222`
> *Implementar `UserTourGuide.jsx` integrado en `Layout.jsx` para activarse en el primer inicio de sesión, filtrando dinámicamente sus pasos con `hasPermission()` en estricta correspondencia con `casosdeuso.txt` y `TAL-222`, sin referenciar flujos descartados como «Aprobar resolución».*

- **Qué sí se cumple:**
  - `frontend-web/src/components/UserTourGuide.jsx`, `frontend-web/src/utils/userTourStorage.js` y su integración en `frontend-web/src/components/Layout.jsx` existen, se activan automáticamente en el primer inicio de sesión del usuario y no contienen ninguna mención a «Aprobar resolución» ni a `AprobacionReportante`.
  - Los pasos contemplan acciones reales de los 4 roles (reporte de incidencia, «Mis Asignadas» y diagnóstico, triaje/priorización, asignación a técnicos, agenda de mantenimientos, inventario, KPIs, reportes Excel, gestión de usuarios, cola offline y perfil).
- **Desviaciones respecto a PBAC puro y `casosdeuso.txt`:**
  1. **Acoplamiento a `nombreRol === '...'` en vez de PBAC puro:** En `frontend-web/src/components/UserTourGuide.jsx` (líneas 77–239), cada paso exige `nombreRol === '<ROL>' && hasPermission(...)`. Si existe un rol personalizado con permisos válidos de la matriz PBAC (como contempla `TAL-222` / `TAL-178`) o se ajusta la asignación de permisos a un rol en BD, el tour ignora esos permisos y solo muestra 3 pasos genéricos (Bienvenida, Cola Offline y Perfil).
  2. **Omisión de «Consultar Estado y Trazabilidad de Activo» para `REPORTANTE`:** Tanto `casosdeuso.txt` (líneas 20–22 y 57) como `TAL-222` y la descripción de `TAL-206` asignan la consulta de trazabilidad al rol `REPORTANTE`, y `Layout.jsx` (línea 128) sí le muestra el enlace `Trazabilidad` (`data-tour="nav-trazabilidad"`). No obstante, `UserTourGuide.jsx` (línea 67) excluyó este paso para `REPORTANTE` (en `docs/Sprint-3/semana-4/TAL-206-guia-visual-pagina-web-uso.md` se justificó diciendo que «no existe botón relacionado a QR», omitiendo el módulo de trazabilidad que sí está visible en el menú).
  3. **Omisiones menores para `SUPERVISOR` y `ADMINISTRADOR`:** En `ms-auth/prisma/seed.cjs` (línea 38) y `TAL-222`, `SUPERVISOR` tiene `incidencias:crear`, pero el tour no le presenta el reporte de incidencias; tampoco incluye un paso para el módulo `Auditoría` (`data-tour="nav-auditoria"`, `Layout.jsx` línea 130) en `ADMINISTRADOR`.
  4. **Anclajes repetidos en pasos consecutivos:** El `selectorObjetivo` `[data-tour="nav-incidencias"]` se repite en 2 pasos seguidos para `REPORTANTE`, 3 veces para `TECNICO` y 2 veces para `SUPERVISOR` (y `[data-tour="nav-dashboard"]` se repite 2 veces en `ADMINISTRADOR`), por lo que el spotlight no cambia de posición visual entre esos pasos. Además, los pasos de Trazabilidad verifican `hasPermission('incidencias:ver')` aunque `Layout.jsx` no exige ese permiso para mostrar `/trazabilidad`.

##### Criterio de Aceptación 1
> *Navegación paso a paso accesible por teclado y puntero con controles «Siguiente», «Anterior» y «Saltar recorrido».*

- **Estado:** **Cumplido con puntero / Incumplido en accesibilidad por teclado.**
- **Qué sí funciona:** Con mouse/táctil, los botones «Siguiente» / «Finalizar», «Anterior» (desde el paso 2), «Saltar recorrido» y el cierre `X` funcionan correctamente; las flechas `ArrowRight` / `ArrowLeft` y `Escape` también navegan/cierran el recorrido.
- **Por qué falla la accesibilidad por teclado:**
  - **Secuestro de la tecla `Enter` sobre todos los botones del tour (`UserTourGuide.jsx`, líneas 362–366):** la condición `if (evento.target.tagName !== 'BUTTON' || evento.target.closest('#contenedor-tour-guiado'))` evalúa siempre `true` para cualquier botón dentro del tour. Si un usuario de teclado navega con `Tab` hasta **«Anterior»**, **«Saltar recorrido»** o el botón **«X»** y pulsa `Enter`, el handler intercepta el evento (`preventDefault()`) y ejecuta `handleSiguiente()`, **avanzando al siguiente paso en vez de retroceder o saltar**.
  - **Ausencia de *focus trap* y gestión de foco:** El contenedor declara `role="dialog" aria-modal="true"` (líneas 450–451), pero no integra `useFocusTrap` (ya disponible en `frontend-web/src/hooks/useFocusTrap.js`), no mueve el foco al abrir el diálogo y no devuelve el foco al botón disparador al cerrarlo. Un usuario con `Tab` puede salir del modal e interactuar con controles del fondo (incluso «Cerrar Sesión»).

##### Criterio de Aceptación 2
> *Persiste el estado de finalización/omisión por usuario en `localStorage` para no repetirse intrusivamente en sesiones posteriores.*

- **Estado:** **Cumplido (con casos borde sin proteger).**
- **Por qué se cumple:** `frontend-web/src/utils/userTourStorage.js` guarda `inframe_tour_completed_${identificador} = 'true'` por usuario y `limpiarSesion()` en `frontend-web/src/services/authService.js` (líneas 111–115) conserva dicha marca tras el logout, evitando que el tour se vuelva a mostrar en sesiones futuras del mismo usuario en ese navegador.
- **Observaciones:**
  - `userTourStorage.js` (líneas 35 y 48) accede a `window.localStorage` sin `try/catch`; si el navegador bloquea `localStorage` o la cuota está llena (`SecurityError` / `QuotaExceededError`), lanza antes de `alCerrar()` impidiendo cerrar el tour.
  - Diferencia menor de precedencia de identificador: `Layout.jsx` (línea 26) usa `id || id_usuario || sub || correo || email`, mientras `userTourStorage.js` (líneas 14–20) usa `id || id_usuario || rut_o_id || correo || email || 'usuario_general'`.

##### Criterio de Aceptación 3
> *Puede volver a abrirse en cualquier momento desde un botón de ayuda accesible ubicado en `Layout.jsx`.*

- **Estado:** **Cumplido.**  
  `frontend-web/src/components/Layout.jsx` provee dos accesos claros y accesibles con `FiHelpCircle` y `aria-label="Abrir guía interactiva de usuario"`: uno en la barra superior (`Header`, líneas 348–361) y otro en el pie del Sidebar (líneas 310–324), incrementando `claveReinicioTour` para reiniciar el tour desde el paso 1 sin sobrescribir la persistencia previa.

---

#### 2. Limpieza y Calidad de Implementación

- **Aspectos positivos:**
  - Implementación nativa en React sin dependencias externas pesadas, usando `createPortal` para evitar conflictos de `z-index` y recorte de *spotlight* limpio mediante `box-shadow: 0 0 0 9999px rgba(3, 7, 18, 0.70)`.
  - Buena atención al diseño móvil (apertura coordinada del Sidebar `< 1024px` y posicionamiento ergonómico superior/inferior del popover `< 768px`).
  - Documentación completa y acorde a `AGENTS.md` en `docs/Sprint-3/semana-4/TAL-206-guia-visual-pagina-web-uso.md`.
- **Aspectos mejorables / deuda técnica:**
  - **Sin pruebas unitarias:** A pesar de que `TAL-206-guia-visual-pagina-web-uso.md` (línea 28) destaca el desacople de `userTourStorage.js` para permitir pruebas unitarias sin transpilación, no se creó ningún archivo `.test.mjs` para `userTourStorage.js` ni para el filtrado PBAC de `UserTourGuide.jsx`.
  - **Componente extenso y cargado síncronamente:** `UserTourGuide.jsx` tiene 580 líneas con el catálogo completo embebido dentro de `useMemo` y se importa de forma síncrona en `Layout.jsx` (línea 7) en vez de cargarse con `React.lazy` (sumando peso al chunk `Layout-*.js` incluso para usuarios recurrentes que ya completaron el tour).
  - **Clases CSS inexistentes:** `UserTourGuide.jsx` (línea 486) incluye `animate-in fade-in zoom-in-95` (de `tailwindcss-animate`, que no está instalado en `frontend-web/package.json`), resultando en clases muertas.
  - **Warning de `oxlint` en `Layout.jsx`:** El `useEffect` de auto-apertura (líneas 31–36) dispara el warning `react(set-state-in-effect)` al llamar `setEstaAbiertoTour(true)` síncronamente en el efecto.

---

#### 3. Errores Reales Detectados

1. **Tecla `Enter` secuestra los botones «Anterior», «Saltar recorrido» y «X» (`UserTourGuide.jsx`, líneas 362–366):**  
   La guarda `evento.target.tagName !== 'BUTTON' || evento.target.closest('#contenedor-tour-guiado')` siempre se cumple dentro del diálogo del tour, por lo que pulsar `Enter` sobre «Anterior» o «Saltar recorrido» dispara `handleSiguiente()` en vez de la acción del botón enfocado.
2. **Bucle de `scrollIntoView` dentro del listener `scroll` (`UserTourGuide.jsx`, líneas 274–297 y 319):**  
   `window.addEventListener('scroll', actualizarCoordenadasObjetivo, true)` ejecuta `actualizarCoordenadasObjetivo` en cada evento `scroll`, pero esa misma función primero mide `getBoundingClientRect()` (con la posición vieja) y después invoca `elemento.scrollIntoView({ behavior: 'smooth', block: 'nearest' })`. Si el usuario intenta scrollear con el tour abierto, cada desplazamiento vuelve a forzar `scrollIntoView` peleando contra el usuario y disparando eventos `scroll` encadenados.
3. **`useEffect` de teclado sin arreglo de dependencias (`UserTourGuide.jsx`, líneas 355–375):**  
   El `useEffect` carece de array de dependencias, por lo que remueve y vuelve a registrar `window.addEventListener('keydown', ...)` en cada re-render del componente (incluyendo cada frame de scroll o resize).
4. **Diálogo modal sin *focus trap* ni restauración de foco (`UserTourGuide.jsx`, líneas 448–455):**  
   Declara `role="dialog" aria-modal="true"` sin atrapar `Tab`/`Shift+Tab`, permitiendo enfocar y activar botones detrás del overlay oscuro.
5. **Acceso a `localStorage` sin `try/catch` (`userTourStorage.js`, líneas 35 y 48):**  
   En navegadores con almacenamiento restringido o cuota llena, `registrarFinalizacionRecorrido` arroja una excepción antes de llamar a `alCerrar()`, dejando al usuario atrapado con el tour abierto sin poder cerrarlo ni saltarlo.

---

#### 4. Manejo de Errores, Casos Borde y Riesgos ante Acciones Inesperadas

- **Usuario hace clic accidental fuera de la tarjeta en el paso 1:**  
  El backdrop completo ejecuta `onClick={handleSaltar}` (`UserTourGuide.jsx`, líneas 461 y 479), lo cual cierra el tour **y lo marca permanentemente como completado en `localStorage`**. Si el usuario solo rozó fuera del modal sin querer en su primer ingreso, nunca volverá a ver el onboarding salvo que descubra el botón `?`.
- **Pantalla de escritorio baja (ej. laptop 1366×768) en los pasos finales del Sidebar (`cola-sincronizacion`, `tarjeta-usuario`):**  
  `estiloPopover` (`UserTourGuide.jsx`, línea 418) usa un alto estimado fijo de `300px` (`altoVentana - 300`), pero la tarjeta real con título largo, descripción y barra de controles puede superar los `330–360px`, recortando parcialmente los botones inferiores fuera del viewport.
- **Usuario abre el tour desde el botón «Guía de Usuario» en el Sidebar en móvil:**  
  `Layout.jsx` (línea 313) cierra el Sidebar (`setIsMobileMenuOpen(false)`) al abrir el tour; si bien el paso 1 es centrado, en cuanto avanza al paso 2 el tour lo reabre y en el paso 1 el cierre súbito puede sentirse brusco. Además, no existe exclusión mutua si `ColaPendientesModal` está abierto simultáneamente.
- **Usuario cambia de tamaño de ventana de móvil a escritorio (o rota el teléfono) con el tour abierto:**  
  `esPantallaMovil` solo se evalúa al cambiar `pasoActual` (`UserTourGuide.jsx`, línea 303), no dentro del listener `resize`, por lo que al rotar el dispositivo entre portrait y landscape el menú lateral móvil puede quedar abierto o cerrado en estado inconsistente respecto al paso actual.
- **Usuario recorta/borra parcialmente `usuario` o `permissions` en `localStorage`:**  
  Si `usuario` llega `null`, `UserTourGuide` renderiza `"¡Bienvenido a InfraManager, Usuario!"` con rol `"USUARIO"` y 3 pasos genéricos (no crashea, pero al cerrar escribe `inframe_tour_completed_usuario_general = 'true'`).

---

### TAL-199 — Validación Final de Compatibilidad de Contrato OpenAPI con App Móvil

**Veredicto general:** **Cumplido parcialmente — el objetivo central de tener un contrato `openapi.yaml` único alineado 1:1 con los endpoints reales del API Gateway NO se cumple.**  
Aunque se implementaron varios acuerdos relevantes de la negociación con TI-IV (autenticación dual con `X-Client-Type: mobile`, filtro `?rol=TECNICO` en `/usuarios`, filtro `?prioridad=` y `id_tecnico_asignado` en `/incidencias`, alias `/clasificacion`, límite de 5 evidencias con `409`, preservación de `ms-notificaciones` *stateless* y redacción de `acta-compatibilidad.md`), una auditoría 1:1 entre `openapi.yaml` (`v1.6.0`), `api gateway/index.js` y los controladores de `ms-auth`, `ms-activos` y `ms-incidencias` revela **divergencias graves de rutas, esquemas de respuesta y seguridad** que provocarán errores `404` y `400` directos si la App Móvil de TI-IV implementa exactamente el contrato publicado.

---

#### 1. Evaluación del Objetivo y Criterios de Aceptación

##### Criterio de Aceptación 1
> *Existe un único contrato `openapi.yaml` canónico alineado 1:1 con los endpoints del API Gateway, el Diagrama MER Definitivo, el Diagrama de Casos de Uso (sin flujo de aprobación de reportante) y los acuerdos de la contraoferta con TI-IV.*

- **Estado:** **Incumplido.**
- **Qué sí cumple:**
  - `openapi.yaml` (`v1.6.0`) no contiene el flujo descartado de aprobación de reportante ni tablas ajenas al MER en `ms-notificaciones` (`ms-notificaciones/package.json` y `ms-notificaciones/src/app.module.ts` confirman arquitectura *stateless* AMQP + SMTP sin Prisma/BD).
  - Documenta los nuevos acuerdos `X-Client-Type: mobile`, `refreshToken` en body de `/auth/refresh`, `GET /usuarios?rol=`, `GET /incidencias?prioridad=`, `PATCH /incidencias/{id_incidencia}/clasificacion`, `POST /sincronizacion/lote`, `GET /estadisticas/tiempo-resolucion` y límite de 5 evidencias (`409`).
- **Por qué NO cumple el 1:1 ni la unicidad contractual:**
  1. **No existe un único `openapi.yaml`:** persisten **3 archivos** en el repositorio: `openapi.yaml` (`v1.6.0`), su copia duplicada `docs/openapi.yaml` (`v1.6.0`, idéntica pero no retirada) y una copia obsoleta **`frontend-web/src/services/openapi.yaml` en `v1.1.0`** (1,272 líneas).
  2. **7 rutas declaradas en `openapi.yaml` NO existen en el API Gateway ni en los microservicios (devuelven `404`):**
     - `GET /api/v1/activos/codigo-qr/{codigo_qr}` (`openapi.yaml`, línea 337 — también afirmada en `acta-compatibilidad.md`, línea 23): no existe en `ms-activos/src/activos.controller.ts`.
     - `POST /api/v1/ordenes-trabajo` (`openapi.yaml`, línea 936): no existe en `ms-incidencias/src/ordenes-trabajo/ordenes-trabajo.controller.ts` (el controlador solo expone `@Post('asignar')` y `@Post('diagnostico')`).
     - `GET /api/v1/roles` (`openapi.yaml`, línea 204): sin proxy en `api gateway/index.js` ni ruta en `ms-auth/src/auth/auth.controller.ts`.
     - `GET /api/v1/edificios`, `GET /api/v1/ubicaciones`, `GET /api/v1/categorias` y `GET /api/v1/estados-activo` (`openapi.yaml`, líneas 388–475): sin proxy en `api gateway/index.js` ni controladores en `ms-activos`.
  3. **Rutas reales exigidas por la descripción de TAL-199 están AUSENTES en `openapi.yaml`:**
     - `GET /api/v1/activos/validar-qr?codigoQr=...` (implementada en `ms-activos/src/activos.controller.ts`, línea 32) **no figura en `openapi.yaml`**.
     - `GET /api/v1/activos/redireccion-incidencia` (línea 45) **no figura en `openapi.yaml`**.
     - `GET /api/v1/activos/{id}/trazabilidad` (línea 64) **no figura en `openapi.yaml`**.
     - `POST /api/v1/auth/logout` y los alias `/autenticacion/*` tampoco existen como paths formales en `openapi.yaml` (solo menciones en texto de `summary`).
  4. **Esquemas de payload incompatibles con la respuesta/validación real del backend:**
     - `GET /api/v1/activos` (`openapi.yaml`, líneas 295–335) exige `busqueda` como `required: true` y promete un **`array` directo**, mientras `ms-activos/src/activos.controller.ts` (líneas 90–123) acepta `busqueda` opcional y retorna un **objeto paginado** `{ valido, total, totalItems, totalPages, currentPage, limit, datos: [...] }`.
     - `Incidencia` (`openapi.yaml`, líneas 1628–1668) omite `prioridad` e `id_tecnico_asignado` pese a ser acuerdos explícitos de TAL-199.
     - `NuevaIncidencia` (`openapi.yaml`, líneas 1669–1687) omite `prioridad` y declara `titulo.maxLength: 255`, cuando `ms-incidencias/src/incidencias/dto/crear-incidencia.dto.ts` (línea 22) y `ms-incidencias/prisma/schema.prisma` (línea 29) restringen `titulo` a **`100` caracteres**.
  5. **Acoplamiento de `ms-activos` hacia `ms-incidencias` no retirado:**  
     La descripción de TAL-199 pedía resolver el historial de fallas vía `GET /api/v1/incidencias?id_activo=...` **sin acoplar `ms-activos` hacia `ms-incidencias`**. Sin embargo, `ms-activos/src/activos.service.ts` (líneas 477–521 y 1340–1342) sigue realizando llamadas HTTP directas a `ms-incidencias` con un JWT sintético de `SUPERVISOR` al atender `GET /api/v1/activos/:id/trazabilidad`.

##### Criterio de Aceptación 2
> *Se verifica extremo a extremo el flujo móvil de autenticación, validación QR de activo, creación de incidencia, carga de evidencia en Cloudinary y consulta de estado.*

- **Estado:** **Cumplido parcialmente (sin evidencia E2E automatizada ni reproducible).**
- **Qué sí existe en backend:**
  - `ms-auth/src/auth/auth.controller.ts` (líneas 53–93 y 145–156) soporta login dual, `X-Client-Type: mobile` con `refreshToken` en JSON, renovación desde body y `GET /usuarios?rol=TECNICO`.
  - `ms-activos/src/activos.controller.ts` (línea 32) implementa `GET /activos/validar-qr?codigoQr=...`.
  - `ms-incidencias/src/incidencias/incidencias.controller.ts` e `incidencias.service.ts` implementan creación de incidencia, subida de hasta 5 evidencias (`409` al sexto intento) y consulta de estado/incidencias.
- **Por qué no está verificado extremo a extremo:**
  - No existe ninguna prueba E2E o de integración del flujo móvil completo (ni evidencia de ejecución con requests/responses reales en `acta-compatibilidad.md`).
  - De haber corrido una prueba guiada estrictamente por `openapi.yaml` (`GET /activos/codigo-qr/{qr}`, `POST /ordenes-trabajo`, `GET /activos` esperando array, o `titulo` de 150 caracteres), habría fallado inmediatamente.

##### Criterio de Aceptación 3
> *Se documenta el acta final de compatibilidad y acuerdos TI-II / TI-IV en `docs/Sprint-3/semana-4/`.*

- **Estado:** **Cumplido con imprecisiones factuales.**  
  Existe `docs/Sprint-3/semana-4/acta-compatibilidad.md`, pero es muy breve (35 líneas) y afirma como verificados hechos que no coinciden con el código actual:
  - Afirma en la línea 23 que existe `GET /api/v1/activos/codigo-qr/{codigo_qr}` (inexistente) y que la lectura de activos está **autenticada** (en realidad es pública sin JWT).
  - No incluye tabla de contraoferta/decisiones rechazadas (`ms-notificaciones` sin BD, descarte de `NOTIFICACIONES`/`DISPOSITIVOS`, descarte de «Aprobar resolución») ni evidencia de validación E2E.

---

#### 2. Limpieza y Calidad de Implementación

- **Aspectos positivos:**
  - Los cambios puntuales del commit `6919705` en `ms-auth` (`auth.controller.ts`, `auth.service.ts`, `user.repository.ts`) y `ms-incidencias` (`incidencias.controller.ts`, `listar-incidencias-query.dto.ts`) son limpios, acotados y respetan `PBAC` (`@RequirePermissions`).
  - `ms-notificaciones` conserva una arquitectura *stateless* limpia y fiel al MER.
  - `api gateway/index.js` soporta correctamente CORS móvil (`capacitor://localhost`, `ionic://localhost`, `http://localhost:8081`, `http://localhost:19006`) y rate limiting en ambas rutas de login (`/auth/login` y `/autenticacion/inicio-sesion`).
- **Aspectos mejorables / deuda técnica:**
  - `openapi.yaml` recibió actualizaciones parciales en su sección de cambios `1.6.0` sin auditar los paths antiguos heredados de `v1.1.0` (`codigo-qr`, `edificios`, `ubicaciones`, `categorias`, `estados-activo`, `roles`, `POST /ordenes-trabajo`), generando una falsa sensación de alineación 1:1.
  - Coexistencia de `docs/openapi.yaml` (copia exacta duplicada) y `frontend-web/src/services/openapi.yaml` (`v1.1.0` desactualizada).

---

#### 3. Errores Reales Detectados

1. **Endpoints de lectura de `ms-activos` expuestos públicamente SIN validación JWT (`ms-activos/src/permissions.guard.ts`, línea 24):**  
   `ActivosController` solo usa `@UseGuards(PermissionsGuard)` y `PermissionsGuard.canActivate` retorna `true` inmediatamente si `!requiredPermissions?.length`. Como `GET /activos`, `GET /activos/:id_activo`, `GET /activos/validar-qr`, `GET /activos/redireccion-incidencia` y `GET /activos/:id/trazabilidad` no tienen `@RequirePermissions(...)` y `ms-activos` no tiene `JwtAuthGuard`, **cualquier cliente sin JWT puede consultar todo el inventario y la trazabilidad de activos**, violando RNF4, `openapi.yaml` y `acta-compatibilidad.md`.
2. **Desfase severo de rutas entre `openapi.yaml` y el API Gateway / microservicios:**  
   7 rutas del contrato devuelven `404` real (`GET /activos/codigo-qr/{codigo_qr}`, `POST /ordenes-trabajo`, `GET /roles`, `GET /edificios`, `GET /ubicaciones`, `GET /categorias`, `GET /estados-activo`), mientras las rutas reales de QR y trazabilidad (`validar-qr`, `redireccion-incidencia`, `/{id}/trazabilidad`) no existen en el contrato.
3. **Desajuste de contratos de entrada/salida entre `openapi.yaml` y DTOs reales:**  
   - `GET /activos` devuelve un objeto paginado (`{ datos: [...] }`), no un array directo.
   - `NuevaIncidencia.titulo` permite `maxLength: 255` en el contrato pero `CrearIncidenciaDto` y Prisma rechazan `> 100` caracteres.
   - `Incidencia` y `NuevaIncidencia` no declaran `prioridad` ni `id_tecnico_asignado` en `components/schemas`.
4. **Filtro `?prioridad=` en `GET /api/v1/incidencias` es sensible a mayúsculas/tildes (`ms-incidencias/src/incidencias/dto/listar-incidencias-query.dto.ts`, líneas 14–18):**  
   A diferencia de `CrearIncidenciaDto` (que normaliza con `@Transform`), `ListarIncidenciasQueryDto` valida `@IsEnum(PrioridadIncidencia)` en bruto. Si la App Móvil envía `?prioridad=ALTA` o `?prioridad=Crítica`, el servidor responde `400 Bad Request`.
5. **Incompatibilidad de nombre de campo `url_evidencia` vs `url_cloudinary` en `POST /incidencias/:id/evidencias`:**  
   `CrearEvidenciaDto` (`ms-incidencias/src/incidencias/dto/crear-evidencia.dto.ts`, línea 14) únicamente acepta `url_evidencia` (no acepta el alias `url_cloudinary` en entrada, aunque sí devuelve ambos en salida). Si la App Móvil envía `url_cloudinary` según el MER o la descripción de TAL-199, recibe `400 Bad Request`.
6. **Validación débil de URL Cloudinary y mock silencioso en producción (`ms-incidencias/src/incidencias/cloudinary.service.ts`, líneas 94–111):**  
   `validarUrlEvidencia` solo comprueba `startsWith('https://')` (aceptando cualquier dominio externo arbitrario no Cloudinary), y `subirImagen` genera silenciosamente una URL ficticia `mockSecureUrl` con éxito `201` si faltan credenciales de Cloudinary en `.env`.

---

#### 4. Manejo de Errores, Casos Borde y Riesgos ante Acciones Inesperadas

- **App Móvil sigue `openapi.yaml` v1.6.0 al pie de la letra:**  
  Al escanear un QR llamando a `GET /api/v1/activos/codigo-qr/{qr}` o al asignar una orden llamando a `POST /api/v1/ordenes-trabajo`, recibirá `404 Not Found`; al parsear `GET /api/v1/activos` como array, fallará en tiempo de ejecución; al enviar un título de 120 caracteres o `?prioridad=ALTA`, recibirá `400 Bad Request`.
- **Asignación de técnico cuando el sistema supera los 50 usuarios (`ms-incidencias/src/ordenes-trabajo/ordenes-trabajo.service.ts`, líneas 108–146):**  
  `validarTecnicoEnAuth` consulta `/auth/usuarios?limit=50` **sin filtrar por `?rol=TECNICO`** (pese a que TAL-199 ya habilitó ese filtro!). Cuando existan más de 50 usuarios en la BD, cualquier técnico ubicado en la página 2+ será rechazado erróneamente con `404 Not Found ("El técnico seleccionado no existe")`.
- **Usuario de App Móvil envía `codigoQr` vacío o con espacios/caracteres especiales en `GET /activos/validar-qr`:**  
  `ActivosController.validarCodigoQr` sí responde ordenadamente con `400 Bad Request` o `404 Not Found`, pero al devolver `throw new NotFoundException(resultado)` entrega el objeto `{ valido: false, mensaje, ... }` en vez de los campos estándar del esquema `Error` (`statusCode`, `mensaje`, `message`, `timestamp`, `path`) acordados en `acta-compatibilidad.md` (sección 2.4), ya que `ms-activos` no registra un filtro global de excepciones OpenAPI como sí hace `ms-incidencias` (`OpenApiExceptionFilter`).
- **Usuario móvil con sesión expirada que intenta usar refresh token con `X-Client-Type: mobile`:**  
  El flujo funciona correctamente enviando `{ "refreshToken": "..." }` a `POST /api/v1/auth/refresh`, pero `ms-auth` no rota el `refreshToken` ni implementa lista de revocación en `/auth/logout` (solo borra cookies HTTP), por lo que en móvil un `refreshToken` robado o previo a un logout sigue siendo válido durante los 7 días completos hasta que expire o se elimine el usuario.
- **Caída de `ms-incidencias` al consultar trazabilidad en `ms-activos`:**  
  En `ms-activos/src/activos.service.ts` (líneas 518–520), el `catch` traga el error y devuelve `[]`, haciendo que `GET /activos/:id/trazabilidad` muestre historial sin incidencias sin indicar degradación parcial del servicio.

---

### TAL-178 — Capa de Registro de Auditoría de Transacciones en Gateway

**Veredicto general:** **Cumplido (implementación sólida, modular y bien probada, con debilidades puntuales en el chequeo real de salud, sanitización camelCase y clasificación/paginación de bordes).**  
Tarea cumplida pero con ciertas mejoras menores: desacopla la lógica en `api gateway/audit-logger.js`, cumple estrictamente el límite de sobrecarga `< 2 ms`, respeta el Diagrama MER Definitivo sin crear tablas nuevas, implementa PBAC auténtico (independiente del nombre de rol), coincide con el esquema `BitacoraAuditoriaResponse` de `openapi.yaml` y cuenta con pruebas automatizadas completas en verde (`api gateway/index.test.js`, líneas 994–1293). Los hallazgos detectados corresponden a mejoras de robustez, precisión de monitoreo y casos borde.

---

#### 1. Evaluación del Objetivo y Criterios de Aceptación

##### Criterio de Aceptación 1
> *Toda petición `POST`, `PUT`, `PATCH` y `DELETE` queda registrada en formato JSON estructurado con timestamp ISO 8601 añadiendo menos de 2 ms de sobrecarga.*

- **Estado:** **Cumplido.**
- **Por qué se cumple:**  
  - `api gateway/index.js` (líneas 233–266) mide la latencia con `process.hrtime.bigint()` en `onRequest` y registra la transacción en `onResponse` exclusivamente para `POST`, `PUT`, `PATCH` y `DELETE`.
  - `api gateway/audit-logger.js` construye la entrada estructurada con `id_auditoria`, `timestamp` (ISO 8601), `metodo`, `ruta` (normalizada `/api/v1/*` contemplando rutas duales Web/Móvil `/auth/*` y `/autenticacion/*`), `servicio_destino`, `accion`, `entidad`, `id_entidad`, `status_code`, `latencia_ms`, `ip_origen` y `usuario` (`id`, `email`, `rol`, `autenticado`) sin leer ni persistir cuerpos (`password`, `contrasena`) ni tokens.
  - Inserta en un buffer circular preasignado `O(1)` (`maxEntries` acotado entre `10` y `5000`), emite log JSON estructurado hacia `stdout` (Pino/Fastify) y despacha de forma no bloqueante (`queueMicrotask` + `AbortSignal.timeout`) el DTO `AuditoriaEventoDto` hacia `POST ${MS_NOTIFICACIONES_URL}/eventos/auditoria` → `auditoria.queue` (coincidiendo 100% con `ms-notificaciones/src/rabbitmq/dto/auditoria-evento.dto.ts`).
  - El benchmark en `api gateway/index.test.js` (líneas 1122–1143) verifica sobrecarga promedio `< 2 ms` y tolerancia total a caídas de `ms-notificaciones` / RabbitMQ (líneas 1146–1177).

##### Criterio de Aceptación 2
> *El endpoint `GET /api/v1/auditoria` entrega bitácora paginada/filtrable y estado de salud de los microservicios exigiendo JWT válido con el permiso administrativo correspondiente (`401`/`403` ante accesos no autorizados).*

- **Estado:** **Cumplido (con observación sobre la profundidad del health check).**
- **Por qué se cumple:**  
  - `api gateway/index.js` (líneas 349–373) y `AuditLogger.authorizeAuditAccess` (`api gateway/audit-logger.js`, líneas 412–480) validan criptográficamente el JWT (`HS256`, rechazando refresh tokens con `401`) y verifican permisos PBAC reales (`auditoria:ver`, `usuarios:gestionar` o `estadisticas:ver`) sin depender del nombre de rol, respondiendo `403` con el esquema `Error` oficial ante usuarios sin permiso (verificado en `api gateway/index.test.js`, líneas 1179–1293, incluyendo rol `OPERADOR_ESPECIAL` con permiso `usuarios:gestionar`).
  - `queryLogs` ofrece paginación (`page`, `limit` acotado `1..100`) y filtros combinables (`metodo`, `servicio`, `usuario`, `rol`, `accion`, `statusCode`, `desde`/`hasta`, `search`, `includeHealth`), y `checkMicroservicesHealth` consulta concurrentemente los 4 microservicios (`:3001` a `:3004`).

##### Criterio de Aceptación 3
> *No introduce tablas nuevas fuera del Diagrama MER Definitivo y respeta el esquema de respuestas y errores de `openapi.yaml`.*

- **Estado:** **Cumplido.**  
  Verificados los tres esquemas Prisma (`ms-auth/prisma/schema.prisma`, `ms-activos/prisma/schema.prisma`, `ms-incidencias/prisma/schema.prisma`) y `ms-notificaciones` (sin BD): no se agregó ninguna tabla ajena al Diagrama MER Definitivo. El contrato de `GET /auditoria`, `RegistroAuditoria`, `SaludMicroservicio` y `BitacoraAuditoriaResponse` en `openapi.yaml` (líneas 1156–1244 y 2003–2181) coincide con la respuesta real y con el esquema `Error` (`statusCode`, `mensaje`, `message`, `timestamp`, `path`).

---

#### 2. Limpieza y Calidad de Implementación

- **Aspectos positivos:**
  - Arquitectura bien modularizada en `api gateway/audit-logger.js`, clara, sin dependencias adicionales y preparada para contenedores efímeros con *read-only rootfs* (sin escribir archivos locales ni arriesgar crecimiento ilimitado de RAM).
  - Pruebas unitarias y de integración muy completas en `api gateway/index.test.js` (cubriendo sanitización de credenciales, buffer FIFO, resiliencia ante caída de RabbitMQ, PBAC real, paginación y filtros).
  - Excelente documentación en `docs/Sprint-3/semana-4/TAL-178-auditoria-transacciones-gateway.md`.
- **Aspectos mejorables / deuda técnica:**
  - `openapi.yaml` (líneas 1170–1230) no documenta todos los filtros soportados por `queryLogs` (`rol`, `accion`, `desde`/`startDate`, `hasta`/`endDate`), ni el formato `POST /eventos/auditoria` tiene protección interna en `ms-notificaciones`.
  - La información histórica de `GET /api/v1/auditoria` es volátil en memoria (`almacenamiento_efimero: true`) y el consumidor de `auditoria.queue` en `ms-notificaciones/src/rabbitmq/rabbitmq-consumer.service.ts` (línea 197) únicamente registra en `stdout` y hace `ack`; en despliegues con múltiples réplicas del API Gateway cada réplica tendría una bitácora distinta en memoria.

---

#### 3. Errores Reales y Debilidades Detectadas

1. **Chequeo de salud superficial que marca `UP` ante respuestas `401` o `404` (`api gateway/audit-logger.js`, líneas 625–638):**  
   `checkMicroservicesHealth` realiza `GET ${cleanBase}/` y considera operativo cualquier `response.status < 500`. Como `ms-activos` y `ms-notificaciones` no definen `GET /` (responden `404`) y `ms-incidencias` exige JWT global en `GET /` (responde `401`), esos microservicios se reportan `UP` con `codigo_http: 404` o `401` sin validar realmente que sus controladores, PostgreSQL o RabbitMQ estén sanos. Si un microservicio pierde conectividad a su base de datos pero su servidor HTTP sigue respondiendo `401`/`404` en `/`, el panel lo mostrará falsamente como `UP`.
2. **Sanitización incompleta de parámetros sensibles en *camelCase* o español alternativo (`api gateway/audit-logger.js`, líneas 6–7):**  
   `SENSITIVE_QUERY_KEY_REGEX` redacta `access_token`, `refresh_token`, `contrasena`, `password`, `token`, pero **no** cubre variantes frecuentes en el propio ecosistema como `accessToken`, `refreshToken`, `jwt`, `clave`, `contrasenia` o `bearer`. Si un cliente enviara accidentalmente `?refreshToken=...` o `?accessToken=...` en la URL, se registraría en texto plano en `entry.ruta`.
3. **Falso positivo de publicación en `RabbitmqPublisherService` cuando RabbitMQ cae (`ms-notificaciones/src/rabbitmq/rabbitmq-publisher.service.ts`, líneas 78–83):**  
   En `publicarAuditoria`, si `this.channel` es `undefined`, el `if (this.channel)` se omite pero la función igualmente retorna `true`, respondiendo `{ status: 'publicado' }` con `200 OK` al Gateway y ocultando la pérdida del evento en `auditoria.queue`. Además, `POST /eventos/auditoria` en `ms-notificaciones/src/notificaciones/notificaciones.controller.ts` (líneas 64–72) no exige autenticación interna.
4. **Prefijo `Bearer` sensible a mayúsculas y clasificación errónea de `POST /refresh`:**  
   - `extractRequestJwt` (`audit-logger.js`, línea 142) usa `startsWith('Bearer ')` estricto (rechaza `bearer ` con `401` en `GET /auditoria` y registra el actor como `ANONIMO` en mutaciones).
   - `classifyTransactionTarget` (`audit-logger.js`, líneas 103–124) clasifica `POST /api/v1/auth/refresh` y `/autenticacion/renovar-token` como `accion: 'CREACION'` (solo reconoce `/login` y `/logout`), y clasifica `/api/v1/estados-activo` bajo `api-gateway` en lugar de `ms-activos`.

---

#### 4. Manejo de Errores, Casos Borde y Riesgos ante Acciones Inesperadas

- **Usuario administrador refresca repetidamente `/auditoria` mientras un microservicio está caído o colgado:**  
  `checkMicroservicesHealth` no tiene caché TTL breve (ej. 5s); cada petición `GET /api/v1/auditoria` dispara 4 sondas HTTP en vivo con timeout de `2000 ms`. Si un servicio no responde (timeout), cada cambio de página o filtro en la UI tarda 2 segundos completos salvo que el cliente envíe explícitamente `includeHealth=false` (y pasar `includeHealth=0` no lo desactiva porque solo compara `!== 'false'`).
- **Usuario ingresa filtros malformados o fuera de rango en `GET /api/v1/auditoria`:**  
  - Fechas inválidas (`?desde=abc`) o códigos HTTP inválidos (`?statusCode=xyz`) se ignoran silenciosamente devolviendo resultados sin filtrar, en vez de informar error o devolver vacío.
  - Si un cliente solicita `?page=99` cuando solo existen 2 páginas, `safePage = Math.min(page, totalPages)` (`audit-logger.js`, línea 579) devuelve silenciosamente la página 2 repetida en lugar de `data: []`, lo que puede provocar bucles o duplicación en paginadores de scroll infinito.
- **Reinicio o escalado horizontal del API Gateway:**  
  Al reiniciarse el contenedor (o haber 2 instancias detrás de un balanceador), la bitácora en `GET /api/v1/auditoria` arranca vacía (`registros_en_buffer: 0`) o muestra conjuntos distintos en cada petición; la trazabilidad persistente depende exclusivamente de la recolección externa de `stdout` en Kubero.
- **Fallback inseguro de `JWT_SECRET` fuera de `NODE_ENV=production`:**  
  En `api gateway/audit-logger.js` (línea 187), si falta `JWT_SECRET` y `NODE_ENV !== 'production'`, recurre a `'super_secret_key_change_me'`, y en `authorizeAuditAccess` (línea 447) no exige explícitamente `payload?.tokenUse === 'access'` si `tokenUse` viniera omitido.

---

### TAL-179 — Vista de Bitácora de Auditoría y Estado de Servicios en Frontend

**Veredicto general:** **Cumplido (implementación muy limpia, accesible y alineada a PBAC y Kubero, con 2 bugs sutiles de estado en casos borde de interacción rápida y 1 incoherencia visual ante caída del Gateway).**  
La vista `Auditoria.jsx` y su servicio `auditoriaService.js` cumplen todos los criterios de aceptación con muy buena calidad de código, `0` errores y `0` advertencias en `oxlint` sobre sus archivos, pruebas unitarias pasando (`auditoriaService.test.mjs`), carga diferida (`React.lazy`) y protección granular PBAC alineada 1:1 con `TAL-178`. Los fallos detectados aparecen bajo acciones rápidas del usuario o degradación súbita del API Gateway.

---

#### 1. Evaluación del Objetivo y Criterios de Aceptación

##### Criterio de Aceptación 1
> *La vista renderiza fecha/hora, usuario, método y ruta `/api/v1/*`, microservicio destino, latencia (`ms`) y badge semántico del código HTTP.*

- **Estado:** **Cumplido.**
- **Por qué se cumple:**  
  Tanto en escritorio (`frontend-web/src/views/Auditoria.jsx`, líneas 722–847) como en tarjetas móviles apiladas (líneas 622–720), cada registro muestra fecha y hora (`es-CL` 24h), usuario responsable (correo o ID) con etiqueta de color por rol, badge semántico del método HTTP (`POST`, `PUT`, `PATCH`, `DELETE`), ruta `/api/v1/*` junto a acción e ID de entidad, microservicio destino, badge semántico del código HTTP (`2xx` verde, `3xx` azul, `4xx` ámbar, `5xx` rojo) y latencia formateada en `ms` (mostrando `N/D` cuando es nula sin falsos `0 ms`).

##### Criterio de Aceptación 2
> *Incluye buscador/filtros reactivos, tarjetas de salud operativa de los 4 microservicios del Diagrama de Componentes y botón de refresco manual.*

- **Estado:** **Cumplido.**
- **Por qué se cumple:**  
  - Filtros reactivos (`Auditoria.jsx`, líneas 477–596): búsqueda libre y filtro por usuario con *debounce* de `300 ms`, selectores de microservicio destino (`ms-auth`, `ms-incidencias`, `ms-activos`, `ms-notificaciones`, `api-gateway`), método HTTP y código de respuesta (familias y exactos), botón «Limpiar filtros» y filtro rápido al hacer clic sobre cada tarjeta de microservicio (`aria-pressed`).
  - Monitor de salud (`Auditoria.jsx`, líneas 323–448): resumen en vivo del API Gateway (`GET /api/v1/health` con latencia medida y uptime) más las 4 tarjetas operativas (`ms-auth`, `ms-incidencias`, `ms-activos`, `ms-notificaciones`) con estado `UP`/`DEGRADED`/`DOWN`, latencia y código HTTP, junto al botón «Actualizar ahora» (`boton-refrescar-auditoria`).

##### Criterio de Aceptación 3
> *El acceso a la ruta y su enlace en `Layout.jsx` se protegen mediante permisos granulares (`<ProtectedRoute requiredPermission="..." />` y `hasPermission()`), alineado con el modelo PBAC (`TAL-97` y `TAL-222`).*

- **Estado:** **Cumplido.**
- **Por qué se cumple:**  
  - `frontend-web/src/App.jsx` (líneas 26 y 91–93) importa `Auditoria` con `React.lazy` y protege `/auditoria` con `<ProtectedRoute requiredPermission={PERMISOS_AUDITORIA} />`.
  - `frontend-web/src/components/Layout.jsx` (línea 130) registra el enlace `Auditoría` con `requiredPermission: PERMISOS_AUDITORIA`, evaluado mediante `hasPermission(...)`.
  - `PERMISOS_AUDITORIA` (`['auditoria:ver', 'usuarios:gestionar', 'estadisticas:ver']` en `frontend-web/src/services/auditoriaService.js`, líneas 6–10) coincide 1:1 con `PERMISOS_AUDITORIA_PBAC` del API Gateway y funciona con el soporte de arreglos en `frontend-web/src/services/authService.js` (`hasPermission`, líneas 98–102) y `frontend-web/src/components/ProtectedRoute.jsx` (línea 13).

---

#### 2. Limpieza y Calidad de Implementación

- **Aspectos positivos:**
  - Excelente desacople entre vista (`Auditoria.jsx`) y capa pura de servicio/normalización (`auditoriaService.js`), sin URLs `localhost` hardcodeadas y con uso correcto de `skipGlobalErrorHandler: true` y `useOfflineCache: false` para no mostrar caché vieja ni redirigir a `/500`.
  - Cumple los estándares de accesibilidad (`aria-live="polite"`, `role="alert"`, etiquetas `sr-only` en todos los campos de filtro, jerarquía correcta de encabezados, `focus-visible`) y estándares de nomenclatura de `AGENTS.md`.
  - Buen manejo defensivo de `null`/`undefined` en `redondearMilisegundos` y `formatearDuracionUptime` (evitando el clásico `Number(null) === 0`), respaldado por `frontend-web/src/services/auditoriaService.test.mjs`.
  - Documentación completa en `docs/Sprint-3/semana-4/TAL-179-bitacora-estados-servicios.md`.
- **Aspectos mejorables / deuda técnica:**
  - `frontend-web/src/views/Auditoria.jsx` alcanza 915 líneas; conviene descomponer el monitor de salud y el panel de filtros/tabla en subcomponentes.
  - `auditoriaService.test.mjs` cubre funciones puras y chequeos regex sobre el código fuente, pero no prueba el comportamiento interactivo ni la concurrencia de estados de `Auditoria.jsx`.

---

#### 3. Errores Reales Detectados

1. **Bloqueo permanente del botón «Actualizar ahora» si el usuario filtra mientras un refresco manual está en curso (`Auditoria.jsx`, líneas 120–187 y 310):**  
   Al pulsar «Actualizar ahora», `consultarAuditoriaYSalud({ incluirSalud: true, esRefrescoManual: true })` activa `cargandoSalud = true` y `refrescandoManual = true` (deshabilitando el botón en la línea 310). Si antes de que esa petición termine (por ejemplo, 1–2 segundos mientras un microservicio caído alcanza timeout) el usuario cambia un filtro o página, se dispara una nueva consulta con `incluirSalud: false, esRefrescoManual: false` que incrementa `secuenciaConsultaRef.current`. Cuando termina la petición manual anterior, la guarda `if (secuenciaConsultaRef.current !== secuenciaActual) return;` (línea 152) retorna **sin ejecutar `setCargandoSalud(false)` ni `setRefrescandoManual(false)`**, y la nueva petición tampoco los limpia porque sus banderas son `false`. Como consecuencia, **el botón «Actualizar ahora» queda `disabled` y girando «Actualizando...» permanentemente** hasta recargar toda la página.
2. **Reinicio de página (`setPaginaActual(1)`) dependiente de un efecto secundario dentro del updater de `setState` (`Auditoria.jsx`, líneas 96–113):**  
   En el `useEffect` de *debounce*, la variable local `huboCambioTexto` se muta dentro del callback funcional `setFiltrosAplicados((estadoAnterior) => { ... huboCambioTexto = true; ... })` y se evalúa inmediatamente después (`if (huboCambioTexto) setPaginaActual(1)`). En React 19 (batching/render concurrente), no se garantiza que el updater se ejecute síncronamente antes de leer `huboCambioTexto`, por lo que al escribir un filtro de texto desde una página `> 1` puede omitirse el retorno a la página 1.
3. **Inconsistencia visual de salud si el API Gateway cae tras una carga inicial exitosa (`Auditoria.jsx`, líneas 156–178 y 254–271):**  
   Si la primera carga fue exitosa (`estadoServicios` quedó poblado con los 4 servicios en `UP`) y posteriormente cae el API Gateway y el administrador pulsa «Actualizar ahora», `saludGateway` pasa a `DOWN` mostrando el banner rojo de alerta, pero `estadoServicios` **no se limpia ni degrada** al rechazarse `promesaBitacora`. Así, el monitor muestra simultáneamente «API Gateway temporalmente no disponible» arriba y las 4 tarjetas de microservicios en verde `UP` con latencias obsoletas debajo.

---

#### 4. Manejo de Errores, Casos Borde y Riesgos ante Acciones Inesperadas

- **Código HTTP faltante o `0` clasificado visualmente como error de servidor `5xx` (`auditoriaService.js`, líneas 195–231 y 405):**  
  `normalizarRespuestaAuditoria` asigna `codigoHttp: Number(registro?.status_code) || 0`. En `obtenerEstiloCodigoHttp(0)`, como `Number.isFinite(0)` es `true` y `0` no cae en `200–499`, entra en el retorno por defecto final (`categoria: 'servidor'`, badge rojo), mostrando un `0` en rojo como si fuera un fallo `5xx` en vez de `N/D`.
- **Usuario cambia de filtro o página y falla la red:**  
  Al fallar `obtenerBitacoraAuditoria`, se despliega la alerta de error con botón «Reintentar», pero `registrosAuditoria` conserva en pantalla los registros del filtro/página anterior, lo que puede dar la impresión errónea de que esos resultados corresponden al nuevo filtro.
- **Usuario con token expirado en `localStorage` entra directamente a `/auditoria`:**  
  `frontend-web/src/components/ProtectedRoute.jsx` (líneas 6–11) solo verifica `Boolean(localStorage.getItem('token'))` en lugar de `isAuthenticated()`, permitiendo montar `Auditoria.jsx` momentáneamente antes de que `api.js` gestione el `401`/refresh.
- **Campo `ip_origen` normalizado pero oculto en UI:**  
  `auditoriaService.js` (línea 407) normaliza `ipOrigen`, pero `Auditoria.jsx` no lo expone ni en la tabla de escritorio ni en las tarjetas móviles (si bien no lo exigía explícitamente CA-1, es un dato útil de trazabilidad ya enviado por `TAL-178`).

---

### TAL-204 — Pruebas y Certificación de Accesibilidad Web (WCAG 2.1 AA)

**Veredicto general:** **Cumplido mayoritariamente (trabajo técnico amplio y serio sobre 31 archivos, aunque con restos de bajo contraste en componentes secundarios/desplegables y una regresión de teclado posterior introducida al integrar `TAL-206`).**  
Se resolvieron brechas reales de WCAG 2.1 AA en las 11 vistas activas (plus `Auditoria.jsx`), `Layout.jsx`, `Header.jsx`, `Login.jsx` y 6 modales mediante el nuevo hook `useFocusTrap.js`, *skip-to-content*, normalización de encabezados (`h1 → h2 → h3`), nombres accesibles ARIA y mejoras de contraste, con evidencia bien redactada en `docs/Sprint-3/semana-4/TAL-204-accesibilidad-web-wcag-2-1-aa.md`. Sin embargo, subsisten textos `text-gray-400` (`< 4.5:1`) en desplegables, modales y páginas de error no abiertas en el escaneo base, `OfflineActionModal.jsx` y `UserTourGuide.jsx` (agregado después en `TAL-206`) carecen de `useFocusTrap`, y la suite `accessibility.test.mjs` es puramente estática (regex).

---

#### 1. Evaluación del Objetivo y Criterios de Aceptación

##### Criterio de Aceptación 1
> *Un usuario puede autenticarse, navegar por `Layout.jsx` y completar los flujos habilitados por sus permisos PBAC utilizando exclusivamente el teclado.*

- **Estado:** **Cumplido en el flujo base, pero degradado posteriormente por `TAL-206` y con 2 modales/drawers sin trampa de foco.**
- **Qué sí se cumple:**
  - `frontend-web/src/Login.jsx`: se retiró `tabIndex={-1}` de `#toggle-password-btn`, agregando `aria-pressed={showPassword}`, `role="alert"` en errores/sesión expirada, `aria-live="polite"` en requisitos de contraseña y foco visible en todos los controles.
  - `frontend-web/src/components/Layout.jsx` y `Header.jsx`: incorporan enlace «Saltar al contenido principal» (`href="#contenido-principal"` → `<main id="contenido-principal" tabIndex={-1}>`), landmarks (`<aside aria-label="...">`, `<nav aria-label="...">`), `aria-expanded` / `aria-controls` en el menú móvil, cierre con `Escape` y anillos `focus-visible:ring-2`.
  - `frontend-web/src/hooks/useFocusTrap.js`: implementa correctamente el patrón W3C APG Dialog (foco inicial sin robar foco al escribir gracias a `onCloseRef`, trampa cíclica `Tab`/`Shift+Tab`, pila `activeTraps` para modales anidados, cierre con `Escape` y restauración de foco al cerrar), integrado en `ColaPendientesModal`, `ModalCierreMantenimiento`, `ModalPrevisualizadorImagen`, `ModalNuevaIncidenciaMobile` y los modales inline de `Inventario.jsx` y `Usuarios.jsx`.
- **Brechas y regresiones encontradas:**
  - **Regresión al primer ingreso por `UserTourGuide.jsx` (`TAL-206`, integrado tras `TAL-204`):** en el primer login de cualquier usuario se abre automáticamente `UserTourGuide`, que no usa `useFocusTrap` y secuestra `Enter` en todos sus botones (haciendo avanzar incluso cuando el foco está en «Anterior» o «Saltar recorrido»).
  - **`OfflineActionModal.jsx` sin `useFocusTrap`:** declara `role="alertdialog" aria-modal="true"` (líneas 205–206), maneja `Escape` y enfoca el botón confirmar, pero no atrapa `Tab`/`Shift+Tab` ni restaura el foco al cerrarse. Además, cuando `ModalCierreMantenimiento.jsx` (línea 113) abre `OfflineActionModal`, desactiva su propia trampa de foco dejando el diálogo sin contención de teclado.
  - **Menú móvil en `Layout.jsx` sin trampa/traslado de foco:** al abrir el sidebar en móvil (`< 1024px`), el foco permanece detrás del overlay en vez de entrar al menú lateral.

##### Criterio de Aceptación 2
> *Todos los controles icónicos e indicadores interactivos cuentan con nombre accesible verificable.*

- **Estado:** **Cumplido mayoritariamente (con detalles menores).**
- **Qué sí se cumple:** Botones icónicos, filtros, buscadores, indicadores de red (`NetworkStatusIndicator.jsx` con `role="status"` y `aria-live="polite"`), campana de notificaciones (`NotificacionesDropdown.jsx`), breadcrumbs (`aria-current="page"`), selects de prioridad/activos y tablas (`scope="col"`) exponen nombres accesibles claros e íconos decorativos marcados con `aria-hidden="true"`.
- **Detalles pendientes:**
  - `frontend-web/src/components/OfflineActionModal.jsx` (líneas 55–58) coloca `aria-label={config.iconDescription}` sobre un `<div>` sin `role="img"`, lo cual es inválido/ignorado por tecnologías de asistencia.
  - `SkeletonCard.jsx` y `SkeletonTable.jsx` (`TAL-205`) presentan inconsistencias de `role="status"` (múltiples live regions en tarjetas vs ausencia en `soloFilas`), y `PWAInstallBanner.jsx` mantiene `<aside role="banner">` con aviso moderado de landmark duplicado (documentado en el reporte de TAL-204).

##### Criterio de Aceptación 3
> *Cero violaciones críticas o serias reportadas por Axe DevTools / auditoría de accesibilidad Lighthouse, dejando evidencia en `docs/Sprint-3/semana-4/`.*

- **Estado:** **Cumplido en las 11 vistas base documentadas, pero aún existen nodos con contraste `< 4.5:1` (`text-gray-400`) en componentes secundarios/desplegables y vistas de error.**
- **Evidencia:** Existe el reporte detallado `docs/Sprint-3/semana-4/TAL-204-accesibilidad-web-wcag-2-1-aa.md` con tabla de línea base vs resultado final (`0` violaciones Axe WCAG 2.1 AA y `100/100` Lighthouse Accesibilidad en las 11 vistas) y pruebas E2E de teclado documentadas, aunque sin adjuntar los JSON/HTML crudos de Axe/Lighthouse.

---

#### 2. Limpieza y Calidad de Implementación

- **Aspectos positivos:**
  - `frontend-web/src/hooks/useFocusTrap.js` es limpio, bien comentado, soporta modales apilados (`activeTraps`) y corrigió adecuadamente el bug clásico de pérdida de foco al tipear (`commit 14f66d5`).
  - Correcciones sistemáticas y respetuosas con el resto de funcionalidades (`89/89` pruebas unitarias en verde incluyendo `frontend-web/src/accessibility.test.mjs`).
  - Documentación muy clara y transparente (incluso explica la excepción consciente de `PWAInstallBanner.jsx` respecto a `TAL-197`).
- **Aspectos mejorables / deuda técnica:**
  - **Suite de regresión solo estática:** `frontend-web/src/accessibility.test.mjs` valida únicamente expresiones regulares sobre el texto fuente de los `.jsx`; no ejecuta `axe-core` sobre un DOM renderizado ni detecta regresiones de accesibilidad introducidas por nuevas vistas/modales (como `TAL-206` o `TAL-205`).
  - **Clases de foco redundantes en `Login.jsx`:** varios controles de `frontend-web/src/Login.jsx` (líneas 186, 205, 220, 243, 268, 276, 306, 336) concatenan `focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring`, donde el `focus-visible:ring` final es redundante y puede alterar el grosor esperado del anillo.

---

#### 3. Errores Reales Detectados

1. **Violaciones residuales de contraste (`color-contrast < 4.5:1`, impacto *Serious* en Axe) en desplegables, modales y vistas de error:**  
   Permanecen textos legibles en `text-gray-400` (`~2.5:1` sobre fondo blanco/claro) en:
   - `frontend-web/src/components/BotonExportarExcel.jsx` (líneas 67 y 217 — encabezados del menú desplegable cuando el usuario lo abre).
   - `frontend-web/src/components/OfflineActionModal.jsx` (línea 236 — texto informativo inferior).
   - `frontend-web/src/components/ModalNuevaIncidenciaMobile.jsx` (línea 619 — texto de ayuda de evidencias).
   - `frontend-web/src/components/EvidenciaUploader.jsx` (líneas 138 y 385) e `ImageUploader.jsx` (línea 420).
   - `frontend-web/src/views/NotFound.jsx` (líneas 94 y 147), `ServerError.jsx` (líneas 122 y 143) y `ModoMantenimiento.jsx` (línea 190).
2. **`OfflineActionModal.jsx` y `UserTourGuide.jsx` excluidos de `useFocusTrap`:**  
   Dos diálogos modales activos (`role="alertdialog"` y `role="dialog"`) permiten escapar con `Tab` al fondo de la página y no restauran el foco al cerrarse; además `UserTourGuide` rompe la navegación con `Enter` en el primer login.
3. **Movimiento reducido incompleto (`prefers-reduced-motion`):**  
   Complementando lo hallado en `TAL-205`, las animaciones `animate-pulse` de esqueletos e íconos (`OfflineActionModal`, `ConnectivityBadge`, `CriticalAlertBanner`) y `animate-spin` no respetan `prefers-reduced-motion: reduce`.

---

#### 4. Manejo de Errores, Casos Borde y Riesgos ante Acciones Inesperadas

- **Usuario elimina un equipo (`Inventario.jsx`) o un usuario (`Usuarios.jsx`) usando solo teclado desde el modal de confirmación:**  
  Al confirmar la baja/eliminación, el modal se cierra y `useFocusTrap.js` (líneas 110–113) intenta restaurar el foco a `previousFocusRef.current` (el botón «Dar de baja»/«Eliminar» de esa fila). Si la fila se removió del DOM tras la operación, `document.contains(prev)` es `false` y el foco se pierde cayendo al `<body>` en lugar de reubicarse en `<main id="contenido-principal">` o el encabezado de la tabla.
- **Modal abierto sin controles enfocables activos (por ejemplo todos los botones `disabled` durante un `isSubmitting`):**  
  En `useFocusTrap.js` (líneas 58–60 y 82–85), si `focusables.length === 0`, intenta `container.focus()`, pero los contenedores de modal que no declaran `tabIndex={-1}` no reciben foco programático, dejando temporalmente el foco en el último elemento previo.
- **Usuario abre un menú desplegable (`BotonExportarExcel.jsx` o `NotificacionesDropdown.jsx`) y navega con teclado:**  
  `NotificacionesDropdown.jsx` cierra bien con `Escape`, pero el botón de `Login.jsx` en modo registro mantiene validación HTML nativa `required` junto con `disabled={!isFormValid}` en `#submit-btn` (línea 305): un usuario de lector de pantalla que intenta enviar el formulario con un campo incompleto encuentra el botón de envío deshabilitado sin un resumen de qué campo falta completar (salvo el error inline de `@uct.cl`).

---

### TAL-10 — Pruebas de Estrés y Optimización de Concurrencia

**Veredicto general:** **Cumplido parcialmente.**  
Se construyó una suite Artillery reproducible (`tests/load/`) y un informe técnico transparente y muy valioso en `docs/Sprint-3/semana-4/TAL-10-Informe-Pruebas-Estres.md` que efectivamente alimentó el diagnóstico de índices para `TAL-200`. Sin embargo, **el Criterio de Aceptación 2 se incumple** (el `HTTP 429` del API Gateway no devuelve el esquema `Error` oficial de `openapi.yaml` y las rutas duales de login permiten **10 intentos por IP** en vez de 5 al tener cuotas separadas), la corrida de verificación a `50 req/s` arrojó **12 errores `500` y `p95 = 3,011.6 ms`** sin que los scripts de Artillery los marquen como fallo ni se aplicaran optimizaciones de concurrencia, y los scripts PowerShell/JS tienen fragilidades importantes (UUIDs hardcodeados, `npx` en lugar de `pnpm`, procesos ocultos en Windows y contaminación sin limpieza de `incidencias_db`).

---

#### 1. Evaluación del Objetivo y Criterios de Aceptación

##### Criterio de Aceptación 1
> *El ecosistema en Docker sobrevive a ráfagas sostenidas de 50 peticiones/segundo en rutas operativas autenticadas con 0 caídas de contenedores (`502 Bad Gateway` / OOM).*

- **Estado:** **Cumplido con observaciones relevantes de estabilidad y entorno.**
- **Por qué se cumple parcialmente:**  
  `tests/load/artillery-concurrencia-50rps.yml` ejecuta 5 s de warmup (`10 → 50 req/s`) + 20 s sostenidos a `50 req/s` (`1,150` requests repartidos `30%` `POST /api/v1/incidencias`, `40%` `GET /api/v1/incidencias?page=1&limit=10`, `30%` `GET /api/v1/activos/validar-qr`), registrando `0` errores `502 Bad Gateway` y `0` reinicios OOM en los 6 contenedores Docker (`auth_db`, `activos_db`, `incidencias_db`, `rabbitmq`, `redis`, `ms-notificaciones`).
- **Observaciones críticas:**
  - En la corrida de verificación (`load-tests-starter.ps1`), el ecosistema devolvió **12 respuestas HTTP `500`** por timeouts inter-servicio (`~2,008 ms`) y `p95 = 3,011.6 ms` / `max = 4,273 ms` (`TAL-10-Informe-Pruebas-Estres.md`, líneas 53–56). Sobrevivir sin `502`/OOM no evita degradación severa ni errores `500` en escrituras concurrentes, y pese al título (*"y optimización de concurrencia"*) no se aplicó ninguna mejora de pool Prisma, timeouts ni concurrencia dentro de `TAL-10`.
  - Según `docker-compose.yml` y `start.ps1`, los 4 servicios principales (`api gateway`, `ms-auth`, `ms-incidencias`, `ms-activos`) corren como procesos Node locales en Windows, no en contenedores Docker, por lo que `docker stats` no midió su consumo real de CPU/RAM.
  - Para poder ejecutar `50 req/s`, `tests/load/load-tests-starter.ps1` (línea 12) eleva temporalmente `RATE_LIMIT_GLOBAL_MAX=100000` (sobre el default de `300 req / 15 min` en `api gateway/index.js`). En producción tras un NAT institucional, el tope real de `300 / 15 min` bloquearía tráfico legítimo en segundos.

##### Criterio de Aceptación 2
> *El Rate Limiter (`Throttler`) del Gateway contiene ráfagas sobre login devolviendo HTTP `429` con el esquema `Error` estándar del contrato OpenAPI.*

- **Estado:** **Incumplido en el formato `Error` OpenAPI y con fallo de seguridad en rutas duales.**
- **Por qué falla el esquema `Error` OpenAPI:**  
  `openapi.yaml` (líneas 1335–1365) exige que `429 DemasiadasSolicitudes` responda el esquema `Error` con los campos obligatorios **`statusCode`, `mensaje`, `message`, `timestamp` y `path`**. Sin embargo, `api gateway/index.js` (líneas 276–290, 454–459 y 476–481) registra `@fastify/rate-limit` **sin `errorResponseBuilder`**, por lo que devuelve la respuesta por defecto del plugin (`{ statusCode: 429, error: "Too Many Requests", message: "..." }`), **omitiendo `mensaje`, `timestamp` y `path`**.
- **Fallo de cuota duplicada entre rutas duales de login:**  
  En el propio informe (`TAL-10-Informe-Pruebas-Estres.md`, línea 9 y 63), sobre 20 peticiones pasaron **9** con `HTTP 401` (y 1 login previo en `run-load-tests.ps1`, sumando **10 intentos efectivos**!) antes de bloquear con `429`. La causa está en `api gateway/index.js` (líneas 448–483): `/api/v1/auth/login` y `/api/v1/autenticacion/inicio-sesion` usan dos registros de proxy independientes con instancias `RateLimitStore.child(...)` separadas, permitiendo a un atacante realizar **10 intentos por IP cada 15 minutos** en lugar de 5.

##### Criterio de Aceptación 3
> *Se documenta y adjunta el informe final de métricas (`p95`, `p99`, throughput y cuellos de botella detectados) en `docs/Sprint-3/semana-4/` y en la tarjeta de Jira.*

- **Estado:** **Cumplido en el repositorio** (`docs/Sprint-3/semana-4/TAL-10-Informe-Pruebas-Estres.md` incluye métricas `p50`/`p95`/`p99`, throughput, `docker stats`, colas RabbitMQ y el diagnóstico concreto de índices compuestos para `TAL-200`). *(La evidencia adjunta en Jira es externa al repositorio).*

---

#### 2. Limpieza y Calidad de Implementación

- **Aspectos positivos:**
  - Informe técnico honesto y bien estructurado en `docs/Sprint-3/semana-4/TAL-10-Informe-Pruebas-Estres.md`, explicando claramente la distribución bimodal (`p50 ~16 ms` vs `p95 ~3,011 ms`) derivada del doble `LEFT JOIN LATERAL` sin índices compuestos en `ms-incidencias`.
  - Uso de `processor.js` con cacheo de un único JWT (`fetchSeedToken` + `tokenPromise`) para no saturar el login durante la ráfaga de 50 req/s.
- **Aspectos mejorables / deuda técnica:**
  - **Incumplimiento de `AGENTS.md` sobre `pnpm`:** `tests/load/run-load-tests.ps1` (líneas 93 y 98) invoca `npx --yes artillery` (herramienta de `npm` con descarga en tiempo de ejecución desde internet) en vez de `pnpm dlx` o una dependencia declarada.
  - **Sin `config.ensure` ni validaciones de estado HTTP en Artillery:** ninguno de los `.yml` verifica códigos esperados ni umbrales de error (`vusers.failed` sale en `0` aunque haya 12 respuestas HTTP `500`!).
  - **Monitoreo parcial de colas RabbitMQ:** `run-load-tests.ps1` (líneas 76–79) inspecciona `incidencias_criticas` y `incidencias_criticas.dlq`, pero omite `notificaciones.queue`, `auditoria.queue` y `dead-letter.queue` (que también reciben ~350 eventos mutantes desde `AuditLogger` de `TAL-178` durante la prueba).
  - Typo menor en `tests/load/run-load-tests.ps1` (línea 100 repite el encabezado `=== 5.` dos veces).

---

#### 3. Errores Reales Detectados

1. **Respuesta `429 Too Many Requests` del Gateway incompatible con el esquema `Error` de `openapi.yaml` (`api gateway/index.js`, líneas 276–290):**  
   Falta `errorResponseBuilder` para incluir `mensaje`, `timestamp` y `path` obligatorios.
2. **Evasión parcial del límite anti-fuerza bruta entre `/auth/login` y `/autenticacion/inicio-sesion` (`api gateway/index.js`, líneas 448–483):**  
   Cada ruta mantiene un `RateLimitStore` aislado, permitiendo 10 intentos por IP cada 15 minutos en lugar de 5 (evidenciado en los propios resultados de `TAL-10`: `9` respuestas `401` + `1` login previo).
3. **UUIDs de activos hardcodeados en `tests/load/processor.js` (líneas 29–35):**  
   `ACTIVOS_SEED` fija 5 UUIDs estáticos en lugar de consultar `GET /api/v1/activos`; si la BD se recrea con nuevos UUIDs o se elimina alguno de esos equipos, `POST /api/v1/incidencias` deja de probar activos reales consistentes.
4. **Payload híbrido en `tests/load/artillery-rate-limit.yml` (líneas 18–19 y 27–28):**  
   Ambas rutas envían `{ correo: "reportante@uct.cl", password: "..." }` (mezclando español e inglés) en lugar de ejercitar `{ email, password }` en `/auth/login` y `{ correo, contrasena }` en `/autenticacion/inicio-sesion`, además de usar `reportante@uct.cl` mientras `run-load-tests.ps1` usa `reportante.demo@ejemplo.local`.
5. **Reinicio intrusivo y proceso oculto en `tests/load/load-tests-starter.ps1` (líneas 6–25):**  
   Mata el API Gateway abierto por `start.ps1`, espera arbitrariamente `Start-Sleep -Seconds 2` (sin verificar que el puerto `3000` haya levantado antes de correr Artillery), y en el `finally` relanza `node index.js` con `-WindowStyle Hidden`, dejando un proceso Gateway sin consola visible y sin validar `$LASTEXITCODE`.

---

#### 4. Manejo de Errores, Casos Borde y Riesgos ante Acciones Inesperadas

- **Contaminación permanente de `incidencias_db` tras ejecutar la suite:**  
  Cada ejecución inserta ~350 registros `"Prueba estres TAL-10 #..."` sin rutina de limpieza posterior ni bandera de entorno de prueba, saturando los listados reales de `Dashboard` e `Incidencias` para el desarrollador.
- **Ejecución del script si `api gateway` no está en puerto `3000` o tarda > 2 s en levantar:**  
  `load-tests-starter.ps1` falla en `run-load-tests.ps1` (línea 69) con error de conexión porque `Start-Sleep -Seconds 2` no verifica `/health` antes de arrancar.
- **Ataque distribuido (muchas IPs únicas) contra `api gateway/rate-limit-store.js`:**  
  `RateLimitStore` almacena contadores en un `Map` en memoria sin cota máxima de llaves (`maxKeys`) y limpia expirados cada 60 segundos; bajo una ráfaga desde decenas de miles de IPs falsificadas/distribuidas, puede crecer en memoria sin límite.
- **Ausencia de verificación de `5xx` en `artillery-concurrencia-50rps.yml`:**  
  Si en una regresión futura `ms-incidencias` o `ms-activos` devolvieran `500` en el 100% de las peticiones, Artillery terminaría con código de salida `0` y `vusers.failed = 0`, generando falsos positivos si se integra en CI.









