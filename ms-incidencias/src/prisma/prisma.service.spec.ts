import * as fs from 'node:fs';
import * as path from 'node:path';
import { PrismaService } from './prisma.service';
import { resolverPlanMigracionEstadosHistoricos } from '../incidencias/estados-incidencia.config';

describe('PrismaService migración controlada y semántica de 8 estados + comentario', () => {
  const prevNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = prevNodeEnv;
    jest.restoreAllMocks();
  });

  it('existe migración SQL Prisma controlada con ADD COLUMN comentario, CASE semántico y setval', () => {
    const migrationPath = path.resolve(
      __dirname,
      '../../prisma/migrations/20261130014000_ocho_estados_y_comentario/migration.sql',
    );
    expect(fs.existsSync(migrationPath)).toBe(true);
    const sql = fs.readFileSync(migrationPath, 'utf8');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "comentario" TEXT');
    expect(sql).toContain('pg_advisory_xact_lock(8042026)');
    expect(sql).toContain('Migrado desde estado histórico: Rechazada');
    expect(sql).toContain("pg_get_serial_sequence('\"ESTADOS_INCIDENCIA\"', 'id_estado')");
  });

  it('mapea semánticamente esquemas antiguos sin colisiones (incluyendo En proceso y Resuelta en ID 4)', () => {
    const planConEnProceso = resolverPlanMigracionEstadosHistoricos([
      { id_estado: 1, nombre_estado: 'Reportada' },
      { id_estado: 2, nombre_estado: 'Asignada' },
      { id_estado: 3, nombre_estado: 'En proceso' },
      { id_estado: 4, nombre_estado: 'Resuelta' },
      { id_estado: 5, nombre_estado: 'Cerrada' },
    ]);

    expect(planConEnProceso).toEqual([
      { id_origen: 2, id_destino: 3, nombre_origen: 'Asignada', comentario_respaldo: null },
      { id_origen: 3, id_destino: 5, nombre_origen: 'En proceso', comentario_respaldo: null },
      { id_origen: 4, id_destino: 6, nombre_origen: 'Resuelta', comentario_respaldo: null },
      { id_origen: 5, id_destino: 8, nombre_origen: 'Cerrada', comentario_respaldo: null },
    ]);
  });

  it('agrega columna comentario y aplica UPDATE atómico preservando Rechazada en comentario', async () => {
    process.env.NODE_ENV = 'production';

    const service = new PrismaService();
    const txMock = {
      $executeRawUnsafe: jest.fn().mockResolvedValue(1),
      estadoIncidencia: {
        findMany: jest.fn().mockResolvedValue([
          { id_estado: 1, nombre_estado: 'Reportada' },
          { id_estado: 2, nombre_estado: 'Asignada' },
          { id_estado: 3, nombre_estado: 'Resuelta' },
          { id_estado: 5, nombre_estado: 'Rechazada' },
        ]),
        upsert: jest.fn().mockResolvedValue({}),
      },
      tipoEvidencia: {
        upsert: jest.fn().mockResolvedValue({}),
      },
    };

    const queryRawSpy = jest
      .spyOn(service as any, '$queryRawUnsafe')
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { is_nullable: 'NO', column_default: "'media'::\"PrioridadIncidencia\"" },
      ]);
    const executeRawSpy = jest
      .spyOn(service as any, '$executeRawUnsafe')
      .mockResolvedValue(0);
    const txSpy = jest
      .spyOn(service as any, '$transaction')
      .mockImplementation(async (cb: any) => cb(txMock));

    await service.asegurarEsquemaYCatalogoOchoEstados();

    expect(queryRawSpy).toHaveBeenCalledTimes(2);
    expect(executeRawSpy).toHaveBeenCalledWith(
      'ALTER TABLE "HISTORIAL_ESTADOS" ADD COLUMN IF NOT EXISTS "comentario" TEXT',
    );
    expect(executeRawSpy).toHaveBeenCalledWith(
      'ALTER TABLE "INCIDENCIAS" ALTER COLUMN "prioridad" DROP NOT NULL, ALTER COLUMN "prioridad" DROP DEFAULT',
    );
    expect(txSpy).toHaveBeenCalledTimes(1);

    const llamadasSqlTx = txMock.$executeRawUnsafe.mock.calls.map((c) => String(c[0]));
    const updateSql = llamadasSqlTx.find((sql) => sql.startsWith('UPDATE "HISTORIAL_ESTADOS"'));
    expect(updateSql).toBeDefined();
    expect(updateSql).toContain('WHEN 2 THEN 3');
    expect(updateSql).toContain('WHEN 3 THEN 6');
    expect(updateSql).toContain('WHEN 5 THEN 8');
    expect(updateSql).toContain("WHEN 5 THEN 'Migrado desde estado histórico: Rechazada'");
    expect(llamadasSqlTx.some((sql) => sql.includes('pg_get_serial_sequence'))).toBe(true);
    expect(txMock.estadoIncidencia.upsert).toHaveBeenCalledTimes(16);
    expect(txMock.tipoEvidencia.upsert).toHaveBeenCalledTimes(4);
  });

  it('omite ALTER TABLE y UPDATE cuando la columna comentario y los 8 estados ya están alineados', async () => {
    process.env.NODE_ENV = 'production';

    const service = new PrismaService();
    const txMock = {
      $executeRawUnsafe: jest.fn().mockResolvedValue(1),
      estadoIncidencia: {
        findMany: jest.fn().mockResolvedValue([
          { id_estado: 1, nombre_estado: 'Pendiente de revisión' },
          { id_estado: 2, nombre_estado: 'Clasificada' },
          { id_estado: 3, nombre_estado: 'Asignada' },
          { id_estado: 4, nombre_estado: 'En diagnóstico' },
          { id_estado: 5, nombre_estado: 'En reparación' },
          { id_estado: 6, nombre_estado: 'Resuelta' },
          { id_estado: 7, nombre_estado: 'Verificada' },
          { id_estado: 8, nombre_estado: 'Cerrada' },
        ]),
        upsert: jest.fn().mockResolvedValue({}),
      },
      tipoEvidencia: {
        upsert: jest.fn().mockResolvedValue({}),
      },
    };

    jest
      .spyOn(service as any, '$queryRawUnsafe')
      .mockResolvedValueOnce([{ exists: 1 }])
      .mockResolvedValueOnce([{ is_nullable: 'YES', column_default: null }]);
    const executeRawSpy = jest
      .spyOn(service as any, '$executeRawUnsafe')
      .mockResolvedValue(0);
    jest
      .spyOn(service as any, '$transaction')
      .mockImplementation(async (cb: any) => cb(txMock));

    await service.asegurarEsquemaYCatalogoOchoEstados();

    expect(executeRawSpy).not.toHaveBeenCalled();
    expect(txMock.$executeRawUnsafe).toHaveBeenCalledTimes(1); // solo advisory lock
    expect(txMock.estadoIncidencia.upsert).not.toHaveBeenCalled();
    expect(txMock.tipoEvidencia.upsert).toHaveBeenCalledTimes(4);
  });
});
