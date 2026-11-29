# Respuesta a Taller de Integración IV — Confirmación de Acuerdos v1.3.0 y Datos de Prueba

Perfecto, Quedamos alineados y ya aplicamos los ajustes acordados en el backend y en el contrato raíz **`openapi.yaml` (v1.3.0)**:

1. **Refresh token móvil sin cookies (`X-Client-Type: mobile`):**
   - Al llamar a `POST /api/v1/auth/login` enviando el header `X-Client-Type: mobile`, la respuesta JSON incluirá `refreshToken` (vigencia `7 días`) junto a `token` / `accessToken` (`15 minutos`) y `usuario`.
   - Para renovar, la app llama a `POST /api/v1/auth/refresh` enviando `{ "refreshToken": "<token>" }` y recibirá `{ "accessToken": "...", "permissions": [...] }`.
2. **Resto de acuerdos aplicados en `openapi.yaml` v1.3.0:**
   - Alias `PATCH /api/v1/incidencias/{id_incidencia}/clasificacion` (equivalente a `/prioridad`, con prioridad `critica` incluida y sin `409` al asignar técnico).
   - Validación de `titulo` alineada a `255` caracteres en el backend (y `100` en la app).
   - Campo opcional `comentario` (máx. 500 caracteres) en `PATCH /api/v1/incidencias/{id_incidencia}/estado` y expuesto en `GET /api/v1/incidencias/{id_incidencia}/historial` para la trazabilidad de RF6.
   - Respuesta paginada documentada en `GET /api/v1/usuarios`.

---

## Datos de prueba solicitados para teléfonos

### 1. URL pública del API Gateway (HTTPS)
- Actualmente estamos desarrollando el despliegue en **Kubero** (tarea de infraestructura en curso). Apenas quede arriba el dominio público con HTTPS se los compartimos de inmediato por este medio.

### 2. Usuarios de prueba por rol
Todos los usuarios base del seed tienen contraseña **`password123`**:

| Rol | Correo | Contraseña |
| :--- | :--- | :--- |
| `ADMINISTRADOR` | `administrador@uct.cl` | `password123` |
| `SUPERVISOR` | `supervisor@uct.cl` | `password123` |
| `TECNICO` | `tecnico@uct.cl` | `password123` |
| `REPORTANTE` | `reportante@uct.cl` | `password123` |

### 3. Activos de prueba con `codigo_qr`
Pueden probar `GET /api/v1/activos/validar-qr?codigoQr=<codigo_qr>` y el flujo de creación de incidencias con cualquiera de estos activos del seed:

| `codigo_qr` | Nombre del activo | Categoría | Ubicación |
| :--- | :--- | :--- | :--- |
| `UCT-PRJ-01` | Proyector Epson PowerLite | `AUDIOVISUAL` | Edificio C - Sala C101 |
| `UCT-PC-01` | Computador Dell OptiPlex | `COMPUTO` | Laboratorio TI 1 - Módulo 1 |
| `UCT-SW-01` | Switch Cisco Catalyst | `REDES` | Sala de Servidores |

Adjuntamos el archivo **`openapi.yaml` actualizado (`v1.3.0`)**. Apenas tengamos la URL HTTPS de Kubero se las hacemos llegar.

Saludos,  
Equipo Taller de Integración II
