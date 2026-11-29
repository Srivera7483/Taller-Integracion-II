# Correcciones de Seguridad WebSocket, Validación de Activos y Creación de Incidencias con Prioridades

**Fecha:** 29 de noviembre de 2026  
**Rama:** `fixes/incompletos`  
**Alcance:** `api gateway`, `ms-incidencias`, `frontend-web`

---

## Resumen Ejecutivo

Se auditó y corrigió el subsistema WebSocket de extremo a extremo, se cerró el vacío de integridad que permitía crear incidencias asociadas a un `id_activo` inexistente y se habilitó completamente la creación de incidencias con prioridades distintas a `media` (`baja`, `media`, `alta` y `critica`) tanto en los formularios del frontend como en la sincronización offline en lote.

1. **WebSocket (Autenticación, Autorización PBAC y Distribución de Eventos):** Se eliminó el modo *fail-open* fuera de pruebas unitarias, se restringió CORS en `ms-incidencias`, se corrigió la revocación de salas tras `reauth`, se protegió el puente compartido del API Gateway para que un `leave_room` individual no desconecte salas de otros usuarios y se eliminó la duplicación de emisiones en `emitirNuevaIncidencia`.
2. **Validación estricta de `id_activo`:** `IncidenciasService.crear` ahora valida obligatoriamente contra `ms-activos` (`GET /api/v1/activos/:id_activo`) que el activo exista (rechaza con `404` si no existe), que no se encuentre `DADO_DE_BAJA` (`400`) y falla en modo cerrado (`503`) si `ms-activos` no está disponible. La cabecera `Authorization` también se propaga en la sincronización por lote (`POST /api/v1/sincronizacion/lote`).
3. **Prioridades distintas a `media`:** Se incorporó el selector de prioridad (`Baja`, `Media`, `Alta`, `Crítica`) con persistencia de borrador y accesibilidad WCAG 2.1 AA en `FormularioReporteIncidencia.jsx` y `ModalNuevaIncidenciaMobile.jsx`, enviando `prioridad` en el payload de creación. Además, se corrigió `SincronizacionService.normalizarPrioridad` para admitir `critica` (y variantes con tilde/mayúsculas) y rechazar valores inválidos en lugar de forzar `media`. También se amplió `transactionOptions.maxWait` en `PrismaService` para evitar errores `500` intermitentes por arranque en frío del pool en entornos Windows/Docker.

---

## Detalle de Hallazgos y Soluciones

### 1. Autenticación, Autorización y Distribución de Eventos WebSocket

#### Hallazgos detectados
- **`ms-incidencias/src/websockets/websockets.module.ts` e `incidencias.gateway.ts`:**
  - `WebsocketsModule` no importaba explícitamente `AuthModule`.
  - Si `JwtService` no estaba inyectado, `IncidenciasGateway` operaba en modo *fail-open* (omitía la validación JWT, confiaba en `query.rol` y autorizaba cualquier sala).
  - La configuración CORS del gateway usaba `origin: '*'` junto a `credentials: true`.
  - `esSalaPermitida` permitía a coordinadores unirse a salas `rol_*` de otros roles, divergiendo de la política estricta del API Gateway.
  - `handleConnection` no auto-unía usuarios con permiso `incidencias:ver` a la sala `incidencias`.
  - `handleReauth` actualizaba `client.data.user` sin expulsar al socket de salas previamente unidas que ya no estuvieran autorizadas.
  - `emitirNuevaIncidencia` iteraba `this.server.to(sala).emit(...)` por cada sala en vez de encadenar `.to()`, generando emisiones duplicadas para clientes suscritos simultáneamente a `incidencias`, `coordinadores` y `edificio_*`.
- **`api gateway/index.js`:**
  - En `io.on('connection')`, existía un fallback anónimo (`{ sub: 'anonymous', ... }`) en vez de desconectar inmediatamente si faltaba `socket.data.user`.
  - `handleJoinRoom` capturaba la referencia inicial de `user` en una clausura obsoleta, por lo que no reflejaba cambios/revocaciones de permisos aplicados por `reauth`.
  - `reauth` no expulsaba al socket de salas que dejaban de estar autorizadas tras el cambio de token.
  - **Bug crítico del puente compartido:** `handleLeaveRoom` emitía `upstreamSocket.emit('leave_room', { room })` cada vez que un cliente abandonaba una sala, desuscribiendo al único socket puente del API Gateway incluso de salas globales (`incidencias`, `coordinadores`) o salas dinámicas con otros clientes activos.
  - Al conectar o reconectar `upstreamSocket` hacia `ms-incidencias`, no sincronizaba `incidencias`, `coordinadores` ni las salas dinámicas activas (`incidencia_*`, `edificio_*`), y no registraba errores `connect_error`.
  - `emitirNuevaIncidenciaBridge` omitía la sala `edificio_${payload.id_edificio}` al reenviar `nueva_incidencia`.
- **`frontend-web/src/hooks/useWebSocket.js`:**
  - Emitía por duplicado tanto `join_room` como `unirse_sala` (y tanto `leave_room` como `dejar_sala`) en cada suscripción/baja.
  - Enviaba `token`, `rol` y `userId` en los parámetros de query del handshake inicial además de `auth` y `Authorization`.

#### Soluciones aplicadas
- Importación explícita de `AuthModule` en `WebsocketsModule` y comportamiento *fail-closed* en `IncidenciasGateway` fuera del entorno de pruebas unitarias.
- Lista de orígenes CORS configurables por entorno (`CORS_ORIGINS` / `CORS_ALLOWED_ORIGINS`) en `IncidenciasGateway`.
- Alineación PBAC estricta en `rol_*`, auto-unión a `incidencias` con `incidencias:ver`, y expulsión automática de salas no autorizadas tras `reauth` tanto en API Gateway como en `ms-incidencias`.
- Lectura dinámica de `socket.data.user` en `handleJoinRoom` y desconexión inmediata en API Gateway si no existe usuario verificado.
- Protección del puente compartido (`upstreamSocket`): nunca abandona salas globales (`incidencias`, `coordinadores`), solo propaga `leave_room` para salas dinámicas (`incidencia_*`, `edificio_*`) cuando quedan sin suscriptores locales (`size === 0`), resincroniza todas las salas activas en cada evento `connect`, registra `connect_error` y distribuye `nueva_incidencia` también a `edificio_${id_edificio}`.
- Encadenamiento único de `.to(sala)` en `emitirNuevaIncidencia` para evitar duplicados multi-sala.
- Limpieza de emisiones redundantes y eliminación de `query.token`/`query.rol`/`query.userId` en el handshake inicial de `useWebSocket.js`.

---

### 2. Bloqueo de Creación de Incidencias con `id_activo` Inexistente

#### Causa raíz
`IncidenciasService.crear` persistía directamente `body.id_activo` en la tabla `INCIDENCIAS` sin comprobar su existencia en `ms-activos`, permitiendo registrar incidencias huérfanas con cualquier UUID sintácticamente válido. Además, `SincronizacionController` no reenviaba la cabecera `Authorization` hacia `SincronizacionService` -> `IncidenciasService.crear`.

#### Solución aplicada
- Se implementó `validarActivoExistente(idActivo, authHeader)` al inicio de `IncidenciasService.crear` (antes de abrir la transacción Prisma), consultando `GET ${MS_ACTIVOS_URL}/api/v1/activos/:id_activo`:
  - Respuesta `404` o payload sin activo válido -> `NotFoundException` (`HTTP 404`).
  - Activo con `estado === 'DADO_DE_BAJA'` -> `BadRequestException` (`HTTP 400`).
  - Fallo de red, timeout o error del servicio -> `ServiceUnavailableException` (`HTTP 503`), sin fallback silencioso.
  - Aprovecha la respuesta para precargar el edificio en `edificioPorActivoCache`.
- Se propagó `@Headers('authorization')` desde `SincronizacionController.sincronizarLote` hasta `SincronizacionService.procesarLote` y `ejecutarCrearIncidencia`, aplicando exactamente la misma validación al flujo offline en lote.

---

### 3. Habilitación de Creación de Incidencias con Prioridad Distinta a `media`

#### Causa raíz
1. **Frontend:** Tanto `FormularioReporteIncidencia.jsx` (web) como `ModalNuevaIncidenciaMobile.jsx` (móvil) carecían de control de selección de prioridad y enviaban `{ titulo, id_activo, descripcion }` sin el campo `prioridad`, provocando que toda incidencia creada desde la interfaz quedara fija en el valor por defecto `media`.
2. **Backend (Sincronización en lote):** `SincronizacionService.normalizarPrioridad` omitía el caso `'critica'`, no normalizaba tildes ni espacios (`'Crítica'`, `' ALTA '`) y degradaba silenciosamente valores no reconocidos a `PrioridadIncidencia.media`.
3. **Estabilidad en creación (Prisma/Windows):** `PrismaService` utilizaba el `maxWait` por defecto de 2 segundos en `$transaction`, provocando errores `500` intermitentes en frío ante latencias de resolución IPv6->IPv4 de `localhost` hacia Docker PostgreSQL.

#### Solución aplicada
- Se agregó el selector de prioridad (`Baja`, `Media`, `Alta`, `Crítica`, por defecto `media`) con persistencia en `useDraftState` y envío explícito de `prioridad` en `payloadApi` en:
  - `frontend-web/src/components/FormularioReporteIncidencia.jsx`
  - `frontend-web/src/components/ModalNuevaIncidenciaMobile.jsx`
- Se corrigió `SincronizacionService.normalizarPrioridad` para normalizar tildes/espacios/mayúsculas, soportar los 4 niveles (`baja`, `media`, `alta`, `critica`) y lanzar `BadRequestException` ante prioridades desconocidas.
- Se configuró `transactionOptions: { maxWait: 10000, timeout: 15000 }` en `ms-incidencias/src/prisma/prisma.service.ts`.

---

## Archivos Modificados

| Archivo | Cambios realizados |
| :--- | :--- |
| `api gateway/index.js` | Desconexión fail-closed sin usuario verificado, lectura dinámica de `socket.data.user`, revocación de salas en `reauth`, protección de `upstreamSocket` en `leave_room`/`disconnect`, resincronización de salas al reconectar puente, logging de `connect_error` y reenvío a `edificio_*` en `nueva_incidencia`. |
| `api gateway/index.test.js` | Nuevas pruebas de revocación PBAC tras `reauth`, aislamiento de `leave_room` en puente compartido y difusión a sala `edificio_*`. |
| `ms-incidencias/src/websockets/websockets.module.ts` | Importación explícita de `AuthModule`. |
| `ms-incidencias/src/websockets/incidencias.gateway.ts` | CORS restringido por orígenes permitidos, comportamiento fail-closed fuera de tests, alineación PBAC en `rol_*`, auto-unión a `incidencias`, expulsión de salas en `reauth` y encadenamiento `.to()` sin duplicados en `emitirNuevaIncidencia`. |
| `ms-incidencias/src/websockets/incidencias.gateway.spec.ts` | Pruebas de rechazo `rol_*` cruzado, expulsión de salas en `reauth` revocado y emisión única en `emitirNuevaIncidencia`. |
| `ms-incidencias/src/incidencias/incidencias.service.ts` | Implementación de `validarActivoExistente` en `crear` contra `ms-activos` (`404` si no existe, `400` si `DADO_DE_BAJA`, `503` fail-closed si `ms-activos` falla). |
| `ms-incidencias/src/incidencias/incidencias.service.spec.ts` | Pruebas unitarias de rechazo por activo inexistente (`404`), activo `DADO_DE_BAJA` (`400`), caída de `ms-activos` (`503`) y persistencia de prioridades `baja`, `alta` y `critica`. |
| `ms-incidencias/src/sincronizacion/sincronizacion.controller.ts` | Reenvío de cabecera `Authorization` a `procesarLote`. |
| `ms-incidencias/src/sincronizacion/sincronizacion.service.ts` | Reenvío de `authHeader` a `incidenciasService.crear` y corrección de `normalizarPrioridad` para admitir `critica`/tildes y rechazar prioridades inválidas. |
| `ms-incidencias/src/sincronizacion/sincronizacion.service.spec.ts` | Prueba de preservación de prioridad `Crítica` -> `critica`, propagación de `Authorization` y rechazo de prioridades inválidas en `207 Multi-Status`. |
| `ms-incidencias/src/prisma/prisma.service.ts` | Configuración de `transactionOptions: { maxWait: 10000, timeout: 15000 }`. |
| `frontend-web/src/hooks/useWebSocket.js` | Eliminación de emisiones duplicadas `unirse_sala`/`dejar_sala` y limpieza de `token`/`rol`/`userId` en query params del handshake inicial. |
| `frontend-web/src/components/FormularioReporteIncidencia.jsx` | Incorporación del campo accesible `Prioridad` (`baja`, `media`, `alta`, `critica`), estado en `useDraftState` y envío en `payloadApi`. |
| `frontend-web/src/components/ModalNuevaIncidenciaMobile.jsx` | Incorporación de chips táctiles de `Prioridad` (`baja`, `media`, `alta`, `critica`), estado en `useDraftState` y envío en `payloadApi`. |

---

## Verificación Realizada

### Pruebas Unitarias y Compilación
- **API Gateway (`node --test index.test.js`):** 37/37 pruebas aprobadas.
- **MS Incidencias (`jest`):** 19/19 suites (194/194 pruebas) aprobadas y compilación `nest build` exitosa sin errores.
- **Frontend Web (`node --test` + `vite build`):** 103/103 pruebas aprobadas y compilación de producción + Service Worker PWA generada sin errores.

### Validación en Vivo (HTTP + WebSocket sobre `http://localhost:3000`)
- Conexión WebSocket anónima rechazada con código `4401` (`Token de acceso requerido`).
- Conexión WebSocket autenticada como `REPORTANTE`: intento de `join_room` a `coordinadores` y `rol_ADMINISTRADOR` bloqueado (`denied: ["coordinadores", "rol_ADMINISTRADOR"]`).
- Puente `api gateway` <-> `ms-incidencias` conectado con salas sincronizadas (`incidencias`, `coordinadores`).
- `POST /api/v1/incidencias` con `id_activo` inexistente (`11111111-1111-4111-8111-111111111111`) rechazado con `HTTP 404` (`No existe un activo registrado con el ID '...'`).
- `POST /api/v1/incidencias` con activo real y prioridades `baja`, `alta` y `critica` respondieron `HTTP 201` persistiendo la prioridad exacta y entregando los eventos `nueva_incidencia` en tiempo real vía WebSocket sin duplicados.
