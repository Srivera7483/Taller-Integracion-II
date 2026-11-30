-- Migración controlada: Transición a 8 estados oficiales de incidencia + columna comentario en HISTORIAL_ESTADOS
-- Preserva el significado semántico de los registros históricos sin colisiones entre IDs y es 100% idempotente.

-- 1. Agregar columna opcional comentario en HISTORIAL_ESTADOS
ALTER TABLE "HISTORIAL_ESTADOS"
  ADD COLUMN IF NOT EXISTS "comentario" TEXT;

-- 2. Remapeo semántico atómico de registros históricos y actualización del catálogo de 8 estados
DO $$
DECLARE
  v_requiere_remapeo BOOLEAN := FALSE;
BEGIN
  PERFORM pg_advisory_xact_lock(8042026);

  -- Mapa semántico calculado desde los nombres reales existentes antes de actualizar ESTADOS_INCIDENCIA
  CREATE TEMP TABLE _mapa_migracion_ocho_estados (
    id_origen INTEGER PRIMARY KEY,
    id_destino INTEGER NOT NULL,
    comentario_respaldo TEXT
  ) ON COMMIT DROP;

  INSERT INTO _mapa_migracion_ocho_estados (id_origen, id_destino, comentario_respaldo)
  SELECT
    e.id_estado AS id_origen,
    CASE lower(translate(trim(e.nombre_estado), 'ÁÉÍÓÚáéíóúÑñ', 'AEIOUaeiouNn'))
      WHEN 'reportada' THEN 1
      WHEN 'pendiente' THEN 1
      WHEN 'pendiente de revision' THEN 1
      WHEN 'clasificada' THEN 2
      WHEN 'asignada' THEN 3
      WHEN 'en diagnostico' THEN 4
      WHEN 'en proceso' THEN 5
      WHEN 'en reparacion' THEN 5
      WHEN 'resuelta' THEN 6
      WHEN 'completada' THEN 6
      WHEN 'finalizada' THEN 6
      WHEN 'verificada' THEN 7
      WHEN 'cerrada' THEN 8
      WHEN 'rechazada' THEN 8
      WHEN 'cancelada' THEN 8
      ELSE e.id_estado
    END AS id_destino,
    CASE lower(translate(trim(e.nombre_estado), 'ÁÉÍÓÚáéíóúÑñ', 'AEIOUaeiouNn'))
      WHEN 'rechazada' THEN 'Migrado desde estado histórico: Rechazada'
      WHEN 'cancelada' THEN 'Migrado desde estado histórico: Cancelada'
      ELSE NULL
    END AS comentario_respaldo
  FROM "ESTADOS_INCIDENCIA" e;

  SELECT EXISTS (
    SELECT 1
    FROM _mapa_migracion_ocho_estados
    WHERE id_origen <> id_destino
  ) INTO v_requiere_remapeo;

  -- Asegurar la existencia de los IDs 1..8 antes de actualizar FKs en HISTORIAL_ESTADOS
  INSERT INTO "ESTADOS_INCIDENCIA" ("id_estado", "nombre_estado")
  VALUES
    (1, 'Pendiente de revisión'),
    (2, 'Clasificada'),
    (3, 'Asignada'),
    (4, 'En diagnóstico'),
    (5, 'En reparación'),
    (6, 'Resuelta'),
    (7, 'Verificada'),
    (8, 'Cerrada')
  ON CONFLICT ("id_estado") DO NOTHING;

  -- Remapeo atómico sin colisiones de IDs (evalúa todos los registros sobre el estado previo)
  IF v_requiere_remapeo THEN
    UPDATE "HISTORIAL_ESTADOS" h
    SET
      "id_estado" = m.id_destino,
      "comentario" = COALESCE(h."comentario", m.comentario_respaldo)
    FROM _mapa_migracion_ocho_estados m
    WHERE h."id_estado" = m.id_origen
      AND m.id_origen <> m.id_destino;
  END IF;

  -- Estandarizar los 8 nombres oficiales del catálogo
  INSERT INTO "ESTADOS_INCIDENCIA" ("id_estado", "nombre_estado")
  VALUES
    (1, 'Pendiente de revisión'),
    (2, 'Clasificada'),
    (3, 'Asignada'),
    (4, 'En diagnóstico'),
    (5, 'En reparación'),
    (6, 'Resuelta'),
    (7, 'Verificada'),
    (8, 'Cerrada')
  ON CONFLICT ("id_estado") DO UPDATE
    SET "nombre_estado" = EXCLUDED."nombre_estado";

  -- Sincronizar la secuencia autoincremental para evitar colisiones futuras
  PERFORM setval(
    pg_get_serial_sequence('"ESTADOS_INCIDENCIA"', 'id_estado'),
    GREATEST((SELECT COALESCE(MAX("id_estado"), 1) FROM "ESTADOS_INCIDENCIA"), 8),
    true
  );

  -- Garantizar tipos base de evidencia
  INSERT INTO "TIPOS_EVIDENCIA" ("id_tipo_evidencia", "nombre_tipo")
  VALUES
    (1, 'Imagen'),
    (2, 'Video'),
    (3, 'Documento'),
    (4, 'Otro')
  ON CONFLICT ("id_tipo_evidencia") DO NOTHING;
END $$;
