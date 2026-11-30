import { PrismaClient } from '@prisma/client';
import * as dotenv from 'dotenv';
dotenv.config();

const prisma = new PrismaClient();

const ESTADOS_OFICIALES = [
  { id_estado: 1, nombre_estado: 'Pendiente de revisión' },
  { id_estado: 2, nombre_estado: 'Clasificada' },
  { id_estado: 3, nombre_estado: 'Asignada' },
  { id_estado: 4, nombre_estado: 'En diagnóstico' },
  { id_estado: 5, nombre_estado: 'En reparación' },
  { id_estado: 6, nombre_estado: 'Resuelta' },
  { id_estado: 7, nombre_estado: 'Verificada' },
  { id_estado: 8, nombre_estado: 'Cerrada' },
];

const normalizarNombreEstado = (nombre?: string | null): string =>
  (nombre ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

async function main() {
  const estadosPrevios = await prisma.estadoIncidencia.findMany({
    orderBy: { id_estado: 'asc' },
  });
  const nombrePorIdPrevio = new Map<number, string>(
    estadosPrevios.map((registro) => [
      registro.id_estado,
      normalizarNombreEstado(registro.nombre_estado),
    ]),
  );

  // Detecta si la base de datos conserva aún el esquema previo de 4 estados (1: Reportada, 2: Asignada, 3: Resuelta, 5: Rechazada)
  // para ejecutar el remapeo de HISTORIAL_ESTADOS una sola vez sin colisiones entre IDs.
  const requiereMigracionDesdeCuatroEstados =
    nombrePorIdPrevio.get(2) === 'asignada' ||
    nombrePorIdPrevio.get(3) === 'resuelta' ||
    nombrePorIdPrevio.get(5) === 'rechazada';

  await prisma.$transaction(async (transaction) => {
    for (const estado of ESTADOS_OFICIALES) {
      await transaction.estadoIncidencia.upsert({
        where: { id_estado: estado.id_estado },
        update: {},
        create: estado,
      });
    }

    if (requiereMigracionDesdeCuatroEstados) {
      await transaction.historialEstados.updateMany({
        where: { id_estado: 5 },
        data: { id_estado: 8 },
      });
      await transaction.historialEstados.updateMany({
        where: { id_estado: 4 },
        data: { id_estado: 8 },
      });
      await transaction.historialEstados.updateMany({
        where: { id_estado: 3 },
        data: { id_estado: 6 },
      });
      await transaction.historialEstados.updateMany({
        where: { id_estado: 2 },
        data: { id_estado: 3 },
      });
    }

    for (const estado of ESTADOS_OFICIALES) {
      await transaction.estadoIncidencia.upsert({
        where: { id_estado: estado.id_estado },
        update: { nombre_estado: estado.nombre_estado },
        create: estado,
      });
    }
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
    requiereMigracionDesdeCuatroEstados
      ? 'Seed de 8 estados completado (con migración de historiales desde 4 estados).'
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
