import { PrismaClient } from '@prisma/client';
import * as dotenv from 'dotenv';
import {
  CATALOGO_ESTADOS_INCIDENCIA,
  resolverPlanMigracionEstadosHistoricos,
} from '../src/incidencias/estados-incidencia.config';

dotenv.config();

const prisma = new PrismaClient();

async function main() {
  await prisma.$executeRawUnsafe(
    'ALTER TABLE "HISTORIAL_ESTADOS" ADD COLUMN IF NOT EXISTS "comentario" TEXT',
  );

  const estadosPrevios = await prisma.estadoIncidencia.findMany({
    orderBy: { id_estado: 'asc' },
  });

  const planRemapeo = resolverPlanMigracionEstadosHistoricos(estadosPrevios);

  await prisma.$transaction(async (transaction) => {
    await transaction.$executeRawUnsafe(
      'DO $$ BEGIN PERFORM pg_advisory_xact_lock(8042026); END $$;',
    );

    for (const estado of CATALOGO_ESTADOS_INCIDENCIA) {
      await transaction.estadoIncidencia.upsert({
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

      await transaction.$executeRawUnsafe(
        `UPDATE "HISTORIAL_ESTADOS" SET "id_estado" = CASE "id_estado" ${caseEstadoSql} ELSE "id_estado" END${setComentarioSql} WHERE "id_estado" IN (${idsOrigenSql})`,
      );
    }

    for (const estado of CATALOGO_ESTADOS_INCIDENCIA) {
      await transaction.estadoIncidencia.upsert({
        where: { id_estado: estado.id_estado },
        update: { nombre_estado: estado.nombre_estado },
        create: {
          id_estado: estado.id_estado,
          nombre_estado: estado.nombre_estado,
        },
      });
    }

    await transaction.$executeRawUnsafe(
      `DO $$ BEGIN PERFORM setval(pg_get_serial_sequence('"ESTADOS_INCIDENCIA"', 'id_estado'), GREATEST((SELECT COALESCE(MAX("id_estado"), 1) FROM "ESTADOS_INCIDENCIA"), 8), true); END $$;`,
    );
  });

  const tiposEvidencia = [
    { id_tipo_evidencia: 1, nombre_tipo: 'Imagen' },
    { id_tipo_evidencia: 2, nombre_tipo: 'Video' },
    { id_tipo_evidencia: 3, nombre_tipo: 'Documento' },
    { id_tipo_evidencia: 4, nombre_tipo: 'Otro' },
  ];

  for (const tipo of tiposEvidencia) {
    await prisma.tipoEvidencia.upsert({
      where: { id_tipo_evidencia: tipo.id_tipo_evidencia },
      update: { nombre_tipo: tipo.nombre_tipo },
      create: tipo,
    });
  }

  console.log(
    planRemapeo.length > 0
      ? `Seed de 8 estados completado con remapeo semántico (${planRemapeo
          .map((r) => `${r.id_origen}:${r.nombre_origen}->${r.id_destino}`)
          .join(', ')}).`
      : 'Seed de 8 estados y tipos de evidencia completado.',
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
