# Migración y Adaptación de Fixes sobre `dev` (Máquina de 8 Estados)

**Fecha:** 29 de noviembre de 2026  
**Rama:** `fixes/incompletos-8-estados` (basada en `origin/dev` `19fc3b7`)  
**Alcance:** `ms-incidencias`, `frontend-web`

---

## Contexto de la Migración

La rama `origin/dev` (`19fc3b7`) ya incorpora:
- La refactorización completa a la máquina de **8 estados de incidencia** (`Pendiente de revisión`, `Clasificada`, `Asignada`, `En diagnóstico`, `En reparación`, `Resuelta`, `Verificada`, `Cerrada`).
- Los commits previos de seguridad en evidencias/eliminación de mocks (`7432b3b`), formato horario/UI (`42f48e5`) y endurecimiento WebSocket + validación de existencia de `id_activo` (`7107d8c`).

Sobre esa base limpia se migraron y adaptaron únicamente las correcciones faltantes sin generar conflictos ni regresiones con el flujo de 8 estados:

### 1. Habilitación de prioridades distintas a `media` (`baja`, `media`, `alta`, `critica`)
- **`frontend-web/src/components/FormularioReporteIncidencia.jsx` y `ModalNuevaIncidenciaMobile.jsx`:** Se incorporó el selector accesible (WCAG 2.1 AA) de prioridad (`Baja`, `Media`, `Alta`, `Crítica`, por defecto `media`) con respaldo en `useDraftState` y envío explícito de `prioridad` en `payloadApi`. Las nuevas incidencias siguen naciendo en el estado `1` (`Pendiente de revisión`) sin interferir con la transición supervisada hacia `Clasificada`.
- **`ms-incidencias/src/sincronizacion/sincronizacion.service.ts`:** `normalizarPrioridad()` ahora normaliza espacios/tildes/mayúsculas, admite `baja`, `media`, `alta` y `critica`, y rechaza valores inválidos con `BadRequestException` en lugar de degradarlos a `media`.
- **`ms-incidencias/src/prisma/prisma.service.ts`:** Se configuró `transactionOptions: { maxWait: 10000, timeout: 15000 }` para evitar fallos `500` intermitentes en transacciones durante arranque en frío.

### 2. Refuerzo de validación de activos y módulo WebSocket
- **`ms-incidencias/src/incidencias/incidencias.service.ts`:** En `validarExistenciaActivo`, se agregó el bloqueo (`HTTP 400`) cuando el activo consultado en `ms-activos` se encuentra en estado `DADO_DE_BAJA`.
- **`ms-incidencias/src/websockets/websockets.module.ts`:** Se importó explícitamente `AuthModule` para asegurar la inyección de `JwtService`.

### 3. Aislamiento por usuario y limpieza de borradores locales (`TAL-188`)
- **`frontend-web/src/hooks/useDraftState.js`:** Claves aisladas por propietario (`draft:<ownerId>:<formId>:<field>`), bloqueo de lectura/escritura sin sesión activa, `clearAllDrafts()`, limpieza dual (aislada + heredada) en `clearDrafts(formId)` y reseteo reactivo al recibir `tecnico-cambiado` o `storage`.
- **`frontend-web/src/services/authService.js`, `api.js` y `hooks/useWebSocket.js`:** Limpieza automática de todos los borradores en logout (`limpiarSesion`), expiración de refresh token (`401`/`403`) y cambio de usuario (`guardarSesion`), preservando borradores cuando el mismo usuario renueva token o atraviesa un Kill Switch.
- **`frontend-web/src/components/PlanificarMantenimientoForm.jsx` y `views/AsignarTecnico.jsx`:** Invocación de `clearDrafts(...)` tras envío exitoso, preservando íntegras las adaptaciones de la rama `dev` (como `formatearHoraChile` y los 8 estados).

---

## Archivos Modificados

| Archivo | Propósito |
| :--- | :--- |
| `ms-incidencias/src/websockets/websockets.module.ts` | Importación explícita de `AuthModule`. |
| `ms-incidencias/src/incidencias/incidencias.service.ts` | Rechazo `400` de activos `DADO_DE_BAJA` dentro de `validarExistenciaActivo`. |
| `ms-incidencias/src/incidencias/incidencias.service.spec.ts` | Pruebas de rechazo `DADO_DE_BAJA` y persistencia de prioridades `baja`, `alta` y `critica` en estado `Pendiente de revisión`. |
| `ms-incidencias/src/sincronizacion/sincronizacion.service.ts` | Normalización estricta de prioridades incluyendo `critica` y tildes. |
| `ms-incidencias/src/sincronizacion/sincronizacion.service.spec.ts` | Pruebas de prioridad `Crítica` y rechazo de prioridad desconocida en lote. |
| `ms-incidencias/src/prisma/prisma.service.ts` | Configuración de `transactionOptions` (`maxWait: 10000`, `timeout: 15000`). |
| `frontend-web/src/components/FormularioReporteIncidencia.jsx` | Campo accesible de prioridad y envío en `payloadApi`. |
| `frontend-web/src/components/ModalNuevaIncidenciaMobile.jsx` | Chips táctiles de prioridad y envío en `payloadApi`. |
| `frontend-web/src/hooks/useDraftState.js` | Aislamiento por usuario, `clearAllDrafts()` y reactividad ante logout/cambio de cuenta. |
| `frontend-web/src/hooks/useDraftState.test.mjs` | Suite de 5 pruebas de aislamiento y limpieza de borradores `TAL-188`. |
| `frontend-web/src/services/authService.js` | Limpieza de borradores en logout y cambio de usuario. |
| `frontend-web/src/services/api.js` | Limpieza de borradores al vencer el refresh token HTTP. |
| `frontend-web/src/hooks/useWebSocket.js` | Limpieza de borradores al vencer el refresh token WebSocket (`401`/`403`). |
| `frontend-web/src/components/PlanificarMantenimientoForm.jsx` | `clearDrafts('mantenimiento')` tras envío exitoso. |
| `frontend-web/src/views/AsignarTecnico.jsx` | `clearDrafts('asignacion')` tras asignación exitosa. |
