-- Incorporar columna comentario opcional en HISTORIAL_ESTADOS para trazabilidad de transiciones (RF6)
ALTER TABLE "HISTORIAL_ESTADOS"
  ADD COLUMN IF NOT EXISTS "comentario" TEXT;
