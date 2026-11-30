# Modelo Entidad-Relación Definitivo (SCGI)

Este documento mantiene la definición canónica y versionada del **Modelo Entidad-Relación (MER)** de las tres bases de datos PostgreSQL de **Taller de Integración II**, sincronizada 1:1 con los esquemas Prisma y el contrato [openapi.yaml](../../openapi.yaml) (`v1.7.0`).

> **Actualización clave (`HISTORIAL_ESTADOS.comentario`):** Se incorpora la columna opcional `comentario TEXT NULL` en la tabla `HISTORIAL_ESTADOS` (migración `20261129221500_add_comentario_historial_estados`) para registrar notas de trazabilidad en transiciones de estado, clasificación, asignación y resolución (RF6), validada con un máximo de `500` caracteres y sanitización XSS en la capa API/DTO y devuelta en `GET /api/v1/incidencias/{id_incidencia}/historial`.

> **Nota sobre `ms-notificaciones`:** Es un microservicio *stateless* (consumidor AMQP / SMTP) sin tablas propias en PostgreSQL.

---

## Diagrama Entidad-Relación (`erDiagram`)

Fuente editable: [Diagrama mer definitivo.mmd](./Diagrama%20mer%20definitivo.mmd)

```mermaid
erDiagram
    ROLES {
        int id_rol PK
        varchar nombre_rol UK
    }

    PERMISOS {
        int id_permiso PK
        varchar nombre_permiso UK
        text descripcion "NULL"
    }

    ROLES_PERMISOS {
        int id_rol PK,FK
        int id_permiso PK,FK
    }

    USUARIOS {
        uuid id_usuario PK
        varchar rut_o_id UK
        varchar nombre
        varchar apellido
        varchar email UK
        varchar password_hash
        int id_rol FK
        timestamp fecha_creacion
        timestamp fecha_eliminacion "NULL"
    }

    ROLES ||--o{ ROLES_PERMISOS : "tiene"
    PERMISOS ||--o{ ROLES_PERMISOS : "asignado_a"
    ROLES ||--o{ USUARIOS : "agrupa"

    ACTIVOS {
        uuid id PK
        varchar codigo_qr UK
        varchar nombre
        enum categoria "AUDIOVISUAL | COMPUTO | REDES | ELECTRICO | MOBILIARIO | OTRO"
        varchar modelo "NULL"
        varchar numero_serie "NULL"
        varchar ubicacion
        enum estado "OPERATIVO | EN_MANTENIMIENTO | EN_REVISION | DADO_DE_BAJA"
        timestamptz fecha_registro
    }

    MANTENIMIENTOS_PREVENTIVOS {
        uuid id_mantenimiento PK
        uuid id_activo FK
        timestamp fecha_programada
        timestamp fecha_creacion
    }

    ACTIVOS ||--o{ MANTENIMIENTOS_PREVENTIVOS : "recibe"

    ESTADOS_INCIDENCIA {
        int id_estado PK "1..8"
        varchar nombre_estado
    }

    INCIDENCIAS {
        uuid id_incidencia PK
        uuid id_activo "Ref_ACTIVOS_DB"
        uuid id_reportante "Ref_AUTH_DB"
        varchar titulo "VARCHAR(100)"
        text descripcion
        enum prioridad "baja | media | alta | critica; NULL (Sin clasificar)"
        timestamp fecha_creacion
    }

    HISTORIAL_ESTADOS {
        uuid id_historial PK
        uuid id_incidencia FK
        int id_estado FK
        uuid id_usuario_cambio "Ref_AUTH_DB"
        text comentario "NULL; max 500 caracteres en API/DTO (RF6)"
        timestamp fecha_creacion
    }

    ORDENES_TRABAJO {
        uuid id_orden PK
        uuid id_incidencia FK
        uuid id_tecnico "Ref_AUTH_DB"
        text diagnostico_tecnico "NULL"
        timestamp fecha_creacion
        timestamp fecha_cierre "NULL"
    }

    TIPOS_EVIDENCIA {
        int id_tipo_evidencia PK
        varchar nombre_tipo
    }

    EVIDENCIAS {
        uuid id_evidencia PK
        uuid id_incidencia FK
        int id_tipo_evidencia FK
        varchar url_cloudinary "VARCHAR(500)"
        timestamp fecha_creacion
    }

    ESTADOS_INCIDENCIA ||--o{ HISTORIAL_ESTADOS : "define"
    INCIDENCIAS ||--o{ HISTORIAL_ESTADOS : "registra"
    INCIDENCIAS ||--o{ ORDENES_TRABAJO : "genera"
    INCIDENCIAS ||--o{ EVIDENCIAS : "adjunta"
    TIPOS_EVIDENCIA ||--o{ EVIDENCIAS : "categoriza"
```

---

## Detalle de `HISTORIAL_ESTADOS` (`incidencias_db`)

| Columna | Tipo PostgreSQL | Restricción | Descripción |
| :--- | :--- | :--- | :--- |
| `id_historial` | `UUID` | `PK`, `DEFAULT uuid()` | Identificador único del hito de transición. |
| `id_incidencia` | `UUID` | `FK -> INCIDENCIAS(id_incidencia)` (`ON DELETE CASCADE`) | Incidencia asociada al cambio de estado. |
| `id_estado` | `INTEGER` | `FK -> ESTADOS_INCIDENCIA(id_estado)` (`ON DELETE RESTRICT`) | Estado al que transicionó la incidencia (`1..8`). |
| `id_usuario_cambio` | `UUID` | `NOT NULL` *(Ref lógica `auth_db.USUARIOS`)* | Usuario responsable de ejecutar la transición. |
| **`comentario`** | **`TEXT`** | **`NULL`** *(validado `<= 500` caracteres, no solo espacios y sanitizado contra XSS en DTO/servicio)* | Nota de trazabilidad RF6. Opcional en transiciones generales y obligatoria en `1→8` (cierre temprano), `5→6` (resolución) y `6→5` (devolución a reparación). |
| `fecha_creacion` | `TIMESTAMP` | `NOT NULL`, `DEFAULT now()` | Marca temporal de registro del cambio de estado. |

### Índices de `HISTORIAL_ESTADOS`
- `HISTORIAL_ESTADOS_id_incidencia_idx (id_incidencia)`
- `HISTORIAL_ESTADOS_id_estado_idx (id_estado)`
- `HISTORIAL_ESTADOS_id_incidencia_fecha_creacion_id_historial_idx (id_incidencia, fecha_creacion DESC, id_historial DESC)`
