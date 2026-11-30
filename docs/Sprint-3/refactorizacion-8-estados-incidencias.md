# Bitácora Detallada de Refactorización: Ciclo de Vida de 8 Estados de Incidencias

Este documento registra paso a paso cada archivo creado o modificado durante la migración del ciclo de vida de incidencias desde el modelo previo de **4 estados** (`1: Reportada`, `2: Asignada`, `3: Resuelta`, `5: Rechazada`) hacia el modelo oficial de **8 estados** acordado con el equipo de la App Móvil (**TI-IV**), respetando el modelo PBAC (`TAL-222`), el contrato `openapi.yaml` y los lineamientos de despliegue stateless en Kubero.

---

## Catálogo Oficial de 8 Estados y Matriz de 10 Transiciones

| `id_estado` | `nombre_estado` | `orden` | `es_final` | Grupo operativo |
| :---: | :--- | :---: | :---: | :--- |
| `1` | `Pendiente de revisión` | `1` | `false` | Pendiente (`1–2`) |
| `2` | `Clasificada` | `2` | `false` | Pendiente (`1–2`) |
| `3` | `Asignada` | `3` | `false` | En proceso (`3–5`) |
| `4` | `En diagnóstico` | `4` | `false` | En proceso (`3–5`) |
| `5` | `En reparación` | `5` | `false` | En proceso (`3–5`) |
| `6` | `Resuelta` | `6` | `false` | Resuelta (`6–8`) |
| `7` | `Verificada` | `7` | `false` | Resuelta (`6–8`) |
| `8` | `Cerrada` | `8` | `true` | Resuelta / Terminal (`6–8`) |

| Transición | Rol (`roles_permitidos`) | Permiso PBAC (`permisos_requeridos`) | `requiere_comentario` | Ruta oficial |
| :---: | :--- | :--- | :---: | :--- |
| `1 → 2` | `["SUPERVISOR"]` | `["incidencias:clasificar_prioridad"]` | `false` | `PATCH /incidencias/{id}/clasificacion` o `/prioridad` |
| `1 → 3` | `["SUPERVISOR"]` | `["ordenes:asignar"]` | `false` | `POST /ordenes-trabajo` (o `/asignar`) |
| `2 → 3` | `["SUPERVISOR"]` | `["ordenes:asignar"]` | `false` | `POST /ordenes-trabajo` (o `/asignar`) |
| `1 → 8` | `["SUPERVISOR"]` | `["incidencias:cerrar"]` | `true` | `PATCH /incidencias/{id}/estado` |
| `3 → 4` | `["TECNICO"]` | `["ordenes:diagnosticar"]` | `false` | `PATCH /incidencias/{id}/estado` (y automático al guardar diagnóstico) |
| `4 → 5` | `["TECNICO"]` | `["incidencias:resolver"]` | `false` | `PATCH /incidencias/{id}/estado` |
| `5 → 6` | `["TECNICO"]` | `["incidencias:resolver"]` | `true` | `PATCH /incidencias/{id}/estado` o `PATCH /incidencias/{id}/resolver` |
| `6 → 7` | `["SUPERVISOR"]` | `["incidencias:verificar"]` | `false` | `PATCH /incidencias/{id}/estado` |
| `6 → 5` | `["SUPERVISOR"]` | `["incidencias:verificar"]` | `true` | `PATCH /incidencias/{id}/estado` |
| `7 → 8` | `["SUPERVISOR"]` | `["incidencias:cerrar"]` | `false` | `PATCH /incidencias/{id}/estado` |

---

## Registro Cronológico por Archivo Modificado

### Fase 1: PBAC (`ms-auth` y Guards OR en `ms-incidencias`)

- `ms-auth/prisma/seed.cjs`: archivo modificado (+4 líneas): Se incorporaron los permisos granulares `incidencias:verificar` (habilita `6 → 7` y `6 → 5`) e `incidencias:cerrar` (habilita `1 → 8` y `7 → 8`) en el catálogo `PERMISOS` y se asignaron exclusivamente al rol `SUPERVISOR` dentro de `ROLES_PERMISOS`. El rol `ADMINISTRADOR` conserva únicamente `incidencias:ver`, respetando `TAL-222` y la matriz de TI-IV sin alterar el esquema de tablas de `ms-auth`.
- `ms-incidencias/src/auth/permissions.decorator.ts`: archivo modificado (+5 líneas): Se creó el decorador `@RequireAnyPermission(...permissions)` con la clave de metadatos `ANY_PERMISSIONS_KEY` para declarar autorización con semántica lógica OR sin abandonar PBAC ni reintroducir `@Roles`.
- `ms-incidencias/src/auth/permissions.guard.ts`: archivo modificado (+27 / -4 líneas): Se extendió `PermissionsGuard` para evaluar tanto `@RequirePermissions` (lógica AND vía `.every()`) como `@RequireAnyPermission` (lógica OR vía `.some()`), permitiendo que `PATCH /incidencias/:id/estado` acepte tokens de `TECNICO` o `SUPERVISOR` y delegue la verificación exacta del permiso de cada flecha al servicio de dominio.

### Fase 2: Esquema Prisma, Semillas y Migración Idempotente (`1..8`)

- `ms-incidencias/prisma/schema.prisma`: archivo modificado (+1 línea): Se incorporó la columna opcional `comentario String? @db.Text` al modelo `HistorialEstados` (`HISTORIAL_ESTADOS`), según la Opción B acordada con TI-IV. No se modificó la tabla `ESTADOS_INCIDENCIA` (los atributos `es_final` y `orden` se calculan en la capa de respuesta).
- `ms-incidencias/prisma/seed.ts`: archivo modificado (reescritura del catálogo y migración): Se reemplazó el catálogo previo de 4 estados por los 8 estados oficiales con tildes (`1..8`) y se añadió una transacción de migración idempotente que detecta si la base conserva los IDs antiguos (`2=Asignada`, `3=Resuelta`, `5=Rechazada`) y remapea `HISTORIAL_ESTADOS` sin colisiones (`5→8`, `4→8`, `3→6`, `2→3`) antes de actualizar los nombres definitivos. Se retiró el borrado destructivo de los IDs `[4, 6]`.
- `seed.cjs`: archivo modificado (+132 / -61 líneas): Se actualizó la semilla de desarrollo raíz para poblar los 8 estados oficiales, capturar `supervisoresCreados` y generar las 20 incidencias de prueba distribuidas en todo el ciclo (`1..8`, incluyendo tanto cierre temprano `1→8` sin orden de trabajo como cierre completo `1→2→3→4→5→6→7→8` con comentarios realistas en `HISTORIAL_ESTADOS`).

### Fase 3 y Fase 4: Motor Central de 8 Estados, Endpoints, Métricas, Prioridad Dinámica y Sincronización Offline (`ms-incidencias`)

- `ms-incidencias/src/incidencias/estados-incidencia.config.ts`: archivo creado (248 líneas): Única fuente de verdad del ciclo de vida de 8 estados (`ESTADOS_INCIDENCIA_ID`, `CATALOGO_ESTADOS_INCIDENCIA` con `es_final` y `orden`, `TRANSICIONES_ESTADOS_INCIDENCIA` con las 10 transiciones completas, `PERMISOS_CAMBIO_ESTADO_PATCH`, y helpers puros de validación, enriquecimiento y suspensión de prioridad dinámica).
- `ms-incidencias/src/incidencias/dto/actualizar-estado.dto.ts`: archivo modificado (+16 / -4 líneas): Se agregó el campo opcional `comentario` (máx. 500 caracteres, `@SanitizeXss()`, sin espacios en blanco vacíos), manteniendo `motivo_rechazo` como alias retrocompatible.
- `ms-incidencias/src/incidencias/dto/clasificar-prioridad.dto.ts`: archivo modificado (+19 / -2 líneas): Se agregó el campo opcional `comentario` para que `PATCH /incidencias/{id}/clasificacion` y `/prioridad` acepten comentario sin rechazar con `400` y lo guarden en `HISTORIAL_ESTADOS` al transicionar `1 → 2`.
- `ms-incidencias/src/incidencias/dto/resolver-incidencia.dto.ts`: archivo creado (18 líneas): DTO para aceptar `comentario` en `PATCH /incidencias/{id}/resolver` (obligatorio al ejecutar la transición `5 → 6`).
- `ms-incidencias/src/incidencias/catalogos.controller.ts`: archivo modificado (+5 líneas): Se expuso `GET /estados-incidencia/transiciones` devolviendo la matriz completa de las 10 transiciones (`id_estado_origen`, `id_estado_destino`, `roles_permitidos`, `permisos_requeridos`, `requiere_comentario`).
- `ms-incidencias/src/incidencias/incidencias.controller.ts`: archivo modificado (+66 / -68 líneas): Se migró `PATCH /incidencias/:id_incidencia/estado` a `@RequireAnyPermission(...PERMISOS_CAMBIO_ESTADO_PATCH)`, se propagaron `comentario`, `permisosUsuario` y `@CurrentUser()` en `/estado`, `/prioridad`, `/clasificacion` y `/resolver`, y se propagó `Authorization` a `GET /incidencias/:id_incidencia/historial`.
- `ms-incidencias/src/websockets/incidencias.gateway.ts`: archivo modificado (+10 / -1 líneas): Se agregó `comentario?: string | null` a `IncidenciaActualizadaPayload` y `es_final`/`orden` a `NuevaIncidenciaPayload.estado`.
- `ms-incidencias/src/rabbitmq/interfaces/incidencia-evento.interface.ts`: archivo modificado (+1 línea): Se agregó `comentario?: string | null` a `IncidenciaActualizadaEvento`.
- `ms-incidencias/src/incidencias/incidencias.service.ts`: archivo modificado (+273 / -196 líneas): Se refactorizó la máquina de estados en `actualizarEstado()` sobre `TRANSICIONES_ESTADOS_INCIDENCIA` con validación exacta de permiso PBAC por flecha, `409 Conflict` para `id_estado` `2`/`3` o transiciones inválidas/terminales, `400 Bad Request` si falta `comentario` obligatorio, reapertura de `fecha_cierre` en devoluciones `6 → 5` y notificación a supervisores al pasar a `6 - Resuelta`; se enriqueció `listarEstados()`, `toApiIncidencia()` y `listarHistorial()` (`es_final`, `orden`, `comentario` y `usuario_cambio: { nombre, apellido }`); se automatizó `1 → 2` en `clasificarPrioridad()` guardando `comentario`; se restringió `resolverIncidencia()` estrictamente a `5 → 6` con `comentario` obligatorio; y se alineó `obtenerResumenMetricas()` a los grupos `1–2` pendientes, `3–5` en proceso, `6–7` resueltas y `8` cerradas.
- `ms-incidencias/src/ordenes-trabajo/ordenes-trabajo.service.ts`: archivo modificado (+54 / -23 líneas): Se actualizó `asignarTecnico()` para usar `ESTADOS_INCIDENCIA_ID.ASIGNADA` (`3`) y `esEstadoSinAsignacionPermitida` (`6, 7, 8`), y se automatizó la transición `3 → 4` (*En diagnóstico*) dentro de `actualizarDiagnostico()` cuando la incidencia se encuentra en estado `3`.
- `ms-incidencias/src/incidencias/prioridad-dinamica.service.ts`: archivo modificado (+4 / -10 líneas): Se conectó `esEstadoInactivo()` con `esEstadoSuspendidoPrioridadDinamica()` para mantener el escalamiento activo en `1–5`, suspendido en `6–7`, desactivado en `8` y reactivado automáticamente al regresar de `6 → 5`.
- `ms-incidencias/src/sincronizacion/sincronizacion.service.ts`: archivo modificado (+48 / -16 líneas): Se alineó `ejecutarActualizarEstado()` al catálogo `1..8` (eliminando el bloqueo obsoleto de IDs `4` y `6`), bloqueando `2` y `3` con `409`, verificando estado terminal `8`, validando la matriz de transiciones y guardando `comentario` en `HISTORIAL_ESTADOS`.

### Fase 5: Refactorización de Frontend Web (`frontend-web`)

- `frontend-web/src/constants/estadosIncidencia.js`: archivo creado (265 líneas): Módulo centralizado con el catálogo de los 8 estados (`ESTADOS_INCIDENCIA_ID`, `CATALOGO_ESTADOS_INCIDENCIA` con `orden`, `es_final` y `grupo`), la matriz de respaldo de 10 transiciones (`TRANSICIONES_ESTADOS_RESPALDO`), normalizadores sin tildes, agrupadores (`esEstadoPendiente`, `esEstadoEnProceso`, `esEstadoResueltoOCerrado`, `esEstadoTerminal`) y metadatos de botones por transición.
- `frontend-web/src/components/StatusBadge.jsx`: archivo modificado (reescritura del mapeo): Se incorporaron estilos accesibles WCAG AA y etiquetas con tildes para los 8 estados oficiales (`Pendiente de revisión`, `Clasificada`, `Asignada`, `En diagnóstico`, `En reparación`, `Resuelta`, `Verificada`, `Cerrada`) sin colapsarlos a 4, preservando los estados de activos y prioridades.
- `frontend-web/src/utils/realtimeIncidencias.js`: archivo modificado (+36 / -37 líneas): Se integró con `estadosIncidencia.js` para actualizar en vivo cualquier estado `1..8` con `id_estado`, `orden` y `es_final` sincronizados en las tarjetas KPI del Dashboard.
- `frontend-web/src/views/Dashboard.jsx`: archivo modificado (+45 / -31 líneas): Se adaptó el cálculo local y global de KPIs a la agrupación oficial `1–2` pendientes, `3–5` en proceso, `6–7` resueltas y `8` cerradas (mostrando el desglose en los subtítulos de las tarjetas KPI) y se normalizó el badge de filas con `obtenerNombreEstadoCanonico()`.
- `frontend-web/src/views/Incidencias.jsx`: archivo modificado (+88 / -78 líneas): Se reemplazaron las 4 píldoras fijas de estado por la UX acordada: píldoras rápidas (`Todas`, `Mis Incidencias`, `Mis Asignadas`) + selector desplegable `<select>` con los 8 estados oficiales y sus contadores reactivos; se retiró el flujo visual de rechazo y se habilitó el acceso directo al modal de resolución solo cuando la incidencia está en estado `5 - En reparación`.
- `frontend-web/src/components/ModalCierreMantenimiento.jsx`: archivo modificado (+40 / -276 líneas): Se retiró por completo el modo «Rechazar Incidencia» del técnico (reservando el descarte `1→8` y la devolución `6→5` al Supervisor); el cierre técnico ahora envía `{ comentario }` a `PATCH /incidencias/:id/resolver` y encola `id_estado: 6` con `comentario` en modo offline.
- `frontend-web/src/views/DetalleIncidencia.jsx`: archivo modificado (+345 / -126 líneas): Se integró la consulta en paralelo a `GET /incidencias/:id/historial` y `GET /estados-incidencia/transiciones`; se incorporó el campo de comentario opcional al clasificar prioridad (`PATCH /clasificacion`), la línea de tiempo de historial renderizando `usuario_cambio.nombre`, `usuario_cambio.apellido` y `comentario`, y el panel dinámico «Acciones del Ciclo de Vida» que habilita exactamente las transiciones válidas según PBAC (`hasPermission`), ownership técnico y solicitud de comentario obligatorio en `1→8`, `5→6` y `6→5`.
- `frontend-web/src/services/storage/offlineDb.js`: archivo modificado (+8 / -8 líneas): Se alineó `ESTADOS_CATALOGO_POR_DEFECTO` a los 8 estados oficiales con `orden` y `es_final`.
- `frontend-web/src/views/AsignarTecnico.jsx` y `frontend-web/src/views/DetalleOrden.jsx`: archivos modificados (+6 / -4 líneas): Se añadió `verificada` y `cerrada` a las guardas de estados bloqueados para asignación/cierre de orden.

### Fase 6: Contrato `openapi.yaml` y Especificación TI-IV

- `openapi.yaml`: archivo modificado (+136 / -27 líneas): Se documentaron los 8 estados (`1..8`) en `GET /incidencias`, se agregó el endpoint `GET /estados-incidencia/transiciones` con su esquema `TransicionEstado`, se enriqueció `EstadoIncidencia` con `es_final` y `orden`, se añadió `comentario` opcional en `CambioEstado`, `PATCH /incidencias/{id}/prioridad` y `PATCH /incidencias/{id}/clasificacion`, se documentó `409 Conflict` para transiciones inválidas o `id_estado` `2`/`3` por `PATCH /estado`, y se actualizó `HistorialEstado` con `usuario_cambio: { nombre, apellido }` y `comentario`.
- `docs/especificacion-estados-incidencias-ti4.md`: archivo modificado (actualización integral): Se reemplazó la especificación previa de 4 estados por el catálogo definitivo de 8 estados, matriz de 10 transiciones, permisos PBAC (`incidencias:verificar`, `incidencias:cerrar`) y reglas de validación para entrega al equipo de TI-IV.

### Fase 7: Actualización de Pruebas Automatizadas y Verificación

- `ms-incidencias/src/auth/permissions.guard.ts`: archivo modificado (+10 / -4 líneas): Se resguardó la lectura de metadatos `ANY_PERMISSIONS_KEY` filtrando destinos nulos en `ExecutionContext` para compatibilidad con mocks parciales en pruebas unitarias.
- `ms-incidencias/src/incidencias/incidencias.service.spec.ts`: archivo modificado (+185 / -133 líneas): Se actualizaron las pruebas de notificaciones, resumen global del Dashboard, eventos WebSocket/RabbitMQ y la máquina de estados al ciclo de 8 estados (`5→6`, `6→7`, `6→5`, `1→8`, `7→8`, bloqueo `409` en `2`/`3` y desde `8`, validación PBAC estricta y `listarTransicionesEstados()` con las 10 transiciones).
- `ms-incidencias/src/incidencias/incidencias.controller.spec.ts`: archivo modificado (+40 / -13 líneas): Se actualizó la verificación de delegación de `comentario` y usuario en `/prioridad` y `/resolver`, y la comprobación PBAC de `actualizarEstado` sobre `ANY_PERMISSIONS_KEY` (`PERMISOS_CAMBIO_ESTADO_PATCH`) sin `@Roles`.
- `ms-incidencias/src/sincronizacion/sincronizacion.service.spec.ts`: archivo modificado (+15 / -7 líneas): Se actualizaron los casos de concurrencia optimista (`TAL-193`) al estado `5 → 6` (*En reparación* → *Resuelta*) con `comentario` y estado terminal `8` (*Cerrada*).

---

## Resultados de Verificación

- `pnpm.cmd --dir "ms-incidencias" exec tsc -p tsconfig.build.json --noEmit`: **0 errores**.
- `pnpm.cmd --dir "ms-incidencias" run test`: **187/188** pruebas aprobadas (**18/19** suites; el único fallo corresponde al test preexistente de `KillSwitchGuard` en `incidencias.controller.spec.ts:218` afectado por el `.env` local).
- `pnpm.cmd --dir "ms-auth" run test`: **36/36** pruebas unitarias aprobadas (**6/6** suites unitarias; `db-test.spec.ts` requiere PostgreSQL activo en `localhost:5435`).
- `pnpm.cmd --dir "frontend-web" run test:unit`: **103/103** pruebas aprobadas.
- `pnpm.cmd --dir "frontend-web" run lint`: **0 errores** (38 advertencias preexistentes).

---

## Pasos Operativos para Aplicar en Local (`start.ps1`) y Kubero

1. **Base de datos `incidencias_db`:** ejecutar `pnpm --dir ms-incidencias exec prisma db push` (o migración equivalente) para crear la columna opcional `comentario` en `HISTORIAL_ESTADOS`, seguido de `pnpm --dir ms-incidencias exec prisma db seed` para ejecutar la migración idempotente de IDs (`5→8`, `3→6`, `2→3`) y cargar los 8 estados con tildes.
2. **Base de datos `auth_db`:** ejecutar `node ms-auth/prisma/seed.cjs` para insertar `incidencias:verificar` e `incidencias:cerrar` y asignarlos a `SUPERVISOR`.
3. **Sesiones activas:** los usuarios con rol `SUPERVISOR` deben volver a iniciar sesión (o renovar token) para que su JWT incluya los nuevos permisos `incidencias:verificar` e `incidencias:cerrar`.
4. **Kubero:** redesplegar `ms-auth`, `ms-incidencias` y `frontend-web` (el `api gateway` ya proxea `/api/v1/estados-incidencia*`, incluyendo `/transiciones`, sin cambios adicionales).
