# Aislamiento por Usuario y Limpieza de Borradores al Cerrar o Cambiar de Sesión (TAL-188)

**Fecha:** 29 de noviembre de 2026  
**Rama:** `fixes/incompletos`  
**Alcance:** `frontend-web`

---

## Resumen Ejecutivo

Se corrigió el manejo de borradores locales introducido en `TAL-188` (`useDraftState.js` + `localStorage`) para impedir que datos ingresados en formularios por un usuario permanezcan disponibles tras cerrar sesión, expirar la sesión o iniciar sesión con una cuenta distinta, manteniendo intacta su conservación cuando el mismo usuario atraviesa un bloqueo temporal por Kill Switch o renueva su token JWT.

---

## Causa Raíz

1. `useDraftState.js` almacenaba los borradores bajo claves globales `draft:<formId>:<field>` sin asociarlas al usuario autenticado.
2. Ninguno de los flujos de cierre de sesión o expiración (`authService.limpiarSesion`, `api.js`, `useWebSocket.js`) ni de cambio de cuenta (`authService.guardarSesion`) eliminaba las claves `draft:*` de `localStorage`.
3. `PlanificarMantenimientoForm.jsx` y `AsignarTecnico.jsx` no invocaban `clearDrafts(...)` tras un envío exitoso.
4. Sin validación del propietario activo dentro del efecto de persistencia, un componente montado durante el cierre de sesión podía reescribir sus valores en memoria de vuelta a `localStorage`.

---

## Solución Aplicada

- **Aislamiento y reactividad en `frontend-web/src/hooks/useDraftState.js`:**
  - Se incorporó `getDraftOwnerId()` para identificar al usuario actual (`id_usuario`, `id`, `sub`, `userId`, `correo` o `email`) y aislar las claves bajo el formato `draft:<ownerId>:<formId>:<field>`.
  - Se agregó `clearAllDrafts()` para purgar todas las claves con prefijo `draft:` (incluidas claves heredadas sin `ownerId`).
  - Se actualizó `clearDrafts(formId)` para limpiar tanto las claves aisladas del usuario actual como las claves heredadas de ese formulario.
  - `useDraftState` escucha `tecnico-cambiado` y `storage`, restablece el estado en memoria cuando cambia el propietario o finaliza la sesión y solo persiste en `localStorage` mientras la sesión activa coincida con el propietario del borrador.
- **Limpieza integral en el ciclo de vida de sesión:**
  - `frontend-web/src/services/authService.js`: `limpiarSesion()` ejecuta `clearAllDrafts()`; `guardarSesion()` limpia borradores previos únicamente si cambia el usuario autenticado (conservando borradores durante renovaciones del mismo usuario / Kill Switch).
  - `frontend-web/src/services/api.js`: ejecuta `clearAllDrafts(localStorage)` al fallar la renovación de token por sesión expirada.
  - `frontend-web/src/hooks/useWebSocket.js`: ejecuta `clearAllDrafts(storage)` cuando `renovarTokenCompartidoWs` recibe `401`/`403`.
- **Limpieza post-envío en formularios pendientes:**
  - `frontend-web/src/components/PlanificarMantenimientoForm.jsx` (`clearDrafts('mantenimiento')`).
  - `frontend-web/src/views/AsignarTecnico.jsx` (`clearDrafts('asignacion')`).

---

## Archivos Modificados

| Archivo | Cambios realizados |
| :--- | :--- |
| `frontend-web/src/hooks/useDraftState.js` | Aislamiento por `ownerId`, exportación de `clearAllDrafts`, actualización de `clearDrafts` y reseteo reactivo al cambiar/cerrar sesión. |
| `frontend-web/src/hooks/useDraftState.test.mjs` | Suite de 5 pruebas unitarias de aislamiento por usuario, limpieza en logout, cambio de usuario vs. refresh del mismo usuario y expiración WS (`401`). |
| `frontend-web/src/services/authService.js` | Limpieza de borradores en `limpiarSesion()` y al detectar cambio de usuario en `guardarSesion()`. |
| `frontend-web/src/services/api.js` | Limpieza de borradores en el manejo de expiración definitiva del refresh token. |
| `frontend-web/src/hooks/useWebSocket.js` | Limpieza de borradores en `renovarTokenCompartidoWs` ante respuestas `401`/`403`. |
| `frontend-web/src/components/PlanificarMantenimientoForm.jsx` | Llamada a `clearDrafts('mantenimiento')` tras planificar correctamente. |
| `frontend-web/src/views/AsignarTecnico.jsx` | Llamada a `clearDrafts('asignacion')` tras asignar correctamente. |

---

## Verificación

- **Pruebas unitarias (`frontend-web`):** 108/108 pruebas aprobadas (13 suites, incluyendo `useDraftState.test.mjs` y `killswitch.test.mjs`).
- **Compilación de producción (`vite build` + PWA):** completada sin errores (`dist/sw.js` generado con 49 entradas en precaché).
