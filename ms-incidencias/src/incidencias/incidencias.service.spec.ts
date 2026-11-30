import { HttpService } from '@nestjs/axios';
import { PrismaService } from '../prisma/prisma.service';
import { IncidenciasService } from './incidencias.service';
import { of, throwError } from 'rxjs';

describe('IncidenciasService notifications', () => {
  const incidenciaCreada = {
    id_incidencia: 'incidencia-1',
    id_activo: 'activo-1',
    id_reportante: 'reportante-1',
    titulo: 'Falla de proyector',
    descripcion: 'No enciende',
    fecha_creacion: new Date('2026-10-05T12:00:00Z'),
    historial_estados: [
      { estado: { id_estado: 1, nombre_estado: 'Reportada' } },
    ],
  };
const transaction = {
    estadoIncidencia: { findFirst: jest.fn(), findUnique: jest.fn() },
    incidencias: { create: jest.fn(), findUnique: jest.fn() },
    historialEstados: { create: jest.fn() },
    ordenTrabajo: { findFirst: jest.fn().mockResolvedValue({ id_orden: 'ord-1', id_tecnico: 'tecnico-1' }) }, // <--- Añadir esta línea
  };
  const prisma = {
    $transaction: jest.fn(
      (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
    ),
  } as unknown as PrismaService;
  const postMock = jest.fn();
  const httpService = { post: postMock } as unknown as HttpService;
  const service = new IncidenciasService(prisma, httpService);

  beforeEach(() => {
    jest.clearAllMocks();
    delete (httpService as any).get;
    transaction.estadoIncidencia.findFirst.mockResolvedValue({
      id_estado: 1,
      nombre_estado: 'Reportada',
    });
    transaction.incidencias.create.mockResolvedValue(incidenciaCreada);
    transaction.incidencias.findUnique.mockResolvedValue(incidenciaCreada);
    transaction.historialEstados.create.mockResolvedValue({});
    postMock.mockReturnValue(of({ data: { status: 'encolada' } }));
  });

  it('notifica después de crear la incidencia y devuelve la respuesta original', async () => {
    const resultado = await service.crear(
      {
        id_activo: 'activo-1',
        titulo: 'Falla de proyector',
        descripcion: 'No enciende',
      },
      'reportante-1',
      'reportante@example.com',
    );

    expect(resultado).toMatchObject({
      id_incidencia: 'incidencia-1',
      titulo: 'Falla de proyector',
    });
    expect(postMock).toHaveBeenCalledWith(
      'http://ms-notificaciones:3004/notificar',
      {
        email: 'reportante@example.com',
        asunto: 'Nueva Incidencia Reportada: Falla de proyector',
        cuerpoMensaje:
          'La incidencia "Falla de proyector" fue reportada correctamente.',
      },
    );
    expect(
      (prisma.$transaction as jest.Mock).mock.invocationCallOrder[0],
    ).toBeLessThan(
      postMock.mock.invocationCallOrder[0],
    );
  });

  it('no propaga fallos de notificación ni altera la respuesta de creación', async () => {
    postMock.mockReturnValue(
      throwError(() => new Error('servicio no disponible')),
    );

    await expect(
      service.crear(
        {
          id_activo: 'activo-1',
          titulo: 'Falla de proyector',
          descripcion: 'No enciende',
        },
        'reportante-1',
        'reportante@example.com',
      ),
    ).resolves.toMatchObject({
      id_incidencia: 'incidencia-1',
      titulo: 'Falla de proyector',
    });
  });

  it('notifica al cambiar el estado de En reparación (5) a Resuelta (6) con comentario obligatorio', async () => {
    const incidenciaEnReparacion = {
      ...incidenciaCreada,
      historial_estados: [
        { estado: { id_estado: 5, nombre_estado: 'En reparación' } },
      ],
    };
    const incidenciaResuelta = {
      ...incidenciaCreada,
      historial_estados: [
        { estado: { id_estado: 6, nombre_estado: 'Resuelta' } },
      ],
    };
    transaction.incidencias.findUnique
      .mockResolvedValueOnce(incidenciaEnReparacion)
      .mockResolvedValueOnce(incidenciaResuelta);
    transaction.estadoIncidencia.findUnique.mockResolvedValue({
      id_estado: 6,
      nombre_estado: 'Resuelta',
    });

    const resultado = await service.actualizarEstado(
      'incidencia-1',
      6,
      'tecnico-1',
      'Técnico',
      'tecnico@example.com',
      undefined,
      'Se reemplazó la lámpara óptica y se verificó proyección.',
      ['incidencias:resolver'],
    );

    expect(resultado.estado?.nombre_estado).toBe('Resuelta');
    expect(resultado.estado?.es_final).toBe(false);
    expect(resultado.estado?.orden).toBe(6);
    expect(postMock).toHaveBeenCalledWith(
      'http://ms-notificaciones:3004/notificar',
      {
        email: 'tecnico@example.com',
        asunto: 'Incidencia Resuelta: Falla de proyector',
        cuerpoMensaje: 'La incidencia "Falla de proyector" fue resuelta.',
      },
    );
  });

  describe('TAL-115: Prioridad Dinámica en IncidenciasService', () => {
    it('incluye campos de prioridad relativa y escalamiento al consultar o crear incidencia', async () => {
      const resultado = await service.crear(
        {
          id_activo: 'activo-1',
          titulo: 'Falla de proyector',
          descripcion: 'No enciende',
        },
        'reportante-1',
        'reportante@example.com',
      );

      expect(resultado).toHaveProperty('prioridad');
      expect(resultado).toHaveProperty('prioridad_original');
      expect(resultado).toHaveProperty('prioridad_relativa');
      expect(resultado).toHaveProperty('escalada');
      expect(resultado).toHaveProperty('tiempo_inactividad_horas');
    });

    it('retorna el calculo individual de prioridad dinamica con obtenerPrioridadDinamica', async () => {
      const mockPrisma = prisma as any;
      mockPrisma.incidencias = {
        findUnique: jest.fn().mockResolvedValue({
          ...incidenciaCreada,
          fecha_creacion: new Date(Date.now() - 72 * 3600 * 1000), // 72 horas (> 48h)
        }),
      };

      const resultado = await service.obtenerPrioridadDinamica('incidencia-1');

      expect(resultado.valido).toBe(true);
      expect(resultado.escalada).toBe(true);
      expect(resultado.tiempo_inactividad_horas).toBeGreaterThanOrEqual(72);
      expect(resultado.prioridad_relativa).toBe('Alta'); // Base Media -> Alta
      expect(resultado.motivo_escalamiento).toContain('Inactividad superior a 48h');
    });
  });

  describe('TAL-117: Exportación de Incidencias a Excel y CSV', () => {
    it('exporta el listado completo a Excel (.xlsx) por defecto', async () => {
      const mockPrisma = prisma as any;
      mockPrisma.incidencias = {
        findMany: jest.fn().mockResolvedValue([incidenciaCreada]),
      };

      const resultado = await service.exportarIncidencias();

      expect(resultado).toBeDefined();
      expect(resultado.contentType).toBe(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      expect(resultado.filename).toContain('.xlsx');
      expect(resultado.totalFilas).toBe(1);
      expect(resultado.buffer).toBeInstanceOf(Buffer);
      expect(resultado.buffer.length).toBeGreaterThan(0);
    });

    it('exporta a CSV cuando se especifica el formato csv', async () => {
      const mockPrisma = prisma as any;
      mockPrisma.incidencias = {
        findMany: jest.fn().mockResolvedValue([incidenciaCreada]),
      };

      const resultado = await service.exportarIncidencias({ formato: 'csv' });

      expect(resultado).toBeDefined();
      expect(resultado.contentType).toBe('text/csv; charset=utf-8');
      expect(resultado.filename).toContain('.csv');
      expect(resultado.totalFilas).toBe(1);
      expect(resultado.buffer).toBeInstanceOf(Buffer);
      expect(resultado.buffer.toString('utf-8')).toContain('Falla de proyector');
    });

    it('aplica filtros de activo y estado al exportar', async () => {
      const mockPrisma = prisma as any;
      const findManyMock = jest.fn().mockResolvedValue([incidenciaCreada]);
      mockPrisma.incidencias = { findMany: findManyMock };

      await service.exportarIncidencias({
        id_activo: 'activo-1',
        id_estado: 1,
      });

      expect(findManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id_activo: 'activo-1' }),
        }),
      );
    });
  });

  describe('TAL-201: Enriquecimiento de Técnico Real, Mis Asignadas y Resumen Dashboard', () => {
    it('enriquece obtener() con datos de orden de trabajo, técnico real, reportante y activo', async () => {
      const mockPrisma = prisma as any;
      const fechaAsignacion = new Date('2026-10-06T09:30:00Z');
      mockPrisma.incidencias = {
        findUnique: jest.fn().mockResolvedValue({
          ...incidenciaCreada,
          ordenes_trabajo: [
            {
              id_orden: 'orden-101',
              id_incidencia: 'incidencia-1',
              id_tecnico: 'tecnico-real-uuid',
              diagnostico_tecnico: 'Cambio de lámpara óptica',
              fecha_creacion: fechaAsignacion,
            },
          ],
        }),
      };

      const getMock = jest.fn((url: string) => {
        if (url.includes('/activos')) {
          return of({
            data: {
              datos: [
                {
                  id: 'activo-1',
                  nombre: 'Proyector Epson Aula 301',
                  codigoQr: 'ACT-2026-0301',
                },
              ],
            },
          });
        }
        return of({
          data: {
            datos: [
              {
                id_usuario: 'tecnico-real-uuid',
                nombre: 'Carlos',
                apellido: 'Ruiz',
                email: 'carlos.ruiz@duoc.cl',
              },
              {
                id_usuario: 'reportante-1',
                nombre: 'Ana',
                apellido: 'Gómez',
                email: 'ana.gomez@duoc.cl',
              },
            ],
          },
        });
      });
      (httpService as any).get = getMock;

      const resultado = await service.obtener('incidencia-1', 'Bearer token-123');

      expect(resultado).toMatchObject({
        id_incidencia: 'incidencia-1',
        id_orden: 'orden-101',
        id_tecnico: 'tecnico-real-uuid',
        nombre_tecnico: 'Carlos Ruiz',
        tecnico_asignado: 'Carlos Ruiz',
        nombre_reportante: 'Ana Gómez',
        nombre_activo: 'Proyector Epson Aula 301',
        codigo_qr_activo: 'ACT-2026-0301',
        diagnostico_tecnico: 'Cambio de lámpara óptica',
        fecha_asignacion: fechaAsignacion,
      });
    });

    it('calcula el resumen global de métricas en obtenerResumenMetricas() sobre toda la BD', async () => {
      const mockPrisma = prisma as any;
      mockPrisma.incidencias = {
        findMany: jest.fn().mockResolvedValue([
          {
            ...incidenciaCreada,
            id_incidencia: 'inc-rep',
            titulo: 'Falla eléctrica crítica en servidor',
            historial_estados: [{ estado: { id_estado: 1, nombre_estado: 'Pendiente de revisión' } }],
            ordenes_trabajo: [],
          },
          {
            ...incidenciaCreada,
            id_incidencia: 'inc-asig',
            fecha_creacion: new Date(),
            historial_estados: [{ estado: { id_estado: 3, nombre_estado: 'Asignada' } }],
            ordenes_trabajo: [{ id_orden: 'ord-1', id_tecnico: 'tec-1' }],
          },
          {
            ...incidenciaCreada,
            id_incidencia: 'inc-res',
            historial_estados: [{ estado: { id_estado: 6, nombre_estado: 'Resuelta' } }],
            ordenes_trabajo: [{ id_orden: 'ord-2', id_tecnico: 'tec-1' }],
          },
        ]),
      };

      const resumen = await service.obtenerResumenMetricas();

      expect(resumen).toEqual(
        expect.objectContaining({
          total: 3,
          pendientes: 1,
          en_proceso: 1,
          activas: 2,
          reportadas: 1,
          asignadas: 1,
          criticas: 1,
          resueltas: 1,
          cerradas: 0,
          sin_asignar: 1,
        }),
      );
    });

    it('separa el estado Cerrada (8) de Órdenes Resueltas (6) para no inflar el contador de Resueltas en el Dashboard', async () => {
      const mockPrisma = prisma as any;
      mockPrisma.incidencias = {
        findMany: jest.fn().mockResolvedValue([
          {
            ...incidenciaCreada,
            id_incidencia: 'inc-resuelta-1',
            historial_estados: [{ estado: { id_estado: 6, nombre_estado: 'Resuelta' } }],
            ordenes_trabajo: [{ id_orden: 'ord-real-1', id_tecnico: 'tec-1' }],
          },
          {
            ...incidenciaCreada,
            id_incidencia: 'inc-cerrada-1',
            historial_estados: [{ estado: { id_estado: 8, nombre_estado: 'Cerrada' } }],
            ordenes_trabajo: [],
          },
        ]),
      };

      const resumen = await service.obtenerResumenMetricas();

      expect(resumen.total).toBe(2);
      expect(resumen.resueltas).toBe(1);
      expect(resumen.cerradas).toBe(1);
    });
  });

  describe('TAL-185: Emisión WebSocket y Sincronización RabbitMQ (TAL-11)', () => {
    it('emite el evento incidencia_actualizada por WebSocket y RabbitMQ al actualizar estado', async () => {
      const mockGateway = {
        emitirIncidenciaActualizada: jest.fn().mockReturnValue({ tiempoMs: 1.5 }),
      } as any;
      const mockRabbitmq = {
        emitirIncidenciaActualizada: jest.fn().mockResolvedValue(true),
      } as any;

      const customService = new IncidenciasService(
        prisma,
        httpService,
        mockRabbitmq,
        undefined as any,
        undefined as any,
        undefined as any,
        mockGateway,
      );

      const incidenciaResuelta = {
        ...incidenciaCreada,
        historial_estados: [
          { estado: { id_estado: 6, nombre_estado: 'Resuelta' } },
        ],
      };
      const incidenciaVerificada = {
        ...incidenciaCreada,
        historial_estados: [
          { estado: { id_estado: 7, nombre_estado: 'Verificada' } },
        ],
      };

      transaction.incidencias.findUnique
        .mockResolvedValueOnce(incidenciaResuelta)
        .mockResolvedValueOnce(incidenciaVerificada);
      transaction.estadoIncidencia.findUnique.mockResolvedValue({
        id_estado: 7,
        nombre_estado: 'Verificada',
      });

      const resultado = await customService.actualizarEstado(
        'incidencia-1',
        7,
        'supervisor-1',
        'SUPERVISOR',
        undefined,
        undefined,
        undefined,
        ['incidencias:verificar'],
      );

      expect(resultado).toBeDefined();
      expect(mockGateway.emitirIncidenciaActualizada).toHaveBeenCalledWith(
        expect.objectContaining({
          id_incidencia: 'incidencia-1',
          nuevo_estado: 'Verificada',
          usuario_responsable: 'supervisor-1',
          tipo_evento: 'CAMBIO_ESTADO',
        }),
        null,
      );
      expect(mockRabbitmq.emitirIncidenciaActualizada).toHaveBeenCalledWith(
        expect.objectContaining({
          evento: 'INCIDENCIA_ACTUALIZADA',
          id_incidencia: 'incidencia-1',
          nuevo_estado: 'Verificada',
          usuario_responsable: 'supervisor-1',
          tipo_evento: 'CAMBIO_ESTADO',
          titulo: 'Falla de proyector',
        }),
      );
    });

    it('incluye email en evento crítico y emailReportante al resolver incidencia vía RabbitMQ (TAL-177)', async () => {
      const mockRabbitmq = {
        emitirIncidenciaCritica: jest.fn().mockResolvedValue(true),
        emitirIncidenciaActualizada: jest.fn().mockResolvedValue(true),
      } as any;

      const customService = new IncidenciasService(
        prisma,
        httpService,
        mockRabbitmq,
      );
      jest.spyOn(customService as any, 'resolverUsuarios').mockResolvedValue(
        new Map([
          ['reportante-1', { nombre: 'Ana', apellido: 'Gómez', email: 'ana.reportante@uct.cl' }],
        ]),
      );

      await customService.crear(
        {
          id_activo: 'activo-1',
          titulo: 'Corte eléctrico',
          descripcion: 'Tablero principal sin energía',
          prioridad: 'critica' as any,
        },
        'reportante-1',
        'ana.reportante@uct.cl',
      );

      expect(mockRabbitmq.emitirIncidenciaCritica).toHaveBeenCalledWith(
        expect.objectContaining({
          evento: 'INCIDENCIA_CRITICA_REGISTRADA',
          email: 'ana.reportante@uct.cl',
          prioridad: 'critica',
        }),
      );

      const incidenciaEnReparacion = {
        ...incidenciaCreada,
        historial_estados: [
          { estado: { id_estado: 5, nombre_estado: 'En reparación' } },
        ],
      };
      const incidenciaResuelta = {
        ...incidenciaCreada,
        historial_estados: [
          { estado: { id_estado: 6, nombre_estado: 'Resuelta' } },
        ],
      };
      transaction.incidencias.findUnique
        .mockResolvedValueOnce(incidenciaEnReparacion)
        .mockResolvedValueOnce(incidenciaResuelta);
      transaction.estadoIncidencia.findUnique.mockResolvedValue({
        id_estado: 6,
        nombre_estado: 'Resuelta',
      });

      await customService.actualizarEstado(
        'incidencia-1',
        6,
        'tecnico-1',
        'TECNICO',
        'tecnico@uct.cl',
        undefined,
        'Falla eléctrica resuelta y probada.',
        ['incidencias:resolver'],
      );

      expect(mockRabbitmq.emitirIncidenciaActualizada).toHaveBeenCalledWith(
        expect.objectContaining({
          evento: 'INCIDENCIA_ACTUALIZADA',
          nuevo_estado: 'Resuelta',
          titulo: 'Falla de proyector',
          emailReportante: 'ana.reportante@uct.cl',
          email: 'ana.reportante@uct.cl',
        }),
      );
    });
  });

  describe('TAL-128: obtenerEstadisticasTiempoResolucion', () => {
    it('calcula MTTR tomando el paso a Resuelta más reciente respecto a la orden vigente y genera desgloses y conteos', async () => {
      const mockIncidencias = [
        {
          id_incidencia: 'inc-1',
          id_activo: 'act-1',
          prioridad: 'alta',
          fecha_creacion: new Date('2026-11-01T09:00:00Z'),
          ordenes_trabajo: [
            {
              id_orden: 'ot-1',
              id_tecnico: 'tec-1',
              fecha_creacion: new Date('2026-11-01T10:00:00Z'),
            },
          ],
          historial_estados: [
            {
              id_historial: 'h-1',
              fecha_creacion: new Date('2026-11-01T09:00:00Z'),
              estado: { id_estado: 1, nombre_estado: 'Reportada' },
            },
            {
              id_historial: 'h-2',
              fecha_creacion: new Date('2026-11-01T14:30:00Z'),
              estado: { id_estado: 3, nombre_estado: 'Resuelta' },
            },
          ],
        },
        {
          id_incidencia: 'inc-2',
          id_activo: 'act-2',
          prioridad: 'media',
          fecha_creacion: new Date('2026-11-02T08:00:00Z'),
          ordenes_trabajo: [
            {
              id_orden: 'ot-anterior',
              id_tecnico: 'tec-1',
              fecha_creacion: new Date('2026-11-02T08:30:00Z'),
            },
            {
              id_orden: 'ot-vigente',
              id_tecnico: 'tec-2',
              fecha_creacion: new Date('2026-11-02T10:00:00Z'),
            },
          ],
          historial_estados: [
            {
              id_historial: 'h-3',
              fecha_creacion: new Date('2026-11-02T08:00:00Z'),
              estado: { id_estado: 1, nombre_estado: 'Reportada' },
            },
            {
              id_historial: 'h-4',
              fecha_creacion: new Date('2026-11-02T12:00:00Z'),
              estado: { id_estado: 3, nombre_estado: 'resuelta' }, // case-insensitive
            },
            {
              id_historial: 'h-5',
              fecha_creacion: new Date('2026-11-02T15:00:00Z'),
              estado: { id_estado: 4, nombre_estado: 'Cerrada' },
            },
          ],
        },
        {
          // Incidencia pendiente (no resuelta, sin ordenes de trabajo)
          id_incidencia: 'inc-3',
          id_activo: 'act-1',
          prioridad: 'baja',
          fecha_creacion: new Date('2026-11-03T10:00:00Z'),
          ordenes_trabajo: [],
          historial_estados: [
            {
              id_historial: 'h-6',
              fecha_creacion: new Date('2026-11-03T10:00:00Z'),
              estado: { id_estado: 1, nombre_estado: 'Reportada' },
            },
          ],
        },
      ];

      const mockPrisma = {
        incidencias: {
          findMany: jest.fn().mockResolvedValue(mockIncidencias),
        },
        $queryRaw: jest.fn().mockResolvedValue([]),
      } as unknown as PrismaService;

      const mockHttp = {
        get: jest.fn().mockReturnValue(of({ data: { datos: [] } })),
      } as unknown as HttpService;

      const statsService = new IncidenciasService(mockPrisma, mockHttp);

      // Espiar y mockear resolutores
      jest.spyOn(statsService as any, 'resolverActivos').mockResolvedValue(
        new Map([
          ['act-1', { nombre: 'Generador Principal' }],
          ['act-2', { nombre: 'Bomba de Agua' }],
        ]),
      );
      jest.spyOn(statsService as any, 'resolverUsuarios').mockResolvedValue(
        new Map([
          ['tec-1', { nombre: 'Carlos', apellido: 'Santana' }],
          ['tec-2', { nombre: 'Maria', apellido: 'Lopez' }],
        ]),
      );

      const resultado = await statsService.obtenerEstadisticasTiempoResolucion('Bearer token');

      // inc-1: 14:30 - 10:00 = 4.5 horas
      // inc-2: 12:00 - 10:00 = 2.0 horas (ot-vigente)
      // promedio = (4.5 + 2.0) / 2 = 3.25
      expect(resultado.totalOrdenesCerradas).toBe(2);
      expect(resultado.promedioHorasTotal).toBe(3.25);

      // Desglose por Técnico
      expect(resultado.desglosePorTecnico).toHaveLength(2);
      const tec1 = resultado.desglosePorTecnico.find((t) => t.id_tecnico === 'tec-1');
      expect(tec1).toEqual({
        id_tecnico: 'tec-1',
        nombre_tecnico: 'Carlos Santana',
        totalOrdenesCerradas: 1,
        promedioHoras: 4.5,
      });
      const tec2 = resultado.desglosePorTecnico.find((t) => t.id_tecnico === 'tec-2');
      expect(tec2).toEqual({
        id_tecnico: 'tec-2',
        nombre_tecnico: 'Maria Lopez',
        totalOrdenesCerradas: 1,
        promedioHoras: 2.0,
      });

      // Desglose por Activo
      expect(resultado.desglosePorActivo).toHaveLength(2);
      const act1 = resultado.desglosePorActivo.find((a) => a.id_activo === 'act-1');
      expect(act1).toEqual({
        id_activo: 'act-1',
        nombre_activo: 'Generador Principal',
        totalOrdenesCerradas: 1,
        promedioHoras: 4.5,
      });

      // Conteos globales
      expect(resultado.conteoPorEstado).toEqual({
        Resuelta: 1,
        Cerrada: 1,
        Reportada: 1,
      });
      expect(resultado.conteoPorPrioridad).toEqual({
        alta: 1,
        media: 1,
        baja: 1,
      });
    });

    it('caso borde: sin órdenes resueltas retorna promedioHorasTotal: 0 sin NaN ni Infinity', async () => {
      const mockIncidencias = [
        {
          id_incidencia: 'inc-1',
          id_activo: 'act-1',
          prioridad: 'baja',
          fecha_creacion: new Date('2026-11-01T10:00:00Z'),
          ordenes_trabajo: [
            {
              id_orden: 'ot-1',
              id_tecnico: 'tec-1',
              fecha_creacion: new Date('2026-11-01T11:00:00Z'),
            },
          ],
          historial_estados: [
            {
              id_historial: 'h-1',
              fecha_creacion: new Date('2026-11-01T10:00:00Z'),
              estado: { id_estado: 1, nombre_estado: 'Reportada' },
            },
            {
              id_historial: 'h-2',
              fecha_creacion: new Date('2026-11-01T11:00:00Z'),
              estado: { id_estado: 2, nombre_estado: 'Asignada' },
            },
          ],
        },
      ];

      const mockPrisma = {
        incidencias: {
          findMany: jest.fn().mockResolvedValue(mockIncidencias),
        },
        $queryRaw: jest.fn().mockResolvedValue([]),
      } as unknown as PrismaService;

      const mockHttp = {
        get: jest.fn().mockReturnValue(of({ data: { datos: [] } })),
      } as unknown as HttpService;

      const statsService = new IncidenciasService(mockPrisma, mockHttp);
      jest.spyOn(statsService as any, 'resolverActivos').mockResolvedValue(new Map());
      jest.spyOn(statsService as any, 'resolverUsuarios').mockResolvedValue(new Map());

      const resultado = await statsService.obtenerEstadisticasTiempoResolucion();

      expect(resultado.totalOrdenesCerradas).toBe(0);
      expect(resultado.promedioHorasTotal).toBe(0);
      expect(Number.isNaN(resultado.promedioHorasTotal)).toBe(false);
      expect(Number.isFinite(resultado.promedioHorasTotal)).toBe(true);
      expect(resultado.desglosePorTecnico).toEqual([]);
      expect(resultado.desglosePorActivo).toEqual([]);
      expect(resultado.conteoPorEstado).toEqual({ Asignada: 1 });
      expect(resultado.conteoPorPrioridad).toEqual({ baja: 1 });
    });

    it('maneja fallback a null cuando resolutores de activos y usuarios no tienen datos', async () => {
      const mockIncidencias = [
        {
          id_incidencia: 'inc-1',
          id_activo: 'act-desconocido',
          prioridad: 'critica',
          fecha_creacion: new Date('2026-11-01T10:00:00Z'),
          ordenes_trabajo: [
            {
              id_orden: 'ot-1',
              id_tecnico: null,
              fecha_creacion: new Date('2026-11-01T10:00:00Z'),
            },
          ],
          historial_estados: [
            {
              id_historial: 'h-1',
              fecha_creacion: new Date('2026-11-01T12:00:00Z'),
              estado: { id_estado: 3, nombre_estado: 'RESUELTA' },
            },
          ],
        },
      ];

      const mockPrisma = {
        incidencias: {
          findMany: jest.fn().mockResolvedValue(mockIncidencias),
        },
        $queryRaw: jest.fn().mockResolvedValue([]),
      } as unknown as PrismaService;

      const mockHttp = {
        get: jest.fn().mockReturnValue(of({ data: { datos: [] } })),
      } as unknown as HttpService;

      const statsService = new IncidenciasService(mockPrisma, mockHttp);
      jest.spyOn(statsService as any, 'resolverActivos').mockResolvedValue(new Map());
      jest.spyOn(statsService as any, 'resolverUsuarios').mockResolvedValue(new Map());

      const resultado = await statsService.obtenerEstadisticasTiempoResolucion();

      expect(resultado.totalOrdenesCerradas).toBe(1);
      expect(resultado.promedioHorasTotal).toBe(2.0);
      expect(resultado.desglosePorTecnico[0].nombre_tecnico).toBeNull();
      expect(resultado.desglosePorActivo[0].nombre_activo).toBeNull();
      expect(resultado.conteoPorPrioridad).toEqual({ critica: 1 });
    });
  });

  describe('Máquina de 8 estados, PBAC y matriz oficial TI-IV', () => {
    it('bloquea con 409 Conflict los estados 2 y 3 en PATCH /estado, saltos inválidos y mutaciones desde Cerrada (8)', async () => {
      await expect(
        service.actualizarEstado('incidencia-1', 2, 'supervisor-1', 'SUPERVISOR', undefined, undefined, undefined, ['incidencias:clasificar_prioridad']),
      ).rejects.toThrow('clasificacion');

      await expect(
        service.actualizarEstado('incidencia-1', 3, 'supervisor-1', 'SUPERVISOR', undefined, undefined, undefined, ['ordenes:asignar']),
      ).rejects.toThrow('ordenes-trabajo');

      // Bloquea salto directo 1 -> 6
      transaction.incidencias.findUnique.mockResolvedValue({
        ...incidenciaCreada,
        historial_estados: [{ estado: { id_estado: 1, nombre_estado: 'Pendiente de revisión' } }],
      });
      transaction.estadoIncidencia.findUnique.mockResolvedValue({
        id_estado: 6,
        nombre_estado: 'Resuelta',
      });
      await expect(
        service.actualizarEstado('incidencia-1', 6, 'tecnico-1', 'TECNICO', undefined, undefined, 'Resuelta', ['incidencias:resolver']),
      ).rejects.toThrow('Transición no válida');

      // Bloquea mutación desde estado terminal 8 (Cerrada)
      transaction.incidencias.findUnique.mockResolvedValue({
        ...incidenciaCreada,
        historial_estados: [{ estado: { id_estado: 8, nombre_estado: 'Cerrada' } }],
      });
      transaction.estadoIncidencia.findUnique.mockResolvedValue({
        id_estado: 5,
        nombre_estado: 'En reparación',
      });
      await expect(
        service.actualizarEstado('incidencia-1', 5, 'supervisor-1', 'SUPERVISOR', undefined, undefined, 'Reabrir', ['incidencias:verificar']),
      ).rejects.toThrow('estado final Cerrada');
    });

    it('exige PBAC estricto por transición (bloquea ADMINISTRADOR y REPORTANTE, exige comentario obligatorio en 1->8, 5->6 y 6->5)', async () => {
      // Bloquea REPORTANTE en 6 -> 7 (sin incidencias:verificar)
      transaction.incidencias.findUnique.mockResolvedValue({
        ...incidenciaCreada,
        historial_estados: [{ estado: { id_estado: 6, nombre_estado: 'Resuelta' } }],
      });
      transaction.estadoIncidencia.findUnique.mockResolvedValue({
        id_estado: 7,
        nombre_estado: 'Verificada',
      });
      await expect(
        service.actualizarEstado('incidencia-1', 7, 'reportante-1', 'REPORTANTE', undefined, undefined, undefined, ['incidencias:crear', 'incidencias:ver']),
      ).rejects.toThrow('incidencias:verificar');

      // Bloquea ADMINISTRADOR en 7 -> 8
      transaction.incidencias.findUnique.mockResolvedValue({
        ...incidenciaCreada,
        historial_estados: [{ estado: { id_estado: 7, nombre_estado: 'Verificada' } }],
      });
      transaction.estadoIncidencia.findUnique.mockResolvedValue({
        id_estado: 8,
        nombre_estado: 'Cerrada',
      });
      await expect(
        service.actualizarEstado('incidencia-1', 8, 'admin-1', 'ADMINISTRADOR', undefined, undefined, undefined, ['incidencias:ver']),
      ).rejects.toThrow('incidencias:cerrar');

      // Exige comentario obligatorio en 1 -> 8 (cierre temprano por Supervisor)
      transaction.incidencias.findUnique.mockResolvedValue({
        ...incidenciaCreada,
        historial_estados: [{ estado: { id_estado: 1, nombre_estado: 'Pendiente de revisión' } }],
      });
      transaction.estadoIncidencia.findUnique.mockResolvedValue({
        id_estado: 8,
        nombre_estado: 'Cerrada',
      });
      await expect(
        service.actualizarEstado('incidencia-1', 8, 'supervisor-1', 'SUPERVISOR', undefined, undefined, '', ['incidencias:cerrar']),
      ).rejects.toThrow('comentario obligatorio');

      // Exige comentario obligatorio en 6 -> 5 (devolución a reparación por Supervisor)
      transaction.incidencias.findUnique.mockResolvedValue({
        ...incidenciaCreada,
        historial_estados: [{ estado: { id_estado: 6, nombre_estado: 'Resuelta' } }],
      });
      transaction.estadoIncidencia.findUnique.mockResolvedValue({
        id_estado: 5,
        nombre_estado: 'En reparación',
      });
      await expect(
        service.actualizarEstado('incidencia-1', 5, 'supervisor-1', 'SUPERVISOR', undefined, undefined, undefined, ['incidencias:verificar']),
      ).rejects.toThrow('comentario obligatorio');
    });

    it('expone las 9 transiciones oficiales en listarTransicionesEstados() sin salto directo 1 -> 3', () => {
      const transiciones = service.listarTransicionesEstados();
      expect(transiciones).toHaveLength(9);
      expect(transiciones).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id_estado_origen: 1, id_estado_destino: 2, roles_permitidos: ['SUPERVISOR'], requiere_comentario: false }),
          expect.objectContaining({ id_estado_origen: 2, id_estado_destino: 3, roles_permitidos: ['SUPERVISOR'], requiere_comentario: false }),
          expect.objectContaining({ id_estado_origen: 1, id_estado_destino: 8, roles_permitidos: ['SUPERVISOR'], requiere_comentario: true }),
          expect.objectContaining({ id_estado_origen: 5, id_estado_destino: 6, roles_permitidos: ['TECNICO'], requiere_comentario: true }),
          expect.objectContaining({ id_estado_origen: 6, id_estado_destino: 5, roles_permitidos: ['SUPERVISOR'], requiere_comentario: true }),
          expect.objectContaining({ id_estado_origen: 7, id_estado_destino: 8, roles_permitidos: ['SUPERVISOR'], requiere_comentario: false }),
        ]),
      );
      expect(
        transiciones.some((t) => t.id_estado_origen === 1 && t.id_estado_destino === 3),
      ).toBe(false);
    });
  });

  describe('Restricción de evidencias para técnicos y eliminación de mock Cloudinary', () => {
    const prismaEvidencias = {
      incidencias: { findUnique: jest.fn() },
      ordenTrabajo: { findFirst: jest.fn() },
      evidencia: { count: jest.fn(), create: jest.fn() },
      tipoEvidencia: { findUnique: jest.fn() },
      historialEstados: { findFirst: jest.fn() },
    };
    const cloudinaryReal = new (require('./cloudinary.service').CloudinaryService)();
    const serviceEvidencias = new IncidenciasService(
      prismaEvidencias as unknown as PrismaService,
      httpService,
      undefined,
      undefined,
      undefined,
      undefined,
      cloudinaryReal,
    );

    beforeEach(() => {
      jest.clearAllMocks();
      prismaEvidencias.incidencias.findUnique.mockResolvedValue({
        id_incidencia: 'inc-1',
        id_reportante: 'rep-1',
      });
      prismaEvidencias.historialEstados.findFirst.mockResolvedValue({ id_estado: 1 });
      prismaEvidencias.evidencia.count.mockResolvedValue(0);
      prismaEvidencias.tipoEvidencia.findUnique.mockResolvedValue({
        id_tipo_evidencia: 1,
        nombre_tipo: 'Imagen',
      });
      prismaEvidencias.evidencia.create.mockResolvedValue({
        id_evidencia: 'ev-1',
        id_incidencia: 'inc-1',
        id_tipo_evidencia: 1,
        url_cloudinary: 'https://res.cloudinary.com/demo/image/upload/v1/foto.jpg',
        fecha_creacion: new Date(),
        tipo_evidencia: { id_tipo_evidencia: 1, nombre_tipo: 'Imagen' },
      });
    });

    it('rechaza con ForbiddenException si un TECNICO intenta subir evidencia a una incidencia asignada a otro técnico', async () => {
      prismaEvidencias.ordenTrabajo.findFirst.mockResolvedValue({
        id_orden: 'ord-otra',
        id_tecnico: 'tec-otro',
      });

      await expect(
        serviceEvidencias.crearEvidencia(
          'inc-1',
          {
            id_tipo_evidencia: 1,
            url_evidencia: 'https://res.cloudinary.com/demo/image/upload/v1/foto.jpg',
          },
          undefined,
          { sub: 'tec-1', rol: 'TECNICO' },
        ),
      ).rejects.toThrow('Solo el reportante que creó esta incidencia o el técnico asignado');
      expect(prismaEvidencias.evidencia.create).not.toHaveBeenCalled();
    });

    it('rechaza con ForbiddenException si un TECNICO intenta subir evidencia a una incidencia sin asignar', async () => {
      prismaEvidencias.ordenTrabajo.findFirst.mockResolvedValue(null);

      await expect(
        serviceEvidencias.crearEvidencia(
          'inc-1',
          {
            id_tipo_evidencia: 1,
            url_evidencia: 'https://res.cloudinary.com/demo/image/upload/v1/foto.jpg',
          },
          undefined,
          { sub: 'tec-1', rol: 'TECNICO' },
        ),
      ).rejects.toThrow('Solo el reportante que creó esta incidencia o el técnico asignado');
      expect(prismaEvidencias.evidencia.create).not.toHaveBeenCalled();
    });

    it('permite que el TECNICO asignado suba evidencia correctamente', async () => {
      prismaEvidencias.ordenTrabajo.findFirst.mockResolvedValue({
        id_orden: 'ord-1',
        id_tecnico: 'tec-1',
      });

      const res = await serviceEvidencias.crearEvidencia(
        'inc-1',
        {
          id_tipo_evidencia: 1,
          url_evidencia: 'https://res.cloudinary.com/demo/image/upload/v1/foto.jpg',
        },
        undefined,
        { sub: 'tec-1', rol: 'TECNICO' },
      );

      expect(res.id_evidencia).toBe('ev-1');
      expect(prismaEvidencias.evidencia.create).toHaveBeenCalledTimes(1);
    });

    it('rechaza con ForbiddenException si un SUPERVISOR intenta subir evidencia en una incidencia que no reportó', async () => {
      prismaEvidencias.ordenTrabajo.findFirst.mockResolvedValue(null);

      await expect(
        serviceEvidencias.crearEvidencia(
          'inc-1',
          {
            id_tipo_evidencia: 1,
            url_evidencia: 'https://res.cloudinary.com/demo/image/upload/v1/foto.jpg',
          },
          undefined,
          { sub: 'sup-1', rol: 'SUPERVISOR' },
        ),
      ).rejects.toThrow('Solo el reportante que creó esta incidencia o el técnico asignado');
      expect(prismaEvidencias.evidencia.create).not.toHaveBeenCalled();
    });

    it('permite que un SUPERVISOR suba evidencia a una incidencia que él mismo reportó', async () => {
      prismaEvidencias.incidencias.findUnique.mockResolvedValue({
        id_incidencia: 'inc-1',
        id_reportante: 'sup-1',
      });

      const res = await serviceEvidencias.crearEvidencia(
        'inc-1',
        {
          id_tipo_evidencia: 1,
          url_evidencia: 'https://res.cloudinary.com/demo/image/upload/v1/foto.jpg',
        },
        undefined,
        { sub: 'sup-1', rol: 'SUPERVISOR' },
      );

      expect(res.id_evidencia).toBe('ev-1');
    });

    it('rechaza con ForbiddenException si un REPORTANTE intenta subir evidencia a una incidencia ajena', async () => {
      prismaEvidencias.ordenTrabajo.findFirst.mockResolvedValue(null);

      await expect(
        serviceEvidencias.crearEvidencia(
          'inc-1',
          {
            id_tipo_evidencia: 1,
            url_evidencia: 'https://res.cloudinary.com/demo/image/upload/v1/foto.jpg',
          },
          undefined,
          { sub: 'rep-ajeno', rol: 'REPORTANTE' },
        ),
      ).rejects.toThrow('Solo el reportante que creó esta incidencia o el técnico asignado');
      expect(prismaEvidencias.evidencia.create).not.toHaveBeenCalled();
    });

    it('permite que un REPORTANTE suba evidencia a una incidencia que él mismo reportó', async () => {
      const res = await serviceEvidencias.crearEvidencia(
        'inc-1',
        {
          id_tipo_evidencia: 1,
          url_evidencia: 'https://res.cloudinary.com/demo/image/upload/v1/foto.jpg',
        },
        undefined,
        { sub: 'rep-1', rol: 'REPORTANTE' },
      );

      expect(res.id_evidencia).toBe('ev-1');
      expect(prismaEvidencias.evidencia.create).toHaveBeenCalledTimes(1);
    });

    it('rechaza con ConflictException subir evidencias cuando la incidencia está Cerrada (estado 8)', async () => {
      prismaEvidencias.historialEstados.findFirst.mockResolvedValue({ id_estado: 8 });

      await expect(
        serviceEvidencias.crearEvidencia(
          'inc-1',
          {
            id_tipo_evidencia: 1,
            url_evidencia: 'https://res.cloudinary.com/demo/image/upload/v1/foto.jpg',
          },
          undefined,
          { sub: 'sup-1', rol: 'SUPERVISOR' },
        ),
      ).rejects.toThrow('incidencia cerrada');
      expect(prismaEvidencias.evidencia.create).not.toHaveBeenCalled();
    });

    it('CloudinaryService lanza BadGatewayException sin generar URLs ficticias cuando faltan credenciales', async () => {
      const prevCloud = process.env.CLOUDINARY_CLOUD_NAME;
      const prevPreset = process.env.CLOUDINARY_UPLOAD_PRESET;
      process.env.CLOUDINARY_CLOUD_NAME = 'tu_cloud_name';
      process.env.CLOUDINARY_UPLOAD_PRESET = 'tu_preset';

      try {
        await expect(
          cloudinaryReal.subirImagen({
            buffer: Buffer.from([0xff, 0xd8, 0xff]),
            originalname: 'test.jpg',
            mimetype: 'image/jpeg',
          }),
        ).rejects.toThrow('Cloudinary) no configurado');
      } finally {
        if (prevCloud !== undefined) process.env.CLOUDINARY_CLOUD_NAME = prevCloud;
        else delete process.env.CLOUDINARY_CLOUD_NAME;
        if (prevPreset !== undefined) process.env.CLOUDINARY_UPLOAD_PRESET = prevPreset;
        else delete process.env.CLOUDINARY_UPLOAD_PRESET;
      }
    });
  });

  describe('Validación integral de notificaciones y eventos (incidencias, prioridades y resolución)', () => {
    it('normaliza MS_NOTIFICACIONES_URL base agregando /notificar al despachar correos HTTP', async () => {
      const prevUrl = process.env.MS_NOTIFICACIONES_URL;
      process.env.MS_NOTIFICACIONES_URL = 'http://127.0.0.1:3004/';

      try {
        const httpPost = jest.fn().mockReturnValue(of({ status: 200 }));
        const prismaLocal = {
          $transaction: jest.fn(async (cb: any) =>
            cb({
              estadoIncidencia: {
                findFirst: jest.fn().mockResolvedValue({ id_estado: 1, nombre_estado: 'Reportada' }),
              },
              incidencias: {
                create: jest.fn().mockResolvedValue({ id_incidencia: 'inc-notif-1' }),
                findUnique: jest.fn().mockResolvedValue({
                  id_incidencia: 'inc-notif-1',
                  id_activo: 'act-1',
                  id_reportante: 'rep-1',
                  titulo: 'Corte de luz en sala',
                  descripcion: 'Sin energía',
                  prioridad: 'alta',
                  fecha_creacion: new Date(),
                  historial_estados: [
                    {
                      id_historial: 'h-1',
                      id_estado: 1,
                      fecha_creacion: new Date(),
                      estado: { id_estado: 1, nombre_estado: 'Reportada' },
                    },
                  ],
                  evidencias: [],
                  ordenes_trabajo: [],
                }),
              },
              historialEstados: { create: jest.fn().mockResolvedValue({}) },
            }),
          ),
        } as any;

        const svc = new IncidenciasService(prismaLocal, { post: httpPost } as any);
        await svc.crear(
          {
            id_activo: 'act-1',
            titulo: 'Corte de luz en sala',
            descripcion: 'Sin energía',
            prioridad: 'alta',
          } as any,
          'rep-1',
          'reportante@uct.cl',
        );

        expect(httpPost).toHaveBeenCalledWith(
          'http://127.0.0.1:3004/notificar',
          expect.objectContaining({
            email: 'reportante@uct.cl',
          }),
        );
      } finally {
        if (prevUrl !== undefined) process.env.MS_NOTIFICACIONES_URL = prevUrl;
        else delete process.env.MS_NOTIFICACIONES_URL;
      }
    });

    it('clasificarPrioridad a crítica emite incidencia_actualizada (WS/RMQ) con id_reportante y prioridad_anterior + alerta crítica', async () => {
      const txLocal = {
        incidencias: {
          findUnique: jest
            .fn()
            .mockResolvedValueOnce({
              id_incidencia: 'inc-prio-1',
              id_activo: 'act-1',
              id_reportante: 'rep-99',
              titulo: 'Fuga de agua crítica',
              descripcion: 'Fuga en tablero',
              prioridad: 'media',
              historial_estados: [
                {
                  id_historial: 'h-1',
                  id_estado: 1,
                  fecha_creacion: new Date(),
                  estado: { id_estado: 1, nombre_estado: 'Pendiente de revisión' },
                },
              ],
            })
            .mockResolvedValueOnce({
              id_incidencia: 'inc-prio-1',
              id_activo: 'act-1',
              id_reportante: 'rep-99',
              titulo: 'Fuga de agua crítica',
              descripcion: 'Fuga en tablero',
              prioridad: 'critica',
              fecha_creacion: new Date(),
              historial_estados: [
                {
                  id_historial: 'h-2',
                  id_estado: 2,
                  fecha_creacion: new Date(),
                  estado: { id_estado: 2, nombre_estado: 'Clasificada' },
                },
              ],
              evidencias: [],
              ordenes_trabajo: [],
            }),
          update: jest.fn().mockResolvedValue({
            id_incidencia: 'inc-prio-1',
            id_activo: 'act-1',
            id_reportante: 'rep-99',
            titulo: 'Fuga de agua crítica',
            descripcion: 'Fuga en tablero',
            prioridad: 'critica',
            fecha_creacion: new Date(),
          }),
        },
        estadoIncidencia: {
          findUnique: jest.fn().mockResolvedValue({
            id_estado: 2,
            nombre_estado: 'Clasificada',
          }),
        },
        historialEstados: {
          create: jest.fn().mockResolvedValue({ id_historial: 'h-2' }),
        },
      };
      const prismaLocal = {
        $transaction: jest.fn(async (cb: any) => cb(txLocal)),
      } as any;

      const mockGateway = {
        emitirIncidenciaActualizada: jest.fn().mockReturnValue({ tiempoMs: 1 }),
      } as any;
      const mockRabbitmq = {
        emitirIncidenciaActualizada: jest.fn().mockResolvedValue(true),
        emitirIncidenciaCritica: jest.fn().mockResolvedValue(true),
      } as any;

      const svc = new IncidenciasService(
        prismaLocal,
        { post: jest.fn() } as any,
        mockRabbitmq,
        undefined,
        undefined,
        undefined,
        mockGateway,
      );

      await svc.clasificarPrioridad('inc-prio-1', 'Crítica', undefined, 'sup-1');

      expect(txLocal.historialEstados.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            id_incidencia: 'inc-prio-1',
            id_estado: 2,
            id_usuario_cambio: 'sup-1',
          }),
        }),
      );
      expect(mockGateway.emitirIncidenciaActualizada).toHaveBeenCalledWith(
        expect.objectContaining({
          id_incidencia: 'inc-prio-1',
          id_reportante: 'rep-99',
          nuevo_estado: 'Clasificada',
          prioridad: 'critica',
          prioridad_anterior: 'media',
          accion: 'CAMBIO_PRIORIDAD',
          cambio_prioridad: true,
        }),
        null,
      );
      expect(mockRabbitmq.emitirIncidenciaActualizada).toHaveBeenCalledWith(
        expect.objectContaining({
          id_incidencia: 'inc-prio-1',
          id_reportante: 'rep-99',
          nuevo_estado: 'Clasificada',
          prioridad: 'critica',
          prioridad_anterior: 'media',
          cambio_prioridad: true,
        }),
      );
      expect(mockRabbitmq.emitirIncidenciaCritica).toHaveBeenCalledWith(
        expect.objectContaining({
          evento: 'INCIDENCIA_CRITICA_REGISTRADA',
          id_incidencia: 'inc-prio-1',
          id_reportante: 'rep-99',
          prioridad: 'critica',
        }),
      );
    });

    it('rechaza crear incidencia con HTTP 404 cuando id_activo no existe en ms-activos sin abrir transacción', async () => {
      const txMock = jest.fn();
      const httpGet = jest.fn().mockReturnValue(
        throwError(() => ({
          response: { status: 404, data: { message: 'Activo no encontrado' } },
        })),
      );
      const svc = new IncidenciasService(
        { $transaction: txMock } as any,
        { get: httpGet, post: jest.fn() } as any,
      );

      await expect(
        svc.crear(
          {
            id_activo: '11111111-1111-4111-8111-111111111111',
            titulo: 'Falla en equipo inexistente',
            descripcion: 'No debe persistirse',
          } as any,
          'rep-1',
          'rep@uct.cl',
          'Bearer token-test',
        ),
      ).rejects.toThrow("El activo indicado en id_activo ('11111111-1111-4111-8111-111111111111') no existe.");

      expect(httpGet).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/activos/11111111-1111-4111-8111-111111111111'),
        expect.objectContaining({
          headers: { Authorization: 'Bearer token-test' },
        }),
      );
      expect(txMock).not.toHaveBeenCalled();
    });

    it('falla en modo seguro (503) cuando ms-activos no está disponible al validar id_activo', async () => {
      const txMock = jest.fn();
      const httpGet = jest.fn().mockReturnValue(
        throwError(() => new Error('connect ECONNREFUSED 127.0.0.1:3003')),
      );
      const svc = new IncidenciasService(
        { $transaction: txMock } as any,
        { get: httpGet, post: jest.fn() } as any,
      );

      await expect(
        svc.crear(
          {
            id_activo: '22222222-2222-4222-8222-222222222222',
            titulo: 'Falla sin inventario disponible',
            descripcion: 'Debe rechazarse fail-closed',
          } as any,
          'rep-1',
          'rep@uct.cl',
          'Bearer token-test',
        ),
      ).rejects.toThrow('No fue posible verificar la existencia del activo');

      expect(txMock).not.toHaveBeenCalled();
    });

    it('permite crear incidencia cuando ms-activos confirma que id_activo existe', async () => {
      const httpGet = jest.fn().mockReturnValue(
        of({
          status: 200,
          data: {
            id: '33333333-3333-4333-8333-333333333333',
            id_activo: '33333333-3333-4333-8333-333333333333',
            nombre: 'Proyector C101',
            ubicacion: 'Edificio C - Sala C101',
          },
        }),
      );
      const httpPost = jest.fn().mockReturnValue(of({ status: 200 }));
      const prismaLocal = {
        $transaction: jest.fn(async (cb: any) =>
          cb({
            estadoIncidencia: {
              findFirst: jest.fn().mockResolvedValue({ id_estado: 1, nombre_estado: 'Reportada' }),
            },
            incidencias: {
              create: jest.fn().mockResolvedValue({ id_incidencia: 'inc-ok-1' }),
              findUnique: jest.fn().mockResolvedValue({
                id_incidencia: 'inc-ok-1',
                id_activo: '33333333-3333-4333-8333-333333333333',
                id_reportante: 'rep-1',
                titulo: 'Lámpara quemada',
                descripcion: 'No proyecta imagen',
                prioridad: 'media',
                fecha_creacion: new Date(),
                historial_estados: [
                  {
                    id_historial: 'h-1',
                    id_estado: 1,
                    fecha_creacion: new Date(),
                    estado: { id_estado: 1, nombre_estado: 'Reportada' },
                  },
                ],
                evidencias: [],
                ordenes_trabajo: [],
              }),
            },
            historialEstados: { create: jest.fn().mockResolvedValue({}) },
          }),
        ),
      } as any;

      const svc = new IncidenciasService(prismaLocal, { get: httpGet, post: httpPost } as any);
      const creada = await svc.crear(
        {
          id_activo: '33333333-3333-4333-8333-333333333333',
          titulo: 'Lámpara quemada',
          descripcion: 'No proyecta imagen',
        } as any,
        'rep-1',
        'rep@uct.cl',
        'Bearer token-test',
      );

      expect(creada.id_incidencia).toBe('inc-ok-1');
      expect(httpGet).toHaveBeenCalledTimes(1);
    });

    it('rechaza crear incidencia con HTTP 400 si el activo esta DADO_DE_BAJA sin abrir transacción', async () => {
      const txMock = jest.fn();
      const httpGet = jest.fn().mockReturnValue(
        of({
          status: 200,
          data: {
            id: '44444444-4444-4444-8444-444444444444',
            nombre: 'Equipo dado de baja',
            estado: 'DADO_DE_BAJA',
          },
        }),
      );
      const svc = new IncidenciasService(
        { $transaction: txMock } as any,
        { get: httpGet, post: jest.fn() } as any,
      );

      await expect(
        svc.crear(
          {
            id_activo: '44444444-4444-4444-8444-444444444444',
            titulo: 'Intento sobre activo dado de baja',
            descripcion: 'No debe admitirse',
          } as any,
          'rep-1',
        ),
      ).rejects.toThrow(/DADO_DE_BAJA/);

      expect(txMock).not.toHaveBeenCalled();
    });

    it('persiste prioridades baja, alta y critica al crear incidencia en estado Pendiente de revisión', async () => {
      const httpGet = jest.fn().mockReturnValue(
        of({
          status: 200,
          data: {
            id: '55555555-5555-4555-8555-555555555555',
            nombre: 'Switch Core',
            estado: 'OPERATIVO',
          },
        }),
      );
      const httpPost = jest.fn().mockReturnValue(of({ status: 200 }));

      for (const prioridad of ['baja', 'alta', 'critica'] as const) {
        const createSpy = jest.fn().mockResolvedValue({ id_incidencia: `inc-${prioridad}` });
        const prismaLocal = {
          $transaction: jest.fn(async (cb: any) =>
            cb({
              estadoIncidencia: {
                findFirst: jest
                  .fn()
                  .mockResolvedValue({ id_estado: 1, nombre_estado: 'Pendiente de revisión' }),
              },
              incidencias: {
                create: createSpy,
                findUnique: jest.fn().mockResolvedValue({
                  id_incidencia: `inc-${prioridad}`,
                  id_activo: '55555555-5555-4555-8555-555555555555',
                  id_reportante: 'rep-1',
                  titulo: `Falla ${prioridad}`,
                  descripcion: 'Detalle de prioridad explicita',
                  prioridad,
                  fecha_creacion: new Date(),
                  historial_estados: [
                    {
                      id_historial: 'h-1',
                      id_estado: 1,
                      fecha_creacion: new Date(),
                      estado: { id_estado: 1, nombre_estado: 'Pendiente de revisión' },
                    },
                  ],
                  evidencias: [],
                  ordenes_trabajo: [],
                }),
              },
              historialEstados: { create: jest.fn().mockResolvedValue({}) },
            }),
          ),
        } as any;

        const svc = new IncidenciasService(prismaLocal, { get: httpGet, post: httpPost } as any);
        const creada = await svc.crear(
          {
            id_activo: '55555555-5555-4555-8555-555555555555',
            titulo: `Falla ${prioridad}`,
            descripcion: 'Detalle de prioridad explicita',
            prioridad: prioridad as any,
          } as any,
          'rep-1',
        );

        expect(createSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ prioridad }),
          }),
        );
        expect(creada.prioridad).toBe(prioridad);
      }
    });

    it('listarHistorial devuelve el campo comentario persistido (texto o null) en cada hito de HISTORIAL_ESTADOS', async () => {
      const fecha1 = new Date('2026-11-28T10:00:00.000Z');
      const fecha2 = new Date('2026-11-28T12:30:00.000Z');
      const prismaLocal = {
        incidencias: {
          findUnique: jest.fn().mockResolvedValue({ id_incidencia: 'inc-hist-1' }),
        },
        historialEstados: {
          findMany: jest.fn().mockResolvedValue([
            {
              id_historial: 'h-1',
              id_incidencia: 'inc-hist-1',
              id_estado: 1,
              id_usuario_cambio: 'usr-1',
              comentario: null,
              fecha_creacion: fecha1,
              estado: { id_estado: 1, nombre_estado: 'Pendiente de revisión' },
            },
            {
              id_historial: 'h-2',
              id_incidencia: 'inc-hist-1',
              id_estado: 6,
              id_usuario_cambio: 'tec-1',
              comentario: 'Se reemplazó fusible y se verificó encendido.',
              fecha_creacion: fecha2,
              estado: { id_estado: 6, nombre_estado: 'Resuelta' },
            },
          ]),
        },
      } as any;

      const svc = new IncidenciasService(prismaLocal, { get: jest.fn(), post: jest.fn() } as any);
      const historial = await svc.listarHistorial('inc-hist-1');

      expect(historial).toHaveLength(2);
      expect(historial[0].comentario).toBeNull();
      expect(historial[1].comentario).toBe('Se reemplazó fusible y se verificó encendido.');
      expect(historial[1].estado?.id_estado).toBe(6);
    });

    it('actualizarEstado rechaza comentario >500 caracteres a nivel de servicio', async () => {
      const prismaLocal = { $transaction: jest.fn() } as any;
      const svc = new IncidenciasService(prismaLocal, { get: jest.fn(), post: jest.fn() } as any);

      await expect(
        svc.actualizarEstado(
          'inc-1',
          6,
          'tec-1',
          'TECNICO',
          'tec@uct.cl',
          undefined,
          'a'.repeat(501),
          ['incidencias:resolver'],
        ),
      ).rejects.toThrow('500 caracteres');
      expect(prismaLocal.$transaction).not.toHaveBeenCalled();
    });

    it('permite a un TECNICO subir evidencia en una incidencia que el mismo reporto (Casos de Uso + PBAC)', async () => {
      const evidenciaCreateSpy = jest.fn().mockResolvedValue({
        id_evidencia: 'ev-propia-1',
        id_incidencia: 'inc-propia-1',
        url_cloudinary: 'https://res.cloudinary.com/uct/image/upload/v1/foto.jpg',
        fecha_creacion: new Date(),
        tipo_evidencia: { id_tipo_evidencia: 1, nombre_tipo: 'Imagen' },
      });
      const prismaLocal = {
        incidencias: {
          findUnique: jest.fn().mockResolvedValue({
            id_incidencia: 'inc-propia-1',
            id_reportante: 'tec-reportante-1',
          }),
        },
        ordenTrabajo: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
        evidencia: {
          count: jest.fn().mockResolvedValue(0),
          create: evidenciaCreateSpy,
        },
        tipoEvidencia: {
          findUnique: jest.fn().mockResolvedValue({ id_tipo_evidencia: 1, nombre_tipo: 'Imagen' }),
        },
      } as any;

      const svc = new IncidenciasService(prismaLocal, { get: jest.fn(), post: jest.fn() } as any);
      const res = await svc.crearEvidencia(
        'inc-propia-1',
        {
          id_tipo_evidencia: 1,
          url_evidencia: 'https://res.cloudinary.com/uct/image/upload/v1/foto.jpg',
        },
        undefined,
        { sub: 'tec-reportante-1', rol: 'TECNICO' },
      );

      expect(evidenciaCreateSpy).toHaveBeenCalledTimes(1);
      expect(res.id_evidencia).toBe('ev-propia-1');
    });

    it('crea incidencia con prioridad null (Sin clasificar) cuando el usuario no tiene permiso incidencias:clasificar_prioridad', async () => {
      const httpGet = jest.fn().mockReturnValue(
        of({
          status: 200,
          data: {
            id: '55555555-5555-4555-8555-555555555555',
            nombre: 'Switch Core',
            estado: 'OPERATIVO',
          },
        }),
      );
      const httpPost = jest.fn().mockReturnValue(of({ status: 200 }));
      const createSpy = jest.fn().mockResolvedValue({ id_incidencia: 'inc-sin-prio' });
      const prismaLocal = {
        $transaction: jest.fn(async (cb: any) =>
          cb({
            estadoIncidencia: {
              findFirst: jest
                .fn()
                .mockResolvedValue({ id_estado: 1, nombre_estado: 'Pendiente de revisión' }),
            },
            incidencias: {
              create: createSpy,
              findUnique: jest.fn().mockResolvedValue({
                id_incidencia: 'inc-sin-prio',
                id_activo: '55555555-5555-4555-8555-555555555555',
                id_reportante: 'rep-1',
                titulo: 'Falla sin clasificar',
                descripcion: 'Reportada por usuario sin permiso de clasificacion',
                prioridad: null,
                fecha_creacion: new Date(),
                historial_estados: [
                  {
                    id_historial: 'h-1',
                    id_estado: 1,
                    fecha_creacion: new Date(),
                    estado: { id_estado: 1, nombre_estado: 'Pendiente de revisión' },
                  },
                ],
                evidencias: [],
                ordenes_trabajo: [],
              }),
            },
            historialEstados: { create: jest.fn().mockResolvedValue({}) },
          }),
        ),
      } as any;

      const svc = new IncidenciasService(prismaLocal, { get: httpGet, post: httpPost } as any);
      const creada = await svc.crear(
        {
          id_activo: '55555555-5555-4555-8555-555555555555',
          titulo: 'Falla sin clasificar',
          descripcion: 'Reportada por usuario sin permiso de clasificacion',
          prioridad: 'media' as any,
        },
        'rep-1',
        'rep@uct.cl',
        undefined,
        ['incidencias:crear', 'incidencias:ver', 'evidencias:subir'],
      );

      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ prioridad: null }),
        }),
      );
      expect(creada.prioridad).toBeNull();
    });

    it('TAL-128: excluye del cálculo MTTR incidencias resueltas anteriormente pero devueltas a En reparación', async () => {
      const prismaLocal = {
        incidencias: {
          findMany: jest.fn().mockResolvedValue([
            {
              id_incidencia: 'inc-devuelta-1',
              id_activo: 'act-1',
              prioridad: 'alta',
              historial_estados: [
                {
                  id_historial: 'h-3',
                  fecha_creacion: new Date('2026-11-26T15:00:00Z'),
                  estado: { id_estado: 5, nombre_estado: 'En reparación' },
                },
                {
                  id_historial: 'h-2',
                  fecha_creacion: new Date('2026-11-26T12:00:00Z'),
                  estado: { id_estado: 6, nombre_estado: 'Resuelta' },
                },
              ],
              ordenes_trabajo: [
                {
                  id_orden: 'ot-1',
                  id_tecnico: 'tec-1',
                  fecha_creacion: new Date('2026-11-26T10:00:00Z'),
                },
              ],
            },
            {
              id_incidencia: 'inc-verificada-2',
              id_activo: 'act-2',
              prioridad: 'media',
              historial_estados: [
                {
                  id_historial: 'h-5',
                  fecha_creacion: new Date('2026-11-26T16:00:00Z'),
                  estado: { id_estado: 7, nombre_estado: 'Verificada' },
                },
                {
                  id_historial: 'h-4',
                  fecha_creacion: new Date('2026-11-26T14:00:00Z'),
                  estado: { id_estado: 6, nombre_estado: 'Resuelta' },
                },
              ],
              ordenes_trabajo: [
                {
                  id_orden: 'ot-2',
                  id_tecnico: 'tec-2',
                  fecha_creacion: new Date('2026-11-26T10:00:00Z'),
                },
              ],
            },
          ]),
        },
      } as any;

      const svc = new IncidenciasService(prismaLocal, { get: jest.fn(), post: jest.fn() } as any);
      const stats = await svc.obtenerEstadisticasTiempoResolucion();

      expect(stats.totalOrdenesCerradas).toBe(1);
      expect(stats.promedioHorasTotal).toBe(4);
      expect(stats.desglosePorTecnico).toHaveLength(1);
      expect(stats.desglosePorTecnico[0].id_tecnico).toBe('tec-2');
    });

    it('resuelve el UUID del CronJob preventivo (00000000-...) como Sistema (Mantenimiento Preventivo) en incidencias e historial', async () => {
      const cronUuid = '00000000-0000-4000-8000-000000000001';
      const prismaLocal = {
        incidencias: {
          findUnique: jest.fn().mockResolvedValue({
            id_incidencia: 'inc-cron-1',
            id_activo: 'act-1',
            id_reportante: cronUuid,
            titulo: 'Mantenimiento Preventivo Programado',
            descripcion: 'Generado automáticamente por el CronJob preventivo',
            prioridad: 'alta',
            fecha_creacion: new Date('2026-11-30T00:00:00Z'),
            historial_estados: [
              {
                id_historial: 'h-cron-1',
                id_estado: 1,
                id_usuario_cambio: cronUuid,
                comentario: null,
                fecha_creacion: new Date('2026-11-30T00:00:00Z'),
                estado: { id_estado: 1, nombre_estado: 'Pendiente de revisión' },
              },
            ],
            evidencias: [],
            ordenes_trabajo: [],
          }),
        },
        historialEstados: {
          findMany: jest.fn().mockResolvedValue([
            {
              id_historial: 'h-cron-1',
              id_incidencia: 'inc-cron-1',
              id_usuario_cambio: cronUuid,
              comentario: null,
              fecha_creacion: new Date('2026-11-30T00:00:00Z'),
              estado: { id_estado: 1, nombre_estado: 'Pendiente de revisión' },
            },
          ]),
        },
      } as any;

      const svc = new IncidenciasService(prismaLocal, {
        get: jest.fn(),
        post: jest.fn(),
      } as any);

      const detalle = await svc.obtener('inc-cron-1');
      expect(detalle.nombre_reportante).toBe('Sistema (Mantenimiento Preventivo)');
      expect(detalle.nombre_usuario_ultimo_cambio).toBe(
        'Sistema (Mantenimiento Preventivo)',
      );

      const historial = await svc.listarHistorial('inc-cron-1');
      expect(historial[0].nombre_usuario).toBe('Sistema (Mantenimiento Preventivo)');
      expect(historial[0].usuario_cambio).toEqual({
        nombre: 'Sistema',
        apellido: '(Mantenimiento Preventivo)',
      });
    });
  });
});