import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import {
  CATALOGO_ESTADOS_INCIDENCIA,
  normalizarNombreEstado,
  resolverPlanMigracionEstadosHistoricos,
} from '../incidencias/estados-incidencia.config';

const ADVISORY_LOCK_8_ESTADOS = 8042026;

const TIPOS_EVIDENCIA_BASE = [
  { id_tipo_evidencia: 1, nombre_tipo: 'Imagen' },
  { id_tipo_evidencia: 2, nombre_tipo: 'Video' },
  { id_tipo_evidencia: 3, nombre_tipo: 'Documento' },
  { id_tipo_evidencia: 4, nombre_tipo: 'Otro' },
] as const;

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super({
      transactionOptions: {
        maxWait: 10000,
        timeout: 15000,
      },
    });
  }

  async onModuleInit() {
    await this.$connect();
    await this.asegurarEsquemaYCatalogoOchoEstados();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * Garantiza de forma idempotente en el arranque (p. ej. despliegues en Kubero
   * donde el contenedor inicia con `node dist/main.js` sin ejecutar manualmente
   * `prisma migrate deploy` / `prisma db seed`):
   * 1. Que exista la columna `comentario` en `"HISTORIAL_ESTADOS"` (evita P2022).
   * 2. Que `"INCIDENCIAS"."prioridad"` sea nullable y sin valor por defecto
   *    (permite incidencias "Sin clasificar" sin error NOT NULL en PostgreSQL).
   * 3. Que `"ESTADOS_INCIDENCIA"` tenga los 8 estados oficiales y que cualquier
   *    historial previo se remapeé semánticamente en un solo UPDATE atómico sin
   *    colisiones ni pérdida de significado (preservando 'Rechazada' en comentario).
   * 4. Que la secuencia de `"ESTADOS_INCIDENCIA"` y `"TIPOS_EVIDENCIA"` queden sincronizadas.
   */
  async asegurarEsquemaYCatalogoOchoEstados(): Promise<void> {
    if (process.env.NODE_ENV === 'test') {
      return;
    }

    try {
      const columnasComentario = await this.$queryRawUnsafe<
        Array<{ exists: number }>
      >(
        `SELECT 1 AS exists
         FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'HISTORIAL_ESTADOS'
           AND column_name = 'comentario'
         LIMIT 1`,
      );

      if (!Array.isArray(columnasComentario) || columnasComentario.length === 0) {
        await this.$executeRawUnsafe(
          'ALTER TABLE "HISTORIAL_ESTADOS" ADD COLUMN IF NOT EXISTS "comentario" TEXT',
        );
        this.logger.log(
          '[Bootstrap DB] Columna "comentario" agregada a "HISTORIAL_ESTADOS".',
        );
      }

      const columnasPrioridad = await this.$queryRawUnsafe<
        Array<{ is_nullable: string; column_default: string | null }>
      >(
        `SELECT is_nullable, column_default
         FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'INCIDENCIAS'
           AND column_name = 'prioridad'
         LIMIT 1`,
      );

      const colPrioridad = Array.isArray(columnasPrioridad)
        ? columnasPrioridad[0]
        : undefined;
      if (
        colPrioridad &&
        (colPrioridad.is_nullable !== 'YES' || colPrioridad.column_default !== null)
      ) {
        await this.$executeRawUnsafe(
          'ALTER TABLE "INCIDENCIAS" ALTER COLUMN "prioridad" DROP NOT NULL, ALTER COLUMN "prioridad" DROP DEFAULT',
        );
        this.logger.log(
          '[Bootstrap DB] Columna "prioridad" en "INCIDENCIAS" actualizada a nullable sin valor por defecto.',
        );
      }

      await this.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          `DO $$ BEGIN PERFORM pg_advisory_xact_lock(${ADVISORY_LOCK_8_ESTADOS}); END $$;`,
        );

        const estadosPrevios = await tx.estadoIncidencia.findMany({
          orderBy: { id_estado: 'asc' },
        });
        const nombrePorIdPrevio = new Map<number, string>(
          estadosPrevios.map((registro) => [
            registro.id_estado,
            normalizarNombreEstado(registro.nombre_estado),
          ]),
        );

        const planRemapeo = resolverPlanMigracionEstadosHistoricos(estadosPrevios);

        const catalogoYaAlineado =
          planRemapeo.length === 0 &&
          CATALOGO_ESTADOS_INCIDENCIA.every(
            (estado) =>
              nombrePorIdPrevio.get(estado.id_estado) ===
              normalizarNombreEstado(estado.nombre_estado),
          );

        if (!catalogoYaAlineado) {
          for (const estado of CATALOGO_ESTADOS_INCIDENCIA) {
            await tx.estadoIncidencia.upsert({
              where: { id_estado: estado.id_estado },
              update: {},
              create: {
                id_estado: estado.id_estado,
                nombre_estado: estado.nombre_estado,
              },
            });
          }

          if (planRemapeo.length > 0) {
            const caseEstadoSql = planRemapeo
              .map(
                (item) =>
                  `WHEN ${Math.trunc(item.id_origen)} THEN ${Math.trunc(item.id_destino)}`,
              )
              .join(' ');
            const idsOrigenSql = planRemapeo
              .map((item) => Math.trunc(item.id_origen))
              .join(', ');

            const itemsConComentario = planRemapeo.filter((item) =>
              Boolean(item.comentario_respaldo),
            );
            const setComentarioSql =
              itemsConComentario.length > 0
                ? `, "comentario" = COALESCE("comentario", CASE "id_estado" ${itemsConComentario
                    .map(
                      (item) =>
                        `WHEN ${Math.trunc(item.id_origen)} THEN '${String(
                          item.comentario_respaldo,
                        ).replace(/'/g, "''")}'`,
                    )
                    .join(' ')} ELSE NULL END)`
                : '';

            await tx.$executeRawUnsafe(
              `UPDATE "HISTORIAL_ESTADOS" SET "id_estado" = CASE "id_estado" ${caseEstadoSql} ELSE "id_estado" END${setComentarioSql} WHERE "id_estado" IN (${idsOrigenSql})`,
            );
          }

          for (const estado of CATALOGO_ESTADOS_INCIDENCIA) {
            await tx.estadoIncidencia.upsert({
              where: { id_estado: estado.id_estado },
              update: { nombre_estado: estado.nombre_estado },
              create: {
                id_estado: estado.id_estado,
                nombre_estado: estado.nombre_estado,
              },
            });
          }

          await tx.$executeRawUnsafe(
            `DO $$ BEGIN PERFORM setval(pg_get_serial_sequence('"ESTADOS_INCIDENCIA"', 'id_estado'), GREATEST((SELECT COALESCE(MAX("id_estado"), 1) FROM "ESTADOS_INCIDENCIA"), 8), true); END $$;`,
          );

          this.logger.log(
            planRemapeo.length > 0
              ? `[Bootstrap DB] Migración semántica atómica aplicada (${planRemapeo
                  .map((r) => `${r.id_origen}:${r.nombre_origen}->${r.id_destino}`)
                  .join(', ')}) y catálogo de 8 estados sincronizado.`
              : '[Bootstrap DB] Catálogo oficial de 8 estados sincronizado en ESTADOS_INCIDENCIA.',
          );
        }

        for (const tipo of TIPOS_EVIDENCIA_BASE) {
          await tx.tipoEvidencia.upsert({
            where: { id_tipo_evidencia: tipo.id_tipo_evidencia },
            update: { nombre_tipo: tipo.nombre_tipo },
            create: {
              id_tipo_evidencia: tipo.id_tipo_evidencia,
              nombre_tipo: tipo.nombre_tipo,
            },
          });
        }
      });
    } catch (error) {
      this.logger.error(
        `[Bootstrap DB] Error asegurando esquema/catálogo de 8 estados: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
