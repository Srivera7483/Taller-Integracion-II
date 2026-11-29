# Acta Final de Compatibilidad e Integración — Taller de Integración II y IV (`TAL-199`)

## 1. Propósito del Acuerdo
Consolidar **`openapi.yaml` (`v1.6.0`)** en la raíz del repositorio como **única fuente de verdad contractual** (retirando las copias duplicadas/obsoletas `docs/openapi.yaml` y `frontend-web/src/services/openapi.yaml`) entre **Taller de Integración II (Backend, API Gateway y Web Admin)** y **Taller de Integración IV (Aplicación Móvil)**, garantizando alineación 1:1 con el `API Gateway (:3000)`, el **Diagrama MER Definitivo** y el **Diagrama de Casos de Uso** sin introducir tablas ajenas ni flujos descartados.

---

## 2. Acuerdos Técnicos Homologados y Verificados 1:1

### 2.1 Autenticación Dual y Renovación Móvil sin Cookies (`ms-auth`)
- **Rutas duales soportadas y documentadas en Gateway, `AuthController` y `openapi.yaml`:**
  - `POST /api/v1/auth/login` y `POST /api/v1/autenticacion/inicio-sesion` (cuota compartida anti-fuerza bruta de 5 intentos por IP cada 15 min, aceptando `email`/`password` o `correo`/`contrasena`).
  - `POST /api/v1/auth/refresh` y `POST /api/v1/autenticacion/renovar-token`.
  - `GET /api/v1/auth/me` y `GET /api/v1/autenticacion/usuario-actual`.
  - `POST /api/v1/auth/logout` y `POST /api/v1/autenticacion/cerrar-sesion`.
- **Flujo móvil (`X-Client-Type: mobile`):**
  - Clientes **Web**: reciben `refresh_token` exclusivamente en cookie `HttpOnly; SameSite=Strict` (protegido frente a XSS).
  - Clientes **Móviles**: al enviar `X-Client-Type: mobile` en login, reciben `{ token, accessToken, refreshToken, usuario }` en el cuerpo JSON y renuevan sesión enviando `{ "refreshToken": "<token>" }` a `POST /api/v1/auth/refresh`.
- **Listado paginado de usuarios con filtro por rol:**
  - `GET /api/v1/usuarios?page=1&limit=15&rol=TECNICO` (protegido por PBAC `usuarios:ver`), insensible a mayúsculas/minúsculas.

### 2.2 Validación de Códigos QR, Trazabilidad e Inventario (`ms-activos`)
- **Protección JWT obligatoria (`RNF4`):** todos los endpoints de lectura y escritura de `ms-activos` validan criptográficamente el Bearer JWT (`401 Unauthorized` ante ausencia, expiración o intento de uso de refresh token), reservando `@Public()` únicamente a `/health`.
- **Rutas reales alineadas 1:1 en `openapi.yaml` y `ActivosController`:**
  - `GET /api/v1/activos` (paginado `{ valido, total, totalItems, totalPages, currentPage, limit, datos }` con `busqueda` opcional).
  - `GET /api/v1/activos/validar-qr?codigoQr=<qr>` y `GET /api/v1/activos/codigo-qr/{codigo_qr}`.
  - `GET /api/v1/activos/redireccion-incidencia?codigoQr=<qr>`.
  - `GET /api/v1/activos/{id_activo}` y `GET /api/v1/activos/{id_activo}/trazabilidad`.
- **Desacoplamiento de microservicios:** `ms-activos` expone únicamente datos de `ACTIVOS` y `MANTENIMIENTOS_PREVENTIVOS`; el historial de fallas del activo se consulta vía `GET /api/v1/incidencias?id_activo=<uuid>`.
- **CORS móvil:** orígenes híbridos habilitados en el API Gateway (`capacitor://localhost`, `ionic://localhost`, `http://localhost:8081`, `http://localhost:19006`).

### 2.3 Ciclo de Vida de 4 Estados, Órdenes, Evidencias y Lote Offline (`ms-incidencias`)
- **4 estados oficiales unificados:** `1: Reportada` -> `2: Asignada` -> `3: Resuelta` | `5: Rechazada` (`GET /api/v1/estados-incidencia`).
- **Creación y consulta de incidencias:** `NuevaIncidencia.titulo` acotado a `maxLength: 100` conforme a Prisma (`VARCHAR(100)`), `prioridad` normalizada (`baja`, `media`, `alta`, `critica`, insensible a mayúsculas y tildes tanto en body como en query `?prioridad=`) e `id_tecnico_asignado` expuesto en `Incidencia`.
- **Clasificación de prioridad dual:** `PATCH /api/v1/incidencias/{id_incidencia}/prioridad` y alias `PATCH /api/v1/incidencias/{id_incidencia}/clasificacion` (`incidencias:clasificar_prioridad`).
- **Órdenes de trabajo:** soportadas tanto en `POST /api/v1/ordenes-trabajo` como en `POST /api/v1/ordenes-trabajo/asignar` (`ordenes:asignar`), validando técnicos contra `/auth/usuarios?rol=TECNICO` con soporte multi-página.
- **Evidencias fotográficas (RF4):** hasta `5` evidencias HTTPS verificadas sobre dominio Cloudinary (`res.cloudinary.com`) por incidencia (`POST /api/v1/incidencias/{id_incidencia}/evidencias`, aceptando `url_evidencia` o `url_cloudinary`, y respondiendo `409 Conflict` al sexto intento).
- **Sincronización Offline en Lote (`TAL-192` / `TAL-193`):** `POST /api/v1/sincronizacion/lote` con éxito parcial aislado (`200` / `207 Multi-Status`) y control de concurrencia optimista (`409`).

### 2.4 Esquema Estándar de Errores y Seguridad en Tiempo Real
- Respuestas HTTP de error (`400`, `401`, `403`, `404`, `409`, `429`, `500`, `503`) homologadas en API Gateway, `ms-auth`, `ms-incidencias` y `ms-activos` con `statusCode`, `mensaje`, `message`, `timestamp` y `path`.
- Handshake WebSocket (`Socket.io`) autenticado con JWT, puente interno autenticado hacia `ms-incidencias`, aviso proactivo `token_expirado` 30s antes del vencimiento, reautenticación en caliente (`reauth`) y desconexión forzosa de sockets expirados no renovados.

---

## 3. Matriz de Contraoferta y Decisiones Arquitectónicas Acordadas con TI-IV

| Propuesta Inicial TI-IV | Decisión Final Homologada | Justificación Arquitectónica |
| :--- | :--- | :--- |
| Tablas `EDIFICIOS`, `UBICACIONES`, `CATEGORIAS`, `ESTADOS_ACTIVO` y rutas `/edificios`, `/ubicaciones`, `/categorias`, `/estados-activo`, `/roles` | **Descartadas del contrato `openapi.yaml`** | No forman parte del **Diagrama MER Definitivo** aprobado; `ACTIVOS` modela `estado` y `categoria` mediante enumeraciones tipadas y `ubicacion` como atributo descriptivo. |
| Tablas `NOTIFICACIONES` y `DISPOSITIVOS` con persistencia en `ms-notificaciones` | **Rechazada (se mantiene `ms-notificaciones` *stateless*)** | Preserva el Diagrama MER Definitivo y el diseño de contenedores efímeros en Kubero: alertas en vivo vía WebSocket (`Socket.io`) y avisos asíncronos vía RabbitMQ + SMTP. |
| Estado intermedio «Aprobar resolución» por parte del `REPORTANTE` | **Descartado** | El Diagrama de Casos de Uso oficial cierra el ciclo operativo en `Resuelta` (por Técnico/Supervisor/Admin) o `Rechazada` (por Supervisor/Admin). |
| Entrega de `refreshToken` en JSON para clientes móviles | **Aceptada bajo cabecera `X-Client-Type: mobile`** | Permite renovación nativa en Android/iOS sin debilitar la seguridad `HttpOnly` de la aplicación Web. |
| Alias `PATCH /incidencias/{id}/clasificacion`, `GET /activos/codigo-qr/{qr}` y `POST /ordenes-trabajo` | **Aceptados e implementados** | Garantizan compatibilidad directa con el cliente móvil manteniendo intactas las rutas usadas por el panel Web. |

---

## 4. Verificación Reproducible del Flujo Móvil Extremo a Extremo
1. **Login móvil:** `POST /api/v1/auth/login` con header `X-Client-Type: mobile` -> `200 OK` (`token`, `accessToken`, `refreshToken`, `usuario`).
2. **Renovación móvil:** `POST /api/v1/auth/refresh` con `{ "refreshToken": "<jwt>" }` -> `200 OK` (`accessToken`).
3. **Escaneo / validación QR:** `GET /api/v1/activos/validar-qr?codigoQr=ACT-2026-0001` y `GET /api/v1/activos/codigo-qr/ACT-2026-0001` con `Authorization: Bearer <token>` -> `200 OK` (`id_activo`, `codigo_qr`, `estado: "OPERATIVO"`).
4. **Reporte de incidencia:** `POST /api/v1/incidencias` (`titulo <= 100`, `prioridad: "alta"`) -> `201 Created` (`estado.nombre_estado: "Reportada"`).
5. **Carga de evidencia Cloudinary:** `POST /api/v1/incidencias/{id_incidencia}/evidencias` con `url_evidencia` / `url_cloudinary` HTTPS `res.cloudinary.com` -> `201 Created` (tope 5 evidencias, `409` en la 6ª).
6. **Consulta de estado e historial:** `GET /api/v1/incidencias?prioridad=ALTA&id_activo={id_activo}` y `GET /api/v1/incidencias/{id_incidencia}/historial` -> `200 OK`.
