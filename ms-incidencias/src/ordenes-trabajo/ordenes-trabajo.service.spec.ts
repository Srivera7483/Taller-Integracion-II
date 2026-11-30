import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { OrdenesTrabajoService } from './ordenes-trabajo.service';
import type { PrismaService } from '../prisma/prisma.service';

describe('OrdenesTrabajoService', () => {
  const findUniqueIncidencia = jest.fn();
  const createOrden = jest.fn();
  const findUniqueOrden = jest.fn();
  const findManyOrdenes = jest.fn();
  const countOrdenes = jest.fn();
  const updateOrden = jest.fn();
  const findManyEstadoIncidencia = jest.fn().mockResolvedValue([
    { id_estado: 2, nombre_estado: 'Asignada' }
  ]);
  const createHistorial = jest.fn();

  const transaction = jest.fn((callback) =>
    callback({
      incidencias: { findUnique: findUniqueIncidencia },
      ordenTrabajo: { create: createOrden },
      estadoIncidencia: { findMany: findManyEstadoIncidencia },
      historialEstados: { create: createHistorial },
    }),
  );

  const prisma = {
    $transaction: transaction,
    incidencias: { findUnique: findUniqueIncidencia },
    ordenTrabajo: {
      create: createOrden,
      findUnique: findUniqueOrden,
      findMany: findManyOrdenes,
      count: countOrdenes,
      update: updateOrden,
    },
    estadoIncidencia: { findMany: findManyEstadoIncidencia },
    historialEstados: { create: createHistorial },
  } as never;

  const service = new OrdenesTrabajoService(prisma);

  beforeEach(() => {
    jest.clearAllMocks();

    // Mock global de fetch para que la validación de técnicos con ms-auth no falle en los tests
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        datos: [
          {
            id_usuario: 'tecnico-1',
            activo: true,
            rol: { nombre_rol: 'TECNICO' },
          },
        ],
      }),
    } as Response);
  });

describe('listarPorTecnico', () => {
    it('retorna la lista paginada de ordenes filtradas por tecnico con sus incidencias y evidencias', async () => {
      const mockOrdenes = [
        {
          id_orden: 'orden-1',
          id_incidencia: 'inc-1',
          id_tecnico: 'tecnico-uuid-1',
          diagnostico_tecnico: 'Falla en cable HDMI',
          fecha_creacion: new Date('2026-09-26T10:00:00Z'),
          incidencia: {
            id_incidencia: 'inc-1',
            titulo: 'Proyector no enciende',
            descripcion: 'El equipo en sala 402 no da video',
            evidencias: [
              { id_evidencia: 'evi-1', url_cloudinary: 'https://res.cloudinary.com/demo.jpg' },
            ],
          },
        },
      ];

      findManyOrdenes.mockResolvedValue(mockOrdenes);

      const resultado = await service.listarPorTecnico('tecnico-uuid-1', {
        page: 1,
        limit: 10,
        orden: 'desc',
      });

      expect(findManyOrdenes).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id_tecnico: 'tecnico-uuid-1' }),
        }),
      );

      expect(resultado).toEqual(
        expect.objectContaining({
          data: mockOrdenes,
        }),
      );
    });

    it('aplica filtros por rango de fechas cuando se proporcionan', async () => {
      findManyOrdenes.mockResolvedValue([]);

      await service.listarPorTecnico('tecnico-uuid-1', {
        fechaDesde: '2026-09-01',
        fechaHasta: '2026-09-30',
      });

      expect(findManyOrdenes).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id_tecnico: 'tecnico-uuid-1',
            fecha_creacion: expect.any(Object),
          }),
        }),
      );
    });

    it('rechaza la consulta si el id_tecnico es vacio', async () => {
      await expect(service.listarPorTecnico('')).rejects.toThrow(BadRequestException);
    });
  });

  describe('asignarOrden', () => {
    it('crea una orden de trabajo dentro de una transaccion cuando la incidencia esta Clasificada (estado 2)', async () => {
      findUniqueIncidencia.mockResolvedValue({
        id_incidencia: 'inc-1',
        historial_estados: [
          { estado: { id_estado: 2, nombre_estado: 'Clasificada' } },
        ],
      });
      createOrden.mockResolvedValue({
        id_orden: 'orden-1',
        id_incidencia: 'inc-1',
        id_tecnico: 'tecnico-1',
      });

      const resultado = await service.asignarOrden(
        { id_incidencia: 'inc-1', id_tecnico: 'tecnico-1' },
        'usuario-admin',
      );

      expect(resultado).toEqual(
        expect.objectContaining({
          id_orden: 'orden-1',
          id_incidencia: 'inc-1',
          id_tecnico: 'tecnico-1',
        }),
      );
    });

    it.each([
      [1, 'Pendiente de revisión'],
      [3, 'Asignada'],
      [4, 'En diagnóstico'],
      [5, 'En reparación'],
      [6, 'Resuelta'],
      [7, 'Verificada'],
      [8, 'Cerrada'],
    ])(
      'responde 409 Conflict si la incidencia esta en estado %i (%s) y no en Clasificada',
      async (idEstado, nombreEstado) => {
        findUniqueIncidencia.mockResolvedValue({
          id_incidencia: 'inc-estado-invalido',
          historial_estados: [
            { estado: { id_estado: idEstado, nombre_estado: nombreEstado } },
          ],
        });

        await expect(
          service.asignarOrden(
            { id_incidencia: 'inc-estado-invalido', id_tecnico: 'tecnico-1' },
            'supervisor-1',
          ),
        ).rejects.toThrow(ConflictException);
        expect(createOrden).not.toHaveBeenCalled();
      },
    );

    it('rechaza asignacion si la incidencia no existe', async () => {
      findUniqueIncidencia.mockResolvedValue(null);

      await expect(
        service.asignarOrden(
          { id_incidencia: 'inc-no-existe', id_tecnico: 'tecnico-1' },
          'usuario-admin',
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('TAL-185: emite evento de incidencia_actualizada por WebSocket y RabbitMQ al asignar orden', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          datos: [
            {
              id_usuario: 'tecnico-1',
              nombre: 'Carlos',
              apellido: 'Ruiz',
              email: 'carlos.ruiz@uct.cl',
              activo: true,
              rol: { nombre_rol: 'TECNICO' },
            },
          ],
        }),
      } as Response);

      findUniqueIncidencia.mockResolvedValue({
        id_incidencia: 'inc-1',
        titulo: 'Falla en tablero eléctrico',
        id_activo: 'activo-edificio-1',
        historial_estados: [
          { estado: { id_estado: 2, nombre_estado: 'Clasificada' } },
        ],
      });
      createOrden.mockResolvedValue({
        id_orden: 'orden-1',
        id_incidencia: 'inc-1',
        id_tecnico: 'tecnico-1',
        diagnostico_tecnico: null,
      });

      const mockGateway = {
        emitirIncidenciaActualizada: jest.fn().mockReturnValue({ tiempoMs: 2 }),
      } as any;
      const mockRabbitmq = {
        emitirIncidenciaActualizada: jest.fn().mockResolvedValue(true),
      } as any;

      const serviceConWs = new OrdenesTrabajoService(
        prisma,
        mockGateway,
        mockRabbitmq,
      );

      const resultado = await serviceConWs.asignarOrden(
        { id_incidencia: 'inc-1', id_tecnico: 'tecnico-1' },
        'admin-1',
      );

      expect(resultado).toBeDefined();
      expect(mockGateway.emitirIncidenciaActualizada).toHaveBeenCalledWith(
        expect.objectContaining({
          id_incidencia: 'inc-1',
          nuevo_estado: 'ASIGNADA',
          usuario_responsable: 'tecnico-1',
          tipo_evento: 'ASIGNACION_ORDEN',
        }),
        null,
      );
      expect(mockRabbitmq.emitirIncidenciaActualizada).toHaveBeenCalledWith(
        expect.objectContaining({
          evento: 'ORDEN_TRABAJO_ASIGNADA',
          id_incidencia: 'inc-1',
          id_orden: 'orden-1',
          id_tecnico: 'tecnico-1',
          titulo: 'Falla en tablero eléctrico',
          emailTecnico: 'carlos.ruiz@uct.cl',
          tecnico: 'Carlos Ruiz',
          nuevo_estado: 'ASIGNADA',
          usuario_responsable: 'tecnico-1',
          tipo_evento: 'ASIGNACION_ORDEN',
        }),
      );
    });
  });

  describe('actualizarDiagnostico', () => {
    it('solo permite diagnostico al tecnico asignado', async () => {
      findUniqueOrden.mockResolvedValue({
        id_orden: 'orden-1',
        id_tecnico: 'tecnico-asignado',
      });

      await expect(
        service.actualizarDiagnostico(
          'orden-1',
          'Revision completada',
          'otro-tecnico',
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(updateOrden).not.toHaveBeenCalled();

      // PBAC + Casos de Uso: ni SUPERVISOR ni ADMINISTRADOR pueden omitir ownership tecnico
      await expect(
        service.actualizarDiagnostico(
          'orden-1',
          'Diagnostico desde supervisor',
          'sup-1',
          'SUPERVISOR',
        ),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.actualizarDiagnostico(
          'orden-1',
          'Diagnostico desde admin',
          'admin-1',
          'ADMINISTRADOR',
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(updateOrden).not.toHaveBeenCalled();
    });

    it('actualiza el diagnóstico del técnico asignado en estado En diagnóstico', async () => {
      findUniqueOrden.mockResolvedValue({
        id_orden: 'orden-1',
        id_incidencia: 'inc-1',
        id_tecnico: 'tecnico-1',
        diagnostico_tecnico: null,
        fecha_cierre: null,
        incidencia: {
          historial_estados: [
            {
              estado: {
                id_estado: 4,
                nombre_estado: 'En diagnóstico',
              },
            },
          ],
          ordenes_trabajo: [
            { id_orden: 'orden-1', id_tecnico: 'tecnico-1' },
          ],
        },
      });

      updateOrden.mockResolvedValue({
        id_orden: 'orden-1',
        diagnostico_tecnico: 'Revision completada',
      });

      const res = await service.actualizarDiagnostico(
        'orden-1',
        'Revision completada',
        'tecnico-1',
      );

      expect(updateOrden).toHaveBeenCalledWith({
        where: { id_orden: 'orden-1' },
        data: { diagnostico_tecnico: 'Revision completada' },
      });

      expect(createHistorial).toHaveBeenCalledWith({
        data: {
          id_incidencia: 'inc-1',
          id_estado: 4,
          id_usuario_cambio: 'tecnico-1',
          comentario: 'Revision completada',
        },
      });

      expect(res).toBeDefined();
    });


    it.each([3, 5, 6, 7, 8])(
      'impide modificar el diagnóstico técnico desde el estado %i',
      async (idEstado) => {
        findUniqueOrden.mockResolvedValue({
          id_orden: 'orden-1',
          id_incidencia: 'inc-1',
          id_tecnico: 'tecnico-1',
          diagnostico_tecnico: 'Diagnóstico original',
          fecha_cierre: null,
          incidencia: {
            historial_estados: [
              {
                estado: {
                  id_estado: idEstado,
                },
              },
            ],
            ordenes_trabajo: [
              { id_orden: 'orden-1' },
            ],
          },
        });

        await expect(
          service.actualizarDiagnostico(
            'orden-1',
            'Nuevo diagnóstico',
            'tecnico-1',
            'TECNICO',
          ),
        ).rejects.toBeInstanceOf(ConflictException);

        expect(updateOrden).not.toHaveBeenCalled();
        expect(createHistorial).not.toHaveBeenCalled();
      },
    );

    it('TAL-193: lanza 409 Conflict con estado_servidor si la orden ya fue cerrada', async () => {
      findUniqueOrden.mockResolvedValue({
        id_orden: 'orden-1',
        id_incidencia: 'inc-1',
        id_tecnico: 'tecnico-1',
        diagnostico_tecnico: 'Cierre previo en linea',
        fecha_cierre: new Date('2026-11-25T12:00:00Z'),
      });

      await expect(
        service.actualizarDiagnostico(
          'orden-1',
          'Diagnostico offline tardio',
          'tecnico-1',
          'TECNICO',
        ),
      ).rejects.toThrow(ConflictException);
      expect(updateOrden).not.toHaveBeenCalled();
    });

    it('TAL-193: lanza 409 Conflict si fecha_referencia del cliente es anterior al ultimo historial en servidor', async () => {
      findUniqueOrden.mockResolvedValue({
        id_orden: 'orden-1',
        id_incidencia: 'inc-1',
        id_tecnico: 'tecnico-1',
        diagnostico_tecnico: 'Avance online',
        fecha_cierre: null,
        incidencia: {
          historial_estados: [
            {
              fecha_creacion: new Date('2026-11-25T15:00:00Z'),
              estado: { id_estado: 2, nombre_estado: 'Asignada' },
            },
          ],
          ordenes_trabajo: [{ id_orden: 'orden-1', id_tecnico: 'tecnico-1' }],
        },
      });

      try {
        await service.actualizarDiagnostico(
          'orden-1',
          'Edicion offline obsoleta',
          'tecnico-1',
          'TECNICO',
          '2026-11-25T14:00:00Z',
        );
        fail('Debio lanzar ConflictException');
      } catch (err: any) {
        expect(err).toBeInstanceOf(ConflictException);
        expect(err.getResponse()).toEqual(
          expect.objectContaining({
            codigo: 'CONFLICTO_CONCURRENCIA',
            estado_servidor: expect.objectContaining({
              id_orden: 'orden-1',
              estado_actual: 'Asignada',
            }),
          }),
        );
      }
      expect(updateOrden).not.toHaveBeenCalled();
    });

    it('TAL-193: rechaza con 409 cuando diagnostico_esperado difiere del diagnóstico ya guardado por otro usuario', async () => {
      const updateOrden = jest.fn();
      const prismaMock = {
        ordenTrabajo: {
          findUnique: jest.fn().mockResolvedValue({
            id_orden: 'orden-1',
            id_incidencia: 'inc-1',
            id_tecnico: 'tecnico-1',
            diagnostico_tecnico: 'Diagnóstico actualizado por sesión B',
            fecha_creacion: new Date('2026-11-25T10:00:00Z'),
            fecha_cierre: null,
            incidencia: {
              historial_estados: [
                {
                  fecha_creacion: new Date('2026-11-25T15:00:00Z'),
                  estado: { id_estado: 4, nombre_estado: 'En diagnóstico' },
                },
              ],
              ordenes_trabajo: [{ id_orden: 'orden-1', id_tecnico: 'tecnico-1' }],
            },
          }),
          update: updateOrden,
        },
      } as unknown as PrismaService;

      const service = new OrdenesTrabajoService(prismaMock);
      await expect(
        service.actualizarDiagnostico(
          'orden-1',
          'Mi nuevo diagnóstico',
          'tecnico-1',
          'TECNICO',
          undefined,
          'Diagnóstico antiguo en mi pantalla',
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(updateOrden).not.toHaveBeenCalled();
    });

    it('TAL-193: registrarDiagnostico rechaza con 409 si la orden ya está cerrada', async () => {
      const updateOrden = jest.fn();
      const txMock = {
        incidencias: {
          findUnique: jest.fn().mockResolvedValue({
            id_incidencia: 'inc-1',
            historial_estados: [
              {
                fecha_creacion: new Date('2026-11-25T16:00:00Z'),
                estado: { id_estado: 6, nombre_estado: 'Resuelta' },
              },
            ],
          }),
        },
        ordenTrabajo: {
          findFirst: jest.fn().mockResolvedValue({
            id_orden: 'orden-1',
            id_incidencia: 'inc-1',
            id_tecnico: 'tecnico-1',
            fecha_creacion: new Date('2026-11-25T10:00:00Z'),
            fecha_cierre: new Date('2026-11-25T16:00:00Z'),
          }),
          update: updateOrden,
        },
      };
      const prismaMock = {
        incidencias: txMock.incidencias,
        ordenTrabajo: {
          ...txMock.ordenTrabajo,
          findUnique: jest.fn().mockResolvedValue({
            id_orden: 'orden-1',
            id_incidencia: 'inc-1',
            id_tecnico: 'tecnico-1',
            fecha_creacion: new Date('2026-11-25T10:00:00Z'),
            fecha_cierre: new Date('2026-11-25T16:00:00Z'),
          }),
        },
      } as unknown as PrismaService;

      const service = new OrdenesTrabajoService(prismaMock);
      await expect(
        service.registrarDiagnostico(
          {
            id_incidencia: 'inc-1',
            id_tecnico: 'tecnico-1',
            diagnostico_tecnico: 'Intento tras cierre',
          },
          'tecnico-1',
          'TECNICO',
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(updateOrden).not.toHaveBeenCalled();
    });

    it('TAL-193 (CA2/CA3): impide carrera TOCTOU (D2 sobre D1) mediante updateMany Compare-And-Swap atómico', async () => {
      const findUniqueMock = jest
        .fn()
        // 1ra lectura dentro de transacción: Cliente B observa D0
        .mockResolvedValueOnce({
          id_orden: 'orden-cas-1',
          id_incidencia: 'inc-cas-1',
          id_tecnico: 'tecnico-1',
          diagnostico_tecnico: 'D0',
          fecha_creacion: new Date('2026-11-25T10:00:00Z'),
          fecha_cierre: null,
          incidencia: {
            historial_estados: [
              {
                fecha_creacion: new Date('2026-11-25T15:00:00Z'),
                estado: { id_estado: 4, nombre_estado: 'En diagnóstico' },
              },
            ],
            ordenes_trabajo: [{ id_orden: 'orden-cas-1', id_tecnico: 'tecnico-1' }],
          },
        })
        // 2da lectura tras count=0: el servidor ya tiene D1 guardado por Cliente A
        .mockResolvedValueOnce({
          id_orden: 'orden-cas-1',
          diagnostico_tecnico: 'D1',
          fecha_cierre: null,
        });

      const updateManyMock = jest.fn().mockResolvedValue({ count: 0 });
      const historialCreateMock = jest.fn();
      const txMock = {
        ordenTrabajo: {
          findUnique: findUniqueMock,
          updateMany: updateManyMock,
        },
        historialEstados: { create: historialCreateMock },
      };
      const prismaMock = {
        $transaction: jest.fn((cb: any) => cb(txMock)),
      } as unknown as PrismaService;

      const service = new OrdenesTrabajoService(prismaMock);
      try {
        await service.actualizarDiagnostico(
          'orden-cas-1',
          'D2',
          'tecnico-1',
          'TECNICO',
        );
        fail('Debió lanzar ConflictException (409) al fallar el CAS atómico');
      } catch (err: any) {
        expect(err).toBeInstanceOf(ConflictException);
        expect(err.getResponse()).toEqual(
          expect.objectContaining({
            codigo: 'CONFLICTO_CONCURRENCIA',
            estado_servidor: expect.objectContaining({
              id_orden: 'orden-cas-1',
              diagnostico_tecnico: 'D1',
            }),
          }),
        );
      }

      expect(updateManyMock).toHaveBeenCalledWith({
        where: {
          id_orden: 'orden-cas-1',
          id_tecnico: 'tecnico-1',
          fecha_cierre: null,
          diagnostico_tecnico: 'D0',
        },
        data: { diagnostico_tecnico: 'D2' },
      });
      expect(historialCreateMock).not.toHaveBeenCalled();
    });
  });
});