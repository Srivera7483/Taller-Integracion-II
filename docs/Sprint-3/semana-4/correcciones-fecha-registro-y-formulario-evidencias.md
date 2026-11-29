# Correcciones de Zona Horaria en `activos.fecha_registro` y Etiqueta de Evidencias en Formulario de Incidencias

## 1. Resumen de Cambios

Este documento detalla dos correcciones realizadas sobre el proyecto:

1. **Corrección de zona horaria (`America/Santiago`) en `fecha_registro` de la entidad `activos`**: Se resolvió el desfase de +3 horas que aparecía al almacenar y consultar activos en PostgreSQL (`activos_db`).
2. **Simplificación de etiqueta en el formulario de reporte de incidencias**: Se acortó el título del campo de carga de evidencias a `"Evidencias Fotográficas"`, conservando la indicación de límites `(Opcional — Máx. 5 fotos, 5MB c/u)`.

---

## 2. Corrección de `fecha_registro` en `activos`

### Diagnóstico
Al inspeccionar la tabla `activos` en `activos_db`:
- El contenedor PostgreSQL (`activos_db`) operaba por defecto con `TimeZone = Etc/UTC`.
- La columna `fecha_registro` estaba definida como `timestamp(3) without time zone` (`DateTime @default(now())` en Prisma).
- Como Prisma genera y transmite marcas de tiempo en UTC, los registros creados a hora local de Chile (ej. `14:46:56-03`) se almacenaban y visualizaban en la base de datos como `17:46:56` (+3 horas).

### Solución Implementada
1. **Configuración de zona horaria en [`docker-compose.yml`](../../../docker-compose.yml)**:
   - Se agregaron las variables de entorno `TZ=America/Santiago` y `PGTZ=America/Santiago` al servicio `activos_db`.
   - Se configuró el parámetro del servidor PostgreSQL `command: ["postgres", "-c", "timezone=America/Santiago"]`.
2. **Tipo de columna con zona horaria en [`ms-activos/prisma/schema.prisma`](../../../ms-activos/prisma/schema.prisma)**:
   - Se actualizó el atributo `fechaRegistro` en el modelo `Activo` para utilizar `@db.Timestamptz(3)` (`timestamp(3) with time zone`):
     ```prisma
     fechaRegistro DateTime @default(now()) @map("fecha_registro") @db.Timestamptz(3)
     ```
   - Esto garantiza que PostgreSQL almacene el instante exacto y lo muestre en la hora oficial de Chile (`-03` / `-04` según horario de verano/invierno) al consultar directamente en `psql`, manteniendo a la vez la correcta conversión a hora local en el frontend sin doble desfase.

### Verificación
- Se recreó el contenedor `activos_db` (`docker compose up -d activos_db`) y se confirmó `SHOW timezone;` → `America/Santiago`.
- Se sincronizó el esquema y se regeneró el cliente de Prisma (`prisma db push` y `prisma generate` en `ms-activos`).
- Se ejecutó `node seed.cjs` y se validó mediante `psql`:
  ```sql
  SELECT id, nombre, fecha_registro FROM activos LIMIT 5;
  ```
  Resultado confirmado:
  ```text
  fecha_registro: 2026-11-29 14:46:56.875-03
  ```

---

## 3. Actualización del Título de Evidencias en Reportar Incidencia

### Diagnóstico
En el formulario de reporte de incidencias (`FormularioReporteIncidencia.jsx`), el campo de adjuntos mostraba el título extenso `"Evidencias Fotográficas o Archivos de Registro"`, lo cual resultaba redundante para el usuario final.

### Solución Implementada
En [`frontend-web/src/components/FormularioReporteIncidencia.jsx`](../../../frontend-web/src/components/FormularioReporteIncidencia.jsx) (línea 800):
- **Antes:**
  ```jsx
  Evidencias Fotográficas o Archivos de Registro <span className="text-xs text-gray-600 font-normal">(Opcional — Máx. {MAX_EVIDENCIAS} fotos, 5MB c/u)</span>
  ```
- **Después:**
  ```jsx
  Evidencias Fotográficas <span className="text-xs text-gray-600 font-normal">(Opcional — Máx. {MAX_EVIDENCIAS} fotos, 5MB c/u)</span>
  ```

### Verificación
- Compilación de producción de `frontend-web` (`vite build`) ejecutada sin errores.

---

## 4. Archivos Modificados

| Archivo | Cambio realizado |
|---|---|
| `docker-compose.yml` | Se configuró `TZ=America/Santiago`, `PGTZ=America/Santiago` y `timezone=America/Santiago` en `activos_db`. |
| `ms-activos/prisma/schema.prisma` | Se cambió `Activo.fechaRegistro` a `@db.Timestamptz(3)`. |
| `frontend-web/src/components/FormularioReporteIncidencia.jsx` | Se cambió el título del campo a `"Evidencias Fotográficas"` manteniendo `(Opcional — Máx. 5 fotos, 5MB c/u)`. |
| `docs/Sprint-3/semana-4/correcciones-fecha-registro-y-formulario-evidencias.md` | Documentación de diagnóstico, solución y verificación de ambos cambios. |
