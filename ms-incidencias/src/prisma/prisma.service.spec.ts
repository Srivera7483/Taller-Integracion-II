import { PrismaService } from './prisma.service';

describe('PrismaService bootstrap automático 8 estados', () => {
  const prevNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = prevNodeEnv;
    jest.restoreAllMocks();
  });

  it('agrega la columna comentario y migra 4 -> 8 estados cuando la BD está en esquema antiguo', async () => {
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
      historialEstados: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      tipoEvidencia: {
        upsert: jest.fn().mockResolvedValue({}),
      },
    };

    const queryRawSpy = jest
      .spyOn(service as any, '$queryRawUnsafe')
      .mockResolvedValue([]);
    const executeRawSpy = jest
      .spyOn(service as any, '$executeRawUnsafe')
      .mockResolvedValue(0);
    const txSpy = jest
      .spyOn(service as any, '$transaction')
      .mockImplementation(async (cb: any) => cb(txMock));

    await service.asegurarEsquemaYCatalogoOchoEstados();

    expect(queryRawSpy).toHaveBeenCalledTimes(1);
    expect(executeRawSpy).toHaveBeenCalledWith(
      'ALTER TABLE "HISTORIAL_ESTADOS" ADD COLUMN IF NOT EXISTS "comentario" TEXT',
    );
    expect(txSpy).toHaveBeenCalledTimes(1);
    expect(txMock.historialEstados.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id_estado: 5 },
      data: { id_estado: 8 },
    });
    expect(txMock.historialEstados.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id_estado: 4 },
      data: { id_estado: 8 },
    });
    expect(txMock.historialEstados.updateMany).toHaveBeenNthCalledWith(3, {
      where: { id_estado: 3 },
      data: { id_estado: 6 },
    });
    expect(txMock.historialEstados.updateMany).toHaveBeenNthCalledWith(4, {
      where: { id_estado: 2 },
      data: { id_estado: 3 },
    });
    expect(txMock.estadoIncidencia.upsert).toHaveBeenCalledTimes(16);
    expect(txMock.tipoEvidencia.upsert).toHaveBeenCalledTimes(4);
  });

  it('omite ALTER TABLE y remapeo cuando la columna comentario y los 8 estados ya existen', async () => {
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
      historialEstados: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      tipoEvidencia: {
        upsert: jest.fn().mockResolvedValue({}),
      },
    };

    jest
      .spyOn(service as any, '$queryRawUnsafe')
      .mockResolvedValue([{ exists: 1 }]);
    const executeRawSpy = jest
      .spyOn(service as any, '$executeRawUnsafe')
      .mockResolvedValue(0);
    jest
      .spyOn(service as any, '$transaction')
      .mockImplementation(async (cb: any) => cb(txMock));

    await service.asegurarEsquemaYCatalogoOchoEstados();

    expect(executeRawSpy).not.toHaveBeenCalled();
    expect(txMock.historialEstados.updateMany).not.toHaveBeenCalled();
    expect(txMock.estadoIncidencia.upsert).not.toHaveBeenCalled();
    expect(txMock.tipoEvidencia.upsert).toHaveBeenCalledTimes(4);
  });
});
