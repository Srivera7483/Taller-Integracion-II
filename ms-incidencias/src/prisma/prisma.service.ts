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
   * `prisma db push` / `prisma db seed`):
   * 1. Que exista la columna `comentario` en `"HISTORIAL_ESTADOS"` (evita P2022).
   * 2. Que `"ESTADOS_INCIDENCIA"` tenga los 8 estados oficiales y que cualquier
   *    historial previo del modelo de 4 estados se remapeé una sola vez bajo lock.
   * 3. Que existan los tipos base en `"TIPOS_EVIDENCIA"`.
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

        const requiereMigracionDesdeCuatroEstados =
          nombrePorIdPrevio.get(2) === 'asignada' ||
          nombrePorIdPrevio.get(3) === 'resuelta' ||
          nombrePorIdPrevio.get(5) === 'rechazada';

        const catalogoYaAlineado =
          !requiereMigracionDesdeCuatroEstados &&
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

          if (requiereMigracionDesdeCuatroEstados) {
            await tx.historialEstados.updateMany({
              where: { id_estado: 5 },
              data: { id_estado: 8 },
            });
            await tx.historialEstados.updateMany({
              where: { id_estado: 4 },
              data: { id_estado: 8 },
            });
            await tx.historialEstados.updateMany({
              where: { id_estado: 3 },
              data: { id_estado: 6 },
            });
            await tx.historialEstados.updateMany({
              where: { id_estado: 2 },
              data: { id_estado: 3 },
            });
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

          this.logger.log(
            requiereMigracionDesdeCuatroEstados
              ? '[Bootstrap DB] Migración automática 4 -> 8 estados aplicada en ESTADOS_INCIDENCIA y HISTORIAL_ESTADOS.'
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
