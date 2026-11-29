# Especificación Oficial del Ciclo de Estados de Incidencias — Entrega para Taller de Integración IV

Este documento detalla el catálogo definitivo de estados en PostgreSQL (`ESTADOS_INCIDENCIA`), las reglas de transición por rol (`PBAC`), las restricciones de titularidad (*ownership*) y los estados finales vigentes en el backend (`ms-incidencias` + `ms-auth`) y en el contrato raíz `openapi.yaml` (`v1.6.0`).

---

## 1. Catálogo Oficial de Estados (`ID` y `Nombre`)

Consultable vía `GET /api/v1/estados-incidencia` (con JWT válido):

| `id_estado` | `nombre_estado` | Tipo en el Ciclo | ¿Es Estado Final? | Descripción Operativa |
| :---: | :--- | :--- | :---: | :--- |
| **`1`** | **`Reportada`** | Estado Inicial | No | Estado asignado automáticamente al crear una incidencia. Aún no tiene técnico responsable asignado. |
| **`2`** | **`Asignada`** | En Atención | No | La incidencia cuenta con una Orden de Trabajo activa y un técnico titular responsable de atenderla. |
| **`3`** | **`Resuelta`** | **Final (Éxito)** | **Sí (Terminal)** | El técnico asignado concluyó la intervención y solucionó la falla. Cierra automáticamente la Orden de Trabajo (`fecha_cierre`). |
| **`5`** | **`Rechazada`** | **Final (Desestimada)** | **Sí (Terminal)** | La incidencia fue desestimada tras revisión técnica (ej. falsa alarma, error de uso o duplicada). Cierra automáticamente la Orden de Trabajo (`fecha_cierre`). |

> **Importante sobre el salto de ID (`1, 2, 3` y `5`):** Los IDs **`4`** (*Cerrada*) y **`6`** (*Completada*) **no existen** en el catálogo activo porque la etapa histórica de "aprobación posterior a la resolución" fue retirada del alcance. El backend rechaza con `400 Bad Request` cualquier intento de enviar `id_estado: 4` o `id_estado: 6`. **`Rechazada` conserva el `id_estado: 5`**.

### Ejemplo exacto de respuesta en `GET /api/v1/estados-incidencia`
```json
[
  { "id_estado": 1, "nombre_estado": "Reportada" },
  { "id_estado": 2, "nombre_estado": "Asignada" },
  { "id_estado": 3, "nombre_estado": "Resuelta" },
  { "id_estado": 5, "nombre_estado": "Rechazada" }
]
```

---

## 2. ¿Cuál es el Estado Final?

El ciclo de vida posee **dos estados finales (terminales)** mutuamente excluyentes, sin pasos posteriores de aprobación ni reapertura:

1. **`3 — Resuelta` *(Estado final estándar / flujo nominal)*:** Indica que la avería fue reparada satisfactoriamente.
2. **`5 — Rechazada` *(Estado final alternativo / desestimación)*:** Indica que la solicitud se cerró sin reparación por no corresponder a una falla efectiva.

Una vez que una incidencia alcanza **`3` (`Resuelta`)** o **`5` (`Rechazada`)**:
- Queda **bloqueada de forma permanente** frente a nuevos cambios de estado o reasignaciones (`400 Bad Request` en peticiones en línea y `409 Conflict` en sincronización offline en lote).
- Se sella automáticamente `fecha_cierre` en la tabla `ORDENES_TRABAJO` asociada.

---

## 3. Diagrama del Ciclo de Vida y Transiciones Válidas

```mermaid
stateDiagram-v2
    [*] --> Reportada : POST /api/v1/incidencias (REPORTANTE, TECNICO, SUPERVISOR)
    Reportada --> Asignada : POST /api/v1/ordenes-trabajo/asignar (SUPERVISOR)
    Asignada --> Asignada : POST /api/v1/ordenes-trabajo/asignar - Reasignación a otro técnico (SUPERVISOR)
    Asignada --> Resuelta : PATCH /estado (id_estado=3) o PATCH /resolver (TECNICO titular)
    Asignada --> Rechazada : PATCH /estado (id_estado=5) (TECNICO titular)
    Resuelta --> [*]
    Rechazada --> [*]
```

---

## 4. ¿Qué Rol Puede Hacer Cada Cambio?

La autorización se valida mediante **PBAC** (arreglo `permissions` dentro del JWT emitido por `ms-auth`) más validación de **titularidad (*ownership*)** en `ms-incidencias`:

| Transición | Origen → Destino | Rol(es) Autorizado(s) | Permiso PBAC Requerido | Endpoint que Ejecuta el Cambio | Reglas y Restricciones de Negocio |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Creación inicial** | `(Nueva)` → **`1: Reportada`** | `REPORTANTE`, `TECNICO`, `SUPERVISOR` | `incidencias:crear` | `POST /api/v1/incidencias` *(o `crear_incidencia` en `/sincronizacion/lote`)* | El backend inserta automáticamente el primer hito en `HISTORIAL_ESTADOS` con `id_estado = 1`. |
| **Asignación a técnico** | **`1: Reportada`** → **`2: Asignada`** | **`SUPERVISOR`** | `ordenes:asignar` | `POST /api/v1/ordenes-trabajo/asignar` | Crea la Orden de Trabajo para un usuario activo con rol `TECNICO` y registra automáticamente el paso a `id_estado = 2` en el historial. |
| **Reasignación de técnico** | **`2: Asignada`** → **`2: Asignada`** | **`SUPERVISOR`** | `ordenes:asignar` | `POST /api/v1/ordenes-trabajo/asignar` | Solo permitido mientras no esté en `3` ni `5`, y siempre hacia un técnico distinto al actual. |
| **Resolución técnica (Cierre exitoso)** | **`2: Asignada`** → **`3: Resuelta`** | **`TECNICO`** *(solo el técnico asignado)* | `incidencias:resolver` | `PATCH /api/v1/incidencias/{id_incidencia}/estado` (`{ "id_estado": 3 }`) o `PATCH /api/v1/incidencias/{id_incidencia}/resolver` | **Regla estricta de Ownership:** Si otro `TECNICO` distinto al titular vigente intenta resolverla, el backend responde `403 Forbidden`. No se puede pasar de `1` a `3` sin haber pasado antes por `2`. |
| **Rechazo / Desestimación** | **`2: Asignada`** → **`5: Rechazada`** | **`TECNICO`** *(solo el técnico asignado)* | `incidencias:resolver` | `PATCH /api/v1/incidencias/{id_incidencia}/estado` (`{ "id_estado": 5 }`) | **Regla estricta de Ownership:** Solo el `TECNICO` titular de la orden vigente puede rechazarla en terreno (registrando previamente el motivo en `diagnostico_tecnico` con `ordenes:diagnosticar`). |

> **Nota sobre `ADMINISTRADOR` y `SUPERVISOR`:** En la matriz PBAC oficial (`ms-auth`), el permiso `incidencias:resolver` se otorga únicamente al rol **`TECNICO`**, mientras que `ordenes:asignar` e `incidencias:clasificar_prioridad` pertenecen a **`SUPERVISOR`**. Por su parte, **`ADMINISTRADOR`** posee permisos de supervisión global y gestión (`incidencias:ver`, `activos:gestionar`, `usuarios:gestionar`, `estadisticas:ver`, `reportes:exportar`), pero no opera como reportante ni ejecuta cierres técnicos en terreno.

---

## 5. Matriz Rápida de Capacidades por Rol (Resumen para Documentación Móvil)

| Acción sobre Incidencias | `REPORTANTE` | `TECNICO` | `SUPERVISOR` | `ADMINISTRADOR` |
| :--- | :---: | :---: | :---: | :---: |
| Consultar incidencias e historial (`incidencias:ver`) | Sí | Sí | Sí | Sí |
| Crear incidencia → nace en **`1: Reportada`** (`incidencias:crear`) | **Sí** | **Sí** | **Sí** | No |
| Subir evidencias hasta 5 fotos (`evidencias:subir`) | **Sí** | **Sí** | **Sí** | No |
| Clasificar prioridad (`baja`, `media`, `alta`, `critica`) (`incidencias:clasificar_prioridad`) | No | No | **Sí** | No |
| Asignar / Reasignar técnico → pasa a **`2: Asignada`** (`ordenes:asignar`) | No | No | **Sí** | No |
| Registrar diagnóstico en Orden de Trabajo (`ordenes:diagnosticar`) | No | **Sí** *(titular)* | No | No |
| Cambiar a **`3: Resuelta`** o **`5: Rechazada`** (`incidencias:resolver`) | No | **Sí** *(titular)* | No | No |

---

## 6. Transiciones Inválidas y Códigos de Error Esperados

Para documentar validaciones y manejo de errores en la App Móvil:

| Caso Inválido | Respuesta HTTP | Motivo |
| :--- | :---: | :--- |
| Pasar directo de `1: Reportada` → `3: Resuelta` | `400 Bad Request` | Debe ser asignada previamente (`2: Asignada`) mediante una Orden de Trabajo. |
| Retroceder de `2: Asignada` → `1: Reportada` | `400 Bad Request` | No se admite regresión al estado inicial. |
| Modificar una incidencia que ya está en `3: Resuelta` o `5: Rechazada` | `400 Bad Request` *(online)* / `409 Conflict` *(sync offline)* | Ambos son estados finales terminales e inmutables. |
| Enviar `id_estado` igual al estado actual | `400 Bad Request` | La incidencia ya se encuentra en ese estado. |
| Enviar `id_estado: 4` o `id_estado: 6` | `400 Bad Request` | Estados históricos retirados del sistema. |
| Un `TECNICO` intenta cambiar el estado de una incidencia asignada a otro compañero | `403 Forbidden` | Violación de titularidad (*ownership*) de la Orden de Trabajo vigente. |
| Un `REPORTANTE` intenta llamar a `PATCH /incidencias/{id}/estado` | `403 Forbidden` | Su token no incluye el permiso `incidencias:resolver`. |
