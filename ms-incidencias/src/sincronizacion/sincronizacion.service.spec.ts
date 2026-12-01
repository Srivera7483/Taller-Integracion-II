import { SincronizacionService } from './sincronizacion.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { IncidenciasService } from '../incidencias/incidencias.service';

describe('SincronizacionService (TAL-192 / TAL-193 Concurrencia Optimista)', () => {
  const txMock = {
    incidencias: { findUnique: jest.fn() },
    estadoIncidencia: { findUnique: jest.fn() },
    historialEstados: { findFirst: jest.fn(), create: jest.fn() },
    ordenTrabajo: { findFirst: jest.fn() },
    tipoEvidencia: { findUnique: jest.fn() },
    evidencia: { create: jest.fn() },
  };

  const prismaMock = {
    $transaction: jest.fn((cb: (tx: typeof txMock) => Promise<unknown>) =>
      cb(txMock),
    ),
  } as unknown as PrismaService;

  const incidenciasServiceMock = {
    crear: jest.fn(),
  } as unknown as IncidenciasService;

  const service = new SincronizacionService(prismaMock, incidenciasServiceMock);

  beforeEach(() => {
    jest.clearAllMocks();
    (prismaMock.$transaction as unknown as jest.Mock).mockImplementation(
      (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
    );
    txMock.incidencias.findUnique.mockResolvedValue({ id_incidencia: 'inc-1' });
    txMock.estadoIncidencia.findUnique.mockResolvedValue({
      id_estado: 6,
      nombre_estado: 'Resuelta',
    });
    txMock.historialEstados.create.mockResolvedValue({});
  });

  it('reporta conflicto 409 en 207 Multi-Status si el servidor tiene un estado mas reciente que timestamp_local', async () => {
    txMock.historialEstados.findFirst.mockResolvedValue({
      id_estado: 8,
      fecha_creacion: new Date('2026-11-25T16:00:00.000Z'),
      estado: { id_estado: 8, nombre_estado: 'Cerrada' },
    });

    const resultado = await service.procesarLote(
      [
        {
          id_accion_local: 'acc-offline-1',
          tipo: 'actualizar_estado',
          payload: {
            id_incidencia: 'inc-1',
            id_estado: 6,
            comentario: 'Resuelta en terreno offline',
          },
          timestamp_local: '2026-11-25T15:00:00.000Z',
        },
      ],
      {
        sub: 'tec-1',
        rol: 'TECNICO',
        permissions: ['incidencias:resolver'],
      },
    );

    expect(resultado.statusCode).toBe(207);
    expect(resultado.resumen).toEqual({ total: 1, exitosos: 0, errores: 1 });
    expect(resultado.detalle[0].estado).toBe('ERROR');
    expect(resultado.detalle[0].motivo).toContain('Conflicto de concurrencia (409)');
    expect(txMock.historialEstados.create).not.toHaveBeenCalled();
  });

  it('aplica la actualizacion offline (200 OK) si timestamp_local es posterior al ultimo historial del servidor', async () => {
    txMock.ordenTrabajo.findFirst.mockResolvedValue({
      id_orden: 'ot-1',
      id_tecnico: 'tec-1',
    });
    txMock.historialEstados.findFirst.mockResolvedValue({
      id_estado: 5,
      fecha_creacion: new Date('2026-11-25T14:00:00.000Z'),
      estado: { id_estado: 5, nombre_estado: 'En reparación' },
    });

    const resultado = await service.procesarLote(
      [
        {
          id_accion_local: 'acc-offline-2',
          tipo: 'actualizar_estado',
          payload: {
            id_incidencia: 'inc-1',
            id_estado: 6,
            comentario: 'Reparación completada offline',
          },
          timestamp_local: '2026-11-25T15:00:00.000Z',
        },
      ],
      {
        sub: 'tec-1',
        rol: 'TECNICO',
        permissions: ['incidencias:resolver'],
      },
    );

    expect(resultado.statusCode).toBe(200);
    expect(resultado.resumen).toEqual({ total: 1, exitosos: 1, errores: 0 });
    expect(txMock.historialEstados.create).toHaveBeenCalledTimes(1);
  });

  it('impide que un tecnico suba evidencias via sincronizacion en lote a incidencias no asignadas a el', async () => {
    txMock.ordenTrabajo.findFirst.mockResolvedValue({
      id_orden: 'ord-otro',
      id_tecnico: 'tec-otro',
    });

    const resultado = await service.procesarLote(
      [
        {
          id_accion_local: 'acc-ev-1',
          tipo: 'subir_evidencia',
          payload: {
            id_incidencia: 'inc-1',
            id_tipo_evidencia: 1,
            url_evidencia: 'https://res.cloudinary.com/demo/image/upload/foto.jpg',
          },
          timestamp_local: '2026-11-25T15:00:00.000Z',
        },
      ],
      {
        sub: 'tec-1',
        rol: 'TECNICO',
        permissions: ['evidencias:subir'],
      },
    );

    expect(resultado.statusCode).toBe(207);
    expect(resultado.resumen).toEqual({ total: 1, exitosos: 0, errores: 1 });
    expect(resultado.detalle[0].estado).toBe('ERROR');
    expect(resultado.detalle[0].motivo).toContain('Solo el reportante que creó esta incidencia o el técnico asignado');
    expect(txMock.evidencia.create).not.toHaveBeenCalled();
  });

  it('permite que el tecnico asignado suba evidencias via sincronizacion en lote', async () => {
    txMock.ordenTrabajo.findFirst.mockResolvedValue({
      id_orden: 'ord-propia',
      id_tecnico: 'tec-1',
    });
    txMock.tipoEvidencia.findUnique.mockResolvedValue({
      id_tipo_evidencia: 1,
      nombre_tipo: 'Imagen',
    });
    txMock.evidencia.create.mockResolvedValue({ id_evidencia: 'ev-100' });

    const resultado = await service.procesarLote(
      [
        {
          id_accion_local: 'acc-ev-2',
          tipo: 'subir_evidencia',
          payload: {
            id_incidencia: 'inc-1',
            id_tipo_evidencia: 1,
            url_evidencia: 'https://res.cloudinary.com/demo/image/upload/foto.jpg',
          },
          timestamp_local: '2026-11-25T15:00:00.000Z',
        },
      ],
      {
        sub: 'tec-1',
        rol: 'TECNICO',
        permissions: ['evidencias:subir'],
      },
    );

    expect(resultado.statusCode).toBe(200);
    expect(resultado.resumen).toEqual({ total: 1, exitosos: 1, errores: 0 });
    expect(resultado.detalle[0].recurso_id).toBe('ev-100');
  });

  it('rechaza subir_evidencia en lote cuando un REPORTANTE intenta adjuntar en una incidencia ajena', async () => {
    txMock.incidencias.findUnique.mockResolvedValue({
      id_incidencia: 'inc-1',
      id_reportante: 'rep-dueno',
    });
    txMock.historialEstados.findFirst.mockResolvedValue({ id_estado: 1 });

    const resultado = await service.procesarLote(
      [
        {
          id_accion_local: 'acc-ev-rep-ajeno',
          tipo: 'subir_evidencia',
          payload: {
            id_incidencia: 'inc-1',
            id_tipo_evidencia: 1,
            url_evidencia: 'https://res.cloudinary.com/demo/image/upload/foto.jpg',
          },
          timestamp_local: '2026-11-25T15:00:00.000Z',
        },
      ],
      {
        sub: 'rep-otro',
        rol: 'REPORTANTE',
        permissions: ['evidencias:subir'],
      },
    );

    expect(resultado.statusCode).toBe(207);
    expect(resultado.resumen).toEqual({ total: 1, exitosos: 0, errores: 1 });
    expect(resultado.detalle[0].motivo).toContain('Solo el reportante que creó esta incidencia o el técnico asignado');
    expect(txMock.evidencia.create).not.toHaveBeenCalled();
  });

  it('rechaza subir_evidencia en lote cuando un SUPERVISOR intenta adjuntar en una incidencia que no reportó', async () => {
    txMock.incidencias.findUnique.mockResolvedValue({
      id_incidencia: 'inc-1',
      id_reportante: 'rep-dueno',
    });
    txMock.historialEstados.findFirst.mockResolvedValue({ id_estado: 1 });
    txMock.ordenTrabajo.findFirst.mockResolvedValue(null);

    const resultado = await service.procesarLote(
      [
        {
          id_accion_local: 'acc-ev-sup-ajeno',
          tipo: 'subir_evidencia',
          payload: {
            id_incidencia: 'inc-1',
            id_tipo_evidencia: 1,
            url_evidencia: 'https://res.cloudinary.com/demo/image/upload/foto.jpg',
          },
          timestamp_local: '2026-11-25T15:00:00.000Z',
        },
      ],
      {
        sub: 'sup-ajeno',
        rol: 'SUPERVISOR',
        permissions: ['evidencias:subir'],
      },
    );

    expect(resultado.statusCode).toBe(207);
    expect(resultado.resumen).toEqual({ total: 1, exitosos: 0, errores: 1 });
    expect(resultado.detalle[0].motivo).toContain('Solo el reportante que creó esta incidencia o el técnico asignado');
    expect(txMock.evidencia.create).not.toHaveBeenCalled();
  });

  it('rechaza subir_evidencia en lote cuando la incidencia ya está Cerrada (estado 8)', async () => {
    txMock.incidencias.findUnique.mockResolvedValue({
      id_incidencia: 'inc-1',
      id_reportante: 'rep-1',
    });
    txMock.historialEstados.findFirst.mockResolvedValue({ id_estado: 8 });

    const resultado = await service.procesarLote(
      [
        {
          id_accion_local: 'acc-ev-cerrada',
          tipo: 'subir_evidencia',
          payload: {
            id_incidencia: 'inc-1',
            id_tipo_evidencia: 1,
            url_evidencia: 'https://res.cloudinary.com/demo/image/upload/foto.jpg',
          },
          timestamp_local: '2026-11-25T15:00:00.000Z',
        },
      ],
      {
        sub: 'sup-1',
        rol: 'SUPERVISOR',
        permissions: ['evidencias:subir'],
      },
    );

    expect(resultado.statusCode).toBe(207);
    expect(resultado.resumen).toEqual({ total: 1, exitosos: 0, errores: 1 });
    expect(resultado.detalle[0].motivo).toContain('incidencia cerrada');
    expect(txMock.evidencia.create).not.toHaveBeenCalled();
  });

  it('preserva prioridades baja, alta y critica (incluso con tilde) y rechaza prioridades desconocidas en lote', async () => {
    (incidenciasServiceMock.crear as jest.Mock).mockResolvedValue({
      id_incidencia: 'inc-critica-8e',
    });

    const resultado = await service.procesarLote(
      [
        {
          id_accion_local: 'acc-prio-critica',
          tipo: 'crear_incidencia',
          payload: {
            id_activo: 'activo-real-1',
            titulo: 'Falla critica en tablero',
            descripcion: 'Corte total en edificio central',
            prioridad: 'Crítica',
          },
          timestamp_local: '2026-11-25T15:00:00.000Z',
        },
        {
          id_accion_local: 'acc-prio-invalida',
          tipo: 'crear_incidencia',
          payload: {
            id_activo: 'activo-real-1',
            titulo: 'Falla con prioridad invalida',
            descripcion: 'No debe degradarse silenciosamente a media',
            prioridad: 'urgente_extrema',
          },
          timestamp_local: '2026-11-25T15:01:00.000Z',
        },
      ],
      {
        sub: 'rep-1',
        rol: 'SUPERVISOR',
        email: 'rep@uct.cl',
        permissions: ['incidencias:crear', 'incidencias:clasificar_prioridad'],
      },
      'Bearer jwt-sync-123',
    );

    expect(resultado.statusCode).toBe(207);
    expect(resultado.resumen).toEqual({ total: 2, exitosos: 1, errores: 1 });
    expect(incidenciasServiceMock.crear).toHaveBeenCalledTimes(1);
    expect(incidenciasServiceMock.crear).toHaveBeenCalledWith(
      expect.objectContaining({
        id_activo: 'activo-real-1',
        prioridad: 'critica',
      }),
      'rep-1',
      'rep@uct.cl',
      'Bearer jwt-sync-123',
      ['incidencias:crear', 'incidencias:clasificar_prioridad'],
    );
    expect(resultado.detalle[1].estado).toBe('ERROR');
    expect(resultado.detalle[1].motivo).toContain('prioridad debe ser una de');
  });

  it('valida longitud maxima (500) y sanitiza XSS en comentario al ejecutar actualizar_estado', async () => {
    const historialCreateSpy = jest.fn().mockResolvedValue({ id_historial: 'hist-xss' });
    (prismaMock.$transaction as unknown as jest.Mock).mockImplementation(async (callback: any) =>
      callback({
        incidencias: {
          findUnique: jest.fn().mockResolvedValue({ id_incidencia: 'inc-com-1' }),
        },
        estadoIncidencia: {
          findUnique: jest.fn().mockResolvedValue({ id_estado: 6, nombre_estado: 'Resuelta' }),
        },
        ordenTrabajo: {
          findFirst: jest.fn().mockResolvedValue({
            id_orden: 'ot-com-1',
            id_tecnico: 'tec-1',
            diagnostico_tecnico: 'Diagnóstico previo',
          }),
        },
        historialEstados: {
          findFirst: jest.fn().mockResolvedValue({
            id_historial: 'hist-prev',
            id_estado: 5,
            fecha_creacion: new Date('2026-11-25T10:00:00.000Z'),
            estado: { id_estado: 5, nombre_estado: 'En reparación' },
          }),
          create: historialCreateSpy,
        },
      }),
    );

    const resultado = await service.procesarLote(
      [
        {
          id_accion_local: 'acc-com-largo',
          tipo: 'actualizar_estado',
          payload: {
            id_incidencia: 'inc-com-1',
            id_estado: 6,
            comentario: 'x'.repeat(501),
          },
          timestamp_local: '2026-11-25T12:00:00.000Z',
        },
        {
          id_accion_local: 'acc-com-valido',
          tipo: 'actualizar_estado',
          payload: {
            id_incidencia: 'inc-com-1',
            id_estado: 6,
            comentario: '  <script>alert(1)</script>Falla reparada en terreno  ',
          },
          timestamp_local: '2026-11-25T12:05:00.000Z',
        },
      ],
      {
        sub: 'tec-1',
        rol: 'TECNICO',
        permissions: ['incidencias:resolver'],
      },
    );

    expect(resultado.statusCode).toBe(207);
    expect(resultado.resumen).toEqual({ total: 2, exitosos: 1, errores: 1 });
    expect(resultado.detalle[0].estado).toBe('ERROR');
    expect(resultado.detalle[0].motivo).toContain('500 caracteres');
    expect(resultado.detalle[1].estado).toBe('OK');
    expect(historialCreateSpy).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id_incidencia: 'inc-com-1',
        id_estado: 6,
        id_usuario_cambio: 'tec-1',
        comentario: expect.not.stringContaining('<script>'),
      }),
    });
  });

  it('aplica PBAC estricto por transicion y ownership tecnico en actualizar_estado offline (SUPERVISOR vs TECNICO)', async () => {
    const historialCreateSpy = jest.fn().mockResolvedValue({ id_historial: 'hist-sup' });
    (prismaMock.$transaction as unknown as jest.Mock).mockImplementation(async (callback: any) =>
      callback({
        incidencias: {
          findUnique: jest.fn().mockResolvedValue({ id_incidencia: 'inc-pbac-1', id_reportante: 'rep-1' }),
        },
        estadoIncidencia: {
          findUnique: jest.fn().mockImplementation(async ({ where }: any) => ({
            id_estado: where.id_estado,
            nombre_estado: where.id_estado === 7 ? 'Verificada' : 'Resuelta',
          })),
        },
        ordenTrabajo: {
          findFirst: jest.fn().mockResolvedValue({ id_orden: 'ot-1', id_tecnico: 'tec-titular' }),
        },
        historialEstados: {
          findFirst: jest.fn().mockResolvedValue({
            id_historial: 'hist-6',
            id_estado: 6,
            fecha_creacion: new Date('2026-11-25T10:00:00.000Z'),
            estado: { id_estado: 6, nombre_estado: 'Resuelta' },
          }),
          create: historialCreateSpy,
        },
      }),
    );

    // 1. TECNICO intentando transicion exclusiva de SUPERVISOR (6 -> 7) -> ERROR
    const resTecnico = await service.procesarLote(
      [
        {
          id_accion_local: 'acc-tec-prohibida',
          tipo: 'actualizar_estado',
          payload: { id_incidencia: 'inc-pbac-1', id_estado: 7 },
          timestamp_local: '2026-11-25T12:00:00.000Z',
        },
      ],
      { sub: 'tec-titular', rol: 'TECNICO', permissions: ['incidencias:resolver'] },
    );
    expect(resTecnico.statusCode).toBe(207);
    expect(resTecnico.detalle[0].estado).toBe('ERROR');
    expect(resTecnico.detalle[0].motivo).toContain('Acceso denegado');

    // 2. SUPERVISOR con permiso incidencias:verificar ejecutando 6 -> 7 -> OK
    const resSupervisor = await service.procesarLote(
      [
        {
          id_accion_local: 'acc-sup-ok',
          tipo: 'actualizar_estado',
          payload: { id_incidencia: 'inc-pbac-1', id_estado: 7 },
          timestamp_local: '2026-11-25T12:05:00.000Z',
        },
      ],
      { sub: 'sup-1', rol: 'SUPERVISOR', permissions: ['incidencias:verificar'] },
    );
    expect(resSupervisor.statusCode).toBe(200);
    expect(resSupervisor.detalle[0].estado).toBe('OK');
    expect(historialCreateSpy).toHaveBeenCalledTimes(1);
  });

  it('TAL-185 / TAL-194: resolver offline conserva el diagnóstico, registra el informe y emite efectos WS/RabbitMQ', async () => {
    const updateOrdenSpy = jest.fn().mockResolvedValue({});
    const updateManyOrdenSpy = jest.fn().mockResolvedValue({ count: 1 });
    const emitirEfectosSpy = jest.fn().mockResolvedValue(undefined);
    const txLocal = {
      incidencias: {
        findUnique: jest.fn().mockResolvedValue({
          id_incidencia: 'inc-paridad-1',
          id_activo: 'act-1',
          id_reportante: 'rep-1',
          titulo: 'Falla proyector',
          prioridad: 'alta',
        }),
      },
      estadoIncidencia: {
        findUnique: jest.fn().mockResolvedValue({ id_estado: 6, nombre_estado: 'Resuelta' }),
      },
      ordenTrabajo: {
        findFirst: jest.fn().mockResolvedValue({
          id_orden: 'ot-paridad-1',
          id_tecnico: 'tec-1',
          diagnostico_tecnico: 'Lámpara quemada',
        }),
        update: updateOrdenSpy,
        updateMany: updateManyOrdenSpy,
      },
      historialEstados: {
        findFirst: jest.fn().mockResolvedValue({
          id_historial: 'h-5',
          id_estado: 5,
          fecha_creacion: new Date('2026-11-25T10:00:00.000Z'),
          estado: { id_estado: 5, nombre_estado: 'En reparación' },
        }),
        create: jest.fn().mockResolvedValue({ id_historial: 'h-6' }),
      },
    };
    const prismaLocal = {
      $transaction: jest.fn((cb: any) => cb(txLocal)),
    } as unknown as PrismaService;
    const incServiceLocal = {
      crear: jest.fn(),
      emitirEfectosCambioEstado: emitirEfectosSpy,
    } as unknown as IncidenciasService;

    const svcLocal = new SincronizacionService(prismaLocal, incServiceLocal);
    const res = await svcLocal.procesarLote(
      [
        {
          id_accion_local: 'acc-res-paridad',
          tipo: 'actualizar_estado',
          payload: {
            id_incidencia: 'inc-paridad-1',
            id_estado: 6,
            comentario: 'Lámpara sustituida offline',
            diagnostico_tecnico: 'Lámpara quemada, reemplazada por repuesto original',
          },
          timestamp_local: '2026-11-25T12:00:00.000Z',
        },
      ],
      {
        sub: 'tec-1',
        rol: 'TECNICO',
        email: 'tec@uct.cl',
        permissions: ['incidencias:resolver'],
      },
      'Bearer jwt-offline',
    );

    expect(res.statusCode).toBe(200);
    expect(updateOrdenSpy).not.toHaveBeenCalled();
    expect(txLocal.historialEstados.create).toHaveBeenCalledWith({
      data: {
        id_incidencia: 'inc-paridad-1',
        id_estado: 6,
        id_usuario_cambio: 'tec-1',
        comentario: 'Lámpara sustituida offline',
      },
    });
    expect(updateManyOrdenSpy).toHaveBeenCalledWith({
      where: { id_incidencia: 'inc-paridad-1', fecha_cierre: null },
      data: { fecha_cierre: expect.any(Date) },
    });
      expect(emitirEfectosSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          idEstadoNuevo: 6,
          usuarioId: 'tec-1',
          comentario: 'Lámpara sustituida offline',
          incidencia: expect.objectContaining({
            diagnostico_tecnico: 'Lámpara quemada',
          }),
        }),
      );
    });

  it('evita duplicar incidencias cuando se reenvia el mismo id_accion_local (idempotencia)', async () => {
    const crearSpy = jest.fn().mockResolvedValue({ id_incidencia: 'inc-creada-unica' });
    const prismaLocal = {} as unknown as PrismaService;
    const incServiceLocal = {
      crear: crearSpy,
    } as unknown as IncidenciasService;
    const svcLocal = new SincronizacionService(prismaLocal, incServiceLocal);

    const acciones = [
      {
        id_accion_local: 'acc-offline-dup-1',
        tipo: 'crear_incidencia' as const,
        payload: {
          id_activo: '11111111-1111-4111-8111-111111111111',
          titulo: 'Incidencia creada offline',
          descripcion: 'No debe duplicarse en reintentos',
        },
        timestamp_local: '2026-12-01T18:00:00.000Z',
      },
    ];
    const usuario = {
      sub: 'rep-1',
      rol: 'REPORTANTE',
      email: 'rep@uct.cl',
      permissions: ['incidencias:crear'],
    };

    const res1 = await svcLocal.procesarLote(acciones, usuario, 'Bearer jwt-1');
    const res2 = await svcLocal.procesarLote(acciones, usuario, 'Bearer jwt-1');

    expect(crearSpy).toHaveBeenCalledTimes(1);
    expect(res1.statusCode).toBe(200);
    expect(res1.detalle[0]).toEqual({
      id_accion_local: 'acc-offline-dup-1',
      estado: 'OK',
      recurso_id: 'inc-creada-unica',
    });
    expect(res2.statusCode).toBe(200);
    expect(res2.detalle[0]).toEqual({
      id_accion_local: 'acc-offline-dup-1',
      estado: 'OK',
      recurso_id: 'inc-creada-unica',
    });
  });
});
