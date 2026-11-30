-- Permitir que nuevas incidencias nazcan sin prioridad asignada (NULL = Sin clasificar)
-- hasta que un usuario con permiso PBAC incidencias:clasificar_prioridad (SUPERVISOR) las clasifique.
ALTER TABLE "INCIDENCIAS"
  ALTER COLUMN "prioridad" DROP NOT NULL,
  ALTER COLUMN "prioridad" DROP DEFAULT;
