# Saneamiento Técnico: Restricción de Evidencias para Técnicos y Eliminación de Mocks/Fallbacks sin Persistencia Real

## 1. Resumen Ejecutivo

Este documento detalla las correcciones de seguridad, integridad de datos y saneamiento técnico aplicadas en la rama `fixes/incompletos` sobre los microservicios (`ms-incidencias`, `ms-activos`, `ms-notificaciones`), `docker-compose.yml` y el cliente web (`frontend-web`).

Se resolvieron dos problemáticas críticas:

1. **Control de propiedad (ownership) en carga de evidencias para técnicos:** Se impidió tanto en backend como en frontend que un usuario con rol `TECNICO` pueda añadir evidencias fotográficas a incidencias que no estén asignadas a su usuario.
2. **Eliminación de mockeos y fallbacks que devolvían datos ficticios o simulaban éxito sin persistencia real:** Se erradicaron todos los almacenes en memoria, semillas ficticias en producción, subidas simuladas de Cloudinary, envíos simulados de correo y persistencias locales en cookies/localStorage que hacían pasar por exitosas operaciones que nunca se guardaron en PostgreSQL.

---

## 2. Fix 1: Restricción de Carga de Evidencias para Técnicos (Backend + Frontend)

### Problema detectado
* Cualquier usuario con el permiso PBAC `evidencias:subir` —incluidos todos los usuarios con rol `TECNICO`— podía adjuntar fotografías a **cualquier** incidencia, incluso si estaba sin asignar o asignada a otro técnico.
* La brecha existía en tres vectores:
  1. Endpoints directos de `ms-incidencias` (`POST /api/v1/incidencias/:id_incidencia/evidencias` y `POST /api/v1/incidencias/:id_incidencia/evidencias/upload`).
  2. Sincronización masiva offline (`POST /api/v1/sincronizacion/lote` con acción `subir_evidencia`).
  3. Interfaz web (`DetalleIncidencia.jsx`, `FormularioReporteIncidencia.jsx` y `ModalNuevaIncidenciaMobile.jsx`), donde el botón y el cargador de evidencias dependían únicamente de `hasPermission('evidencias:subir')` sin validar asignación vigente.

### Cómo se solucionó

#### Backend (`ms-incidencias`)
1. **[`ms-incidencias/src/incidencias/incidencias.controller.ts`](../../../ms-incidencias/src/incidencias/incidencias.controller.ts):**
   * Se inyectó `@CurrentUser() usuario: JwtUser` en `crearEvidencia` y `uploadEvidencia`, propagándolo al servicio.
2. **[`ms-incidencias/src/incidencias/incidencias.service.ts`](../../../ms-incidencias/src/incidencias/incidencias.service.ts):**
   * En `crearEvidencia` (y `procesarYGuardarEvidencia`), si el rol normalizado del usuario autenticado es `TECNICO`, se ejecuta `verificarOwnershipTecnico(id, idUsuario)`, que consulta la `OrdenTrabajo` más reciente de la incidencia (`orderBy: [{ fecha_creacion: 'desc' }, { id_orden: 'desc' }]`).
   * Si la incidencia no tiene orden de trabajo vigente o `ultimaOrden.id_tecnico !== idUsuario`, se rechaza con **`403 Forbidden`** (`ForbiddenException`) antes de subir archivos o escribir en base de datos.
   * Los roles `REPORTANTE`, `SUPERVISOR` y `ADMINISTRADOR` conservan su comportamiento regido por PBAC (`evidencias:subir`).
3. **[`ms-incidencias/src/sincronizacion/sincronizacion.service.ts`](../../../ms-incidencias/src/sincronizacion/sincronizacion.service.ts):**
   * Se propagó el rol del usuario a `ejecutarSubirEvidencia`.
   * Cuando el rol es `TECNICO`, se valida dentro de la transacción que la última `OrdenTrabajo` pertenezca al técnico autenticado; en caso contrario lanza `ForbiddenException`, registrando la acción como `ERROR` en el lote `207 Multi-Status` sin crear la evidencia.

#### Frontend (`frontend-web`)
1. **[`frontend-web/src/views/DetalleIncidencia.jsx`](../../../frontend-web/src/views/DetalleIncidencia.jsx):**
   * Se normalizó el rol de la sesión actual (`esRolTecnico`) y se endureció `esTecnicoAsignado` para exigir coincidencia estricta por `id_tecnico` cuando existe técnico vigente (una incidencia sin asignar siempre evalúa a `false`).
   * Se calculó `puedeSubirEvidenciaEnIncidencia = puedeSubirEvidencia && (!esRolTecnico || esTecnicoAsignado)`.
   * Se ocultaron los botones `"Agregar Foto"`, `"Subir Evidencia"` y el componente `EvidenciaUploader` cuando `puedeSubirEvidenciaEnIncidencia` es `false`, mostrando un aviso claro al técnico no asignado.
   * Se añadió una guarda defensiva al inicio de `handleEvidenciaSubidaDesdeDetalle` para bloquear cualquier intento programático.
2. **[`frontend-web/src/components/FormularioReporteIncidencia.jsx`](../../../frontend-web/src/components/FormularioReporteIncidencia.jsx)** y **[`frontend-web/src/components/ModalNuevaIncidenciaMobile.jsx`](../../../frontend-web/src/components/ModalNuevaIncidenciaMobile.jsx):**
   * Dado que una incidencia recién reportada no tiene orden asignada todavía, cuando el usuario es `TECNICO` se deshabilita el adjunto de evidencias en ambos formularios con un aviso informativo y se omite el envío a `/evidencias`.

---

## 3. Fix 2: Eliminación de Mocks y Fallbacks sin Persistencia Real

### Problemas detectados y cómo se solucionó cada uno

| Módulo / Archivo | Problema / Error detectado | Solución aplicada |
|---|---|---|
| **`ms-activos/src/activos.service.ts`** | Contenía arrays hardcodeados en memoria (`SEMILLAS_ACTIVOS_BASE`, `HISTORIAL_TRAZABILIDAD_INICIAL`, `activosEnMemoria`, `eventosTrazabilidad`, `mantenimientosEnMemoria`). Ante fallos de PostgreSQL o tablas vacías devolvía activos/eventos ficticios y en `crearActivo`/`actualizarActivo` tragaba excepciones para simular éxito en RAM sin persistencia. | Se eliminaron todos los arrays en memoria, semillas y `permiteFallbackMemoriaEnPruebas`. Todos los métodos operan estrictamente contra PostgreSQL vía `PrismaService`, devolviendo `[]`/`0` cuando no hay registros y lanzando `ServiceUnavailableException` (503) cuando la BD no está disponible. |
| **`ms-incidencias/src/incidencias/cloudinary.service.ts`** | En entornos distintos de `production`, cuando faltaban credenciales de Cloudinary, fabricaba una URL falsa (`https://res.cloudinary.com/tu_cloud_name/image/upload/v.../archivo.jpg`) y la persistía como si la imagen hubiese sido subida. | Se eliminó la generación de `mockSecureUrl`. Si `!this.isConfigured()`, siempre lanza `BadGatewayException` indicando que Cloudinary no está configurado. |
| **`ms-incidencias/src/incidencias/exportar-incidencias.service.ts`** | Incluía un diccionario ficticio `SEMILLAS_ACTIVOS_FALLBACK` que inyectaba nombres de activos inventados en los reportes Excel/CSV si `ms-activos` no devolvía el activo. | Se eliminó `SEMILLAS_ACTIVOS_FALLBACK`; la exportación usa únicamente datos reales resueltos o conserva el `id_activo` real. |
| **`ms-notificaciones/src/mail/mail.service.ts`** y **`docker-compose.yml`** | En `development`/`test` o con `ALLOW_SMTP_FALLBACK=true`, creaba un transporte simulado `jsonTransport: true` y devolvía éxito falso con `messageId: 'mock-message-id'`. | Se eliminó el modo `jsonTransport` simulado, el fallback `'mock-message-id'` y la variable `ALLOW_SMTP_FALLBACK`. Sin configuración SMTP real el servicio deniega el envío y reporta fallo explícito. |
| **`frontend-web/src/services/cloudinaryService.js`** | Cuando faltaban credenciales en el frontend, simulaba progreso con `setInterval`/`setTimeout` y devolvía `{ public_id: 'cloudinary-mock-...', simulated: true }` con una URL `blob:`. | Se eliminó el bloque de simulación; si no hay credenciales activas lanza un `Error` explícito. |
| **`frontend-web/src/components/EvidenciaUploader.jsx`** y **`DetalleIncidencia.jsx`** | `EvidenciaUploader` ejecutaba la simulación de Cloudinary antes de entregar el archivo, y `DetalleIncidencia.jsx` usaba `previewUrl` (`blob:`) como respaldo en `urlFinal`, mostrando `"Evidencia fotográfica guardada exitosamente"` sin confirmación del backend. | `EvidenciaUploader` delega directamente la subida real en `await onFileLoaded(...)` (reflejando éxito o error real del backend). `DetalleIncidencia.jsx` exige una URL real devuelta por el servidor y lanza error si no existe. |
| **`frontend-web/src/services/incidenciasStorage.js`** y **`SelectorTecnicoSesion.jsx`** | Almacenaban incidencias, asignaciones, cierres y evidencias falsas en cookies con catálogos ficticios (`INCIDENCIAS_INICIALES`, `TECNICOS_EXISTENTES`, `Carlos Ruiz`) y exponían un selector para simular perfiles técnicos. | Se eliminaron ambos archivos por completo y se retiró `export * from './incidenciasStorage'` de `incidenciasService.js`. |
| **`frontend-web/src/components/FormularioReporteIncidencia.jsx`** | Tenía `mapaConocido` con UUIDs de demostración, sustituía activos inexistentes por un UUID fijo en offline (`3fa85f64-...`), tragaba errores HTTP (401/403/404/409/500) generando un ID falso `INC-xxxx` en cookie con toast de éxito y usaba `previewsFallback` (`blob:`). | Se eliminaron `mapaConocido`, el UUID fijo, `previewsFallback` y `saveIncidencia`. Ahora exige un UUID real de inventario, detiene y muestra errores reales del backend, y en modo offline encola la acción real `crear_incidencia` en IndexedDB mediante `encolarAccionSincronizable`. |
| **`frontend-web/src/components/ModalNuevaIncidenciaMobile.jsx`** | Contenía `ACTIVOS_FRECUENTES_BASE`, `mapaConocido`, `saveIncidencia`, `// Continuar con fallback local` (tragando todos los errores de `createIncidencia` y mostrando éxito con ID falso `INC-xxxx`) y fallback silencioso a `previewUrl` en evidencias. | Se eliminaron todos los mocks/fallbacks locales; el modal valida UUID real contra `/activos/validar-qr`, reporta errores reales de creación y subida de evidencias, y solo cierra con éxito tras persistencia confirmada en backend. |
| **`frontend-web/src/components/ModalCierreMantenimiento.jsx`** | En modo offline guardaba en una clave `localStorage` (`cola_ordenes_offline`) que ningún proceso leía ni sincronizaba, y aun así ejecutaba `onCierreExitoso({ estado: 'Resuelta' })` simulando el cierre. | Se reemplazó por `encolarAccionSincronizable({ tipo: 'actualizar_estado', ... })` en IndexedDB (`cola_acciones`) para sincronización real, sin simular cierre confirmado en el servidor. |
| **`frontend-web/src/views/DetalleOrden.jsx`** | Mostraba el identificador ficticio `'SRV-MAIL-01'` si faltaba el activo y validaba ownership técnico por coincidencia parcial de nombre. | Se reemplazó `'SRV-MAIL-01'` por `'Sin activo asociado'` y se exige coincidencia estricta por `tecnico_id === idUsuarioActual`. |

---

## 4. Verificación y Pruebas Ejecutadas

Se actualizaron los tests existentes para inyectar mocks controlados en capa de pruebas (sin depender de datos ficticios en código productivo) y se agregaron nuevos tests unitarios cubriendo:
* Rechazo `403 Forbidden` a técnicos no asignados en `crearEvidencia` y en sincronización por lote `subir_evidencia`.
* Aprobación a técnico titular de la orden vigente y a roles con permiso PBAC (`SUPERVISOR`/`REPORTANTE`).
* Rechazo de `CloudinaryService.subirImagen` sin credenciales reales (sin URL ficticia).
* Lanzamiento de `ServiceUnavailableException` en `ActivosService` cuando falta Prisma/BD y retorno de colecciones vacías ante BD vacía.
* Rechazo de envío en `MailService` cuando faltan credenciales SMTP en cualquier entorno.

### Resultados de compilación y pruebas

| Componente | Comando / Verificación | Resultado |
|---|---|---|
| **`ms-activos`** | `nest build` + Jest (`4 suites`) | ✅ Build OK · **41 / 41** tests |
| **`ms-incidencias`** | `nest build` + Jest (`19 suites`) | ✅ Build OK · **188 / 188** tests |
| **`ms-notificaciones`** | `nest build` + Jest (`9 suites`) | ✅ Build OK · **107 / 107** tests |
| **`frontend-web`** | `vite build` + `node --test` (`12 suites`) | ✅ Build OK · **103 / 103** tests |
| **`docker-compose.yml`** | `docker compose config --quiet` | ✅ Configuración válida |
| **Total global** | **44 suites de pruebas + 4 builds** | ✅ **439 / 439** pruebas pasando |
