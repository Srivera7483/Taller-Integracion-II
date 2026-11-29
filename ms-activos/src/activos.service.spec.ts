import 'reflect-metadata';
import { ActivosService } from './activos.service';
import { PrismaService } from './prisma.service';
import { CategoriaActivo, EstadoActivo } from './interfaces/activo.interface';
import {
  NotFoundException,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';

const crearActivosFixture = () => [
  {
    id: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
    codigoQr: 'ACT-2026-0001',
    nombre: 'Proyector Láser Epson PowerLite',
    categoria: CategoriaActivo.AUDIOVISUAL,
    modelo: 'PowerLite L520U',
    numeroSerie: 'SN-EPS-9921',
    ubicacion: 'Edificio A - Auditorio Principal',
    estado: EstadoActivo.OPERATIVO,
    fechaRegistro: new Date('2024-03-15T09:00:00.000Z'),
  },
  {
    id: '550e8400-e29b-41d4-a716-446655440000',
    codigoQr: 'ACT-2026-0002',
    nombre: 'Computador Docente All-in-One Dell',
    categoria: CategoriaActivo.COMPUTO,
    modelo: 'OptiPlex 7490',
    numeroSerie: 'SN-DELL-4412',
    ubicacion: 'Edificio B - Laboratorio 302',
    estado: EstadoActivo.EN_MANTENIMIENTO,
    fechaRegistro: new Date('2026-03-10T10:00:00.000Z'),
  },
  {
    id: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
    codigoQr: 'ACT-2026-0003',
    nombre: 'Estación de Trabajo Desincorporada',
    categoria: CategoriaActivo.COMPUTO,
    modelo: 'Precision 3640',
    numeroSerie: 'SN-DELL-OLD-01',
    ubicacion: 'Edificio B - Rack Principal Piso 2',
    estado: EstadoActivo.DADO_DE_BAJA,
    fechaRegistro: new Date('2023-01-10T08:00:00.000Z'),
  },
  {
    id: 'SW-CORE-01',
    codigoQr: 'SW-CORE-01',
    nombre: 'Switch de Distribución Cisco Catalyst 9300',
    categoria: CategoriaActivo.REDES,
    modelo: 'Catalyst 9300 48P PoE+',
    numeroSerie: 'SN-CSCO-9300-998',
    ubicacion: 'Edificio A - Data Center',
    estado: EstadoActivo.EN_REVISION,
    fechaRegistro: new Date('2024-08-10T12:00:00.000Z'),
  },
  {
    id: 'UPS-APC-01',
    codigoQr: 'UPS-APC-01',
    nombre: 'UPS APC Smart-UPS RT 5000VA',
    categoria: CategoriaActivo.ELECTRICO,
    modelo: 'SURTD5000XLI',
    numeroSerie: 'SN-APC-5000-88',
    ubicacion: 'Edificio Central - Sala de Profesores',
    estado: EstadoActivo.OPERATIVO,
    fechaRegistro: new Date('2025-05-18T10:30:00.000Z'),
  },
  {
    id: 'PANT-TOUCH-01',
    codigoQr: 'PANT-TOUCH-01',
    nombre: 'Pantalla Interactiva Touch Samsung Flip 2',
    categoria: CategoriaActivo.AUDIOVISUAL,
    modelo: 'WM65R',
    numeroSerie: 'SN-SAM-FLIP-65',
    ubicacion: 'Edificio Central - Sala de Innovación',
    estado: EstadoActivo.OPERATIVO,
    fechaRegistro: new Date('2025-07-22T14:15:00.000Z'),
  },
];

const crearMantenimientosFixture = () => [
  {
    id_mantenimiento: 'mant-001',
    id_activo: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
    fecha_programada: new Date('2026-10-15T10:00:00.000Z'),
    fecha_creacion: new Date('2026-10-01T10:00:00.000Z'),
  },
  {
    id_mantenimiento: 'mant-002',
    id_activo: '550e8400-e29b-41d4-a716-446655440000',
    fecha_programada: new Date('2026-10-20T14:30:00.000Z'),
    fecha_creacion: new Date('2026-10-01T10:00:00.000Z'),
  },
  {
    id_mantenimiento: 'mant-003',
    id_activo: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
    fecha_programada: new Date('2026-10-28T09:00:00.000Z'),
    fecha_creacion: new Date('2026-10-01T10:00:00.000Z'),
  },
  {
    id_mantenimiento: 'mant-004',
    id_activo: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
    fecha_programada: new Date('2026-11-05T11:00:00.000Z'),
    fecha_creacion: new Date('2026-10-01T10:00:00.000Z'),
  },
  {
    id_mantenimiento: 'mant-005',
    id_activo: 'SW-CORE-01',
    fecha_programada: new Date('2026-11-12T16:00:00.000Z'),
    fecha_creacion: new Date('2026-10-01T10:00:00.000Z'),
  },
];

const crearPrismaMock = () => {
  const activos = crearActivosFixture();
  const mantenimientos = crearMantenimientosFixture();

  return {
    activo: {
      findMany: jest.fn(async () => [...activos]),
      count: jest.fn(async () => activos.length),
      findUnique: jest.fn(async ({ where }: any) => {
        return activos.find((a) => a.id === where?.id) ?? null;
      }),
      findFirst: jest.fn(async ({ where, include }: any) => {
        let encontrado: any = null;
        if (where?.OR) {
          for (const cond of where.OR) {
            if (cond.codigoQr?.equals) {
              encontrado = activos.find(
                (a) => a.codigoQr.toUpperCase() === cond.codigoQr.equals.toUpperCase(),
              );
            } else if (cond.id) {
              encontrado = activos.find(
                (a) => a.id.toLowerCase() === String(cond.id).toLowerCase(),
              );
            } else if (cond.numeroSerie?.equals) {
              encontrado = activos.find(
                (a) =>
                  (a.numeroSerie || '').toUpperCase() ===
                  cond.numeroSerie.equals.toUpperCase(),
              );
            }
            if (encontrado) break;
          }
        } else if (where?.codigoQr?.equals) {
          encontrado = activos.find(
            (a) =>
              a.codigoQr.toUpperCase() === where.codigoQr.equals.toUpperCase() &&
              (!where.NOT?.id || a.id !== where.NOT.id),
          );
        }

        if (!encontrado) return null;
        if (include?.mantenimientos) {
          return {
            ...encontrado,
            mantenimientos: mantenimientos.filter(
              (m) => m.id_activo === encontrado.id,
            ),
          };
        }
        return { ...encontrado };
      }),
      create: jest.fn(async ({ data }: any) => {
        const nuevo = { ...data, fechaRegistro: new Date() };
        activos.unshift(nuevo);
        return nuevo;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const idx = activos.findIndex((a) => a.id === where.id);
        if (idx < 0) throw new Error('Not found');
        activos[idx] = { ...activos[idx], ...data };
        return activos[idx];
      }),
    },
    mantenimiento: {
      findMany: jest.fn(async ({ where }: any = {}) => {
        let res = [...mantenimientos];
        if (where?.id_activo) {
          res = res.filter((m) => m.id_activo === where.id_activo);
        }
        if (where?.fecha_programada?.gte) {
          res = res.filter(
            (m) => new Date(m.fecha_programada) >= where.fecha_programada.gte,
          );
        }
        if (where?.fecha_programada?.lte) {
          res = res.filter(
            (m) => new Date(m.fecha_programada) <= where.fecha_programada.lte,
          );
        }
        res.sort(
          (a, b) =>
            new Date(a.fecha_programada).getTime() -
            new Date(b.fecha_programada).getTime(),
        );
        return res;
      }),
      findFirst: jest.fn(async ({ where }: any = {}) => {
        return (
          mantenimientos.find((m) => {
            if (where?.id_activo && m.id_activo !== where.id_activo) return false;
            const fecha = new Date(m.fecha_programada);
            if (where?.fecha_programada?.gte && fecha < where.fecha_programada.gte)
              return false;
            if (where?.fecha_programada?.lte && fecha > where.fecha_programada.lte)
              return false;
            return true;
          }) ?? null
        );
      }),
      create: jest.fn(async ({ data }: any) => {
        const creado = {
          id_mantenimiento: `mant-${Date.now()}-${mantenimientos.length + 1}`,
          id_activo: data.id_activo,
          fecha_programada: data.fecha_programada,
          fecha_creacion: new Date(),
        };
        mantenimientos.push(creado);
        return creado;
      }),
    },
  } as unknown as PrismaService;
};

describe('ActivosService - TAL-6 y TAL-13 (Persistencia Real Prisma)', () => {
  let service: ActivosService;
  let prismaMock: PrismaService;

  beforeEach(() => {
    prismaMock = crearPrismaMock();
    service = new ActivosService(prismaMock);
  });

  describe('Sin mocks ni fallbacks en memoria', () => {
    it('lanza ServiceUnavailableException si Prisma/BD falla en crearActivo, actualizarActivo o listarTodos', async () => {
      const servicioSinBd = new ActivosService({} as unknown as PrismaService);

      await expect(servicioSinBd.listarTodos()).rejects.toThrow(
        ServiceUnavailableException,
      );
      await expect(servicioSinBd.obtenerEstadisticas()).rejects.toThrow(
        ServiceUnavailableException,
      );
      await expect(
        servicioSinBd.crearActivo({
          codigoQr: 'QR-NEW-01',
          nombre: 'Equipo Nuevo',
          ubicacion: 'Edificio A',
        }),
      ).rejects.toThrow(ServiceUnavailableException);
    });

    it('retorna lista vacía y estadísticas en cero si la base de datos no tiene registros (sin inventar semillas)', async () => {
      (prismaMock.activo.findMany as jest.Mock).mockResolvedValueOnce([]);
      const lista = await service.listarTodos();
      expect(lista).toEqual([]);

      (prismaMock.activo.findMany as jest.Mock).mockResolvedValueOnce([]);
      const stats = await service.obtenerEstadisticas();
      expect(stats.datos.totalActivos).toBe(0);
    });
  });

  describe('TAL-6: Endpoints de agregación estadística de activos', () => {
    it('calcula las estadísticas globales correctamente', async () => {
      const resultado = await service.obtenerEstadisticas();

      expect(resultado.valido).toBe(true);
      expect(resultado.datos.totalActivos).toBe(6);

      expect(resultado.datos.porEstado).toEqual({
        operativos: 3,
        enMantenimiento: 1,
        enRevision: 1,
        dadosDeBaja: 1,
      });

      expect(resultado.datos.porCategoria[CategoriaActivo.AUDIOVISUAL]).toBe(2);
      expect(resultado.datos.porCategoria[CategoriaActivo.COMPUTO]).toBe(2);
      expect(resultado.datos.porCategoria[CategoriaActivo.REDES]).toBe(1);
      expect(resultado.datos.porCategoria[CategoriaActivo.ELECTRICO]).toBe(1);

      expect(resultado.datos.porcentajes.tasaOperatividad).toBe(50);
      expect(resultado.datos.porcentajes.tasaMantenimiento).toBe(16.67);
      expect(resultado.datos.porcentajes.tasaRevision).toBe(16.67);
      expect(resultado.datos.porcentajes.tasaBaja).toBe(16.67);

      expect(resultado.datos.resumen.disponibles).toBe(3);
      expect(resultado.datos.resumen.noDisponibles).toBe(3);
    });

    it('aplica filtros por ubicación correctamente', async () => {
      const resultado = await service.obtenerEstadisticas({
        ubicacion: 'Edificio A',
      });

      expect(resultado.valido).toBe(true);
      expect(resultado.datos.totalActivos).toBe(2);
      expect(resultado.datos.porEstado.operativos).toBe(1);
      expect(resultado.datos.porEstado.enRevision).toBe(1);
      expect(resultado.datos.porcentajes.tasaOperatividad).toBe(50);
    });

    it('aplica filtros por categoría correctamente', async () => {
      const resultado = await service.obtenerEstadisticas({
        categoria: 'COMPUTO',
      });

      expect(resultado.valido).toBe(true);
      expect(resultado.datos.totalActivos).toBe(2);
      expect(resultado.datos.porEstado.enMantenimiento).toBe(1);
      expect(resultado.datos.porEstado.dadosDeBaja).toBe(1);
      expect(resultado.datos.porcentajes.tasaOperatividad).toBe(0);
      expect(resultado.datos.resumen.disponibles).toBe(0);
      expect(resultado.datos.resumen.noDisponibles).toBe(2);
    });

    it('maneja filtros que no coinciden con ningún activo sin lanzar errores ni dividir por cero', async () => {
      const resultado = await service.obtenerEstadisticas({
        ubicacion: 'Edificio Inexistente',
      });

      expect(resultado.valido).toBe(true);
      expect(resultado.datos.totalActivos).toBe(0);
      expect(resultado.datos.porcentajes.tasaOperatividad).toBe(0);
      expect(resultado.datos.porcentajes.tasaMantenimiento).toBe(0);
      expect(resultado.datos.resumen.disponibles).toBe(0);
      expect(resultado.datos.resumen.noDisponibles).toBe(0);
    });
  });

  describe('validarCodigoQR', () => {
    it('valida exitosamente un activo operativo existente', async () => {
      const resultado = await service.validarCodigoQR('ACT-2026-0001');

      expect(resultado.valido).toBe(true);
      expect(resultado.permiteReportarIncidencia).toBe(true);
      expect(resultado.activo?.nombre).toBe('Proyector Láser Epson PowerLite');
    });

    it('rechaza reporte para activos dados de baja', async () => {
      const resultado = await service.validarCodigoQR('ACT-2026-0003');

      expect(resultado.valido).toBe(false);
      expect(resultado.permiteReportarIncidencia).toBe(false);
      expect(resultado.mensaje).toContain('DADO DE BAJA');
    });
  });

  describe('TAL-13: API de trazabilidad e historial de activos', () => {
    it('obtiene el historial real de trazabilidad mediante código QR', async () => {
      const resultado = await service.obtenerTrazabilidad('ACT-2026-0001');

      expect(resultado).toBeDefined();
      expect(resultado.activo.codigoQr).toBe('ACT-2026-0001');
      expect(resultado.activo.nombre).toBe('Proyector Láser Epson PowerLite');
      expect(resultado.trazabilidad.length).toBe(3); // 2 mantenimientos + 1 alta
      expect(resultado.resumenEstadistico.totalHitos).toBe(
        resultado.paginacion.total,
      );

      for (let i = 0; i < resultado.trazabilidad.length - 1; i++) {
        const fechaActual = new Date(resultado.trazabilidad[i].fecha).getTime();
        const fechaSiguiente = new Date(
          resultado.trazabilidad[i + 1].fecha,
        ).getTime();
        expect(fechaActual).toBeGreaterThanOrEqual(fechaSiguiente);
      }
    });

    it('obtiene el historial mediante UUID del activo', async () => {
      const resultado = await service.obtenerTrazabilidad(
        'f47ac10b-58cc-4372-a567-0e02b2c3d479',
      );

      expect(resultado.activo.id).toBe('f47ac10b-58cc-4372-a567-0e02b2c3d479');
      expect(resultado.activo.codigoQr).toBe('ACT-2026-0001');
      expect(resultado.trazabilidad.length).toBeGreaterThan(0);
    });

    it('filtra eventos por tipo de hito (mantenimiento)', async () => {
      const resultado = await service.obtenerTrazabilidad('ACT-2026-0001', {
        tipoFiltro: 'mantenimiento',
      });

      expect(resultado.trazabilidad.length).toBe(2);
      for (const evento of resultado.trazabilidad) {
        expect(evento.tipo).toBe('mantenimiento');
      }
      expect(resultado.resumenEstadistico.totalMantenimientos).toBe(
        resultado.paginacion.total,
      );
    });

    it('aplica paginación correctamente (página 1, límite 2)', async () => {
      const resultado = await service.obtenerTrazabilidad('ACT-2026-0001', {
        page: 1,
        limit: 2,
      });

      expect(resultado.paginacion.pagina).toBe(1);
      expect(resultado.paginacion.limite).toBe(2);
      expect(resultado.trazabilidad.length).toBe(2);
      expect(resultado.paginacion.tieneMas).toBe(true);
      expect(resultado.paginacion.totalPaginas).toBe(
        Math.ceil(resultado.paginacion.total / 2),
      );
    });

    it('lanza NotFoundException cuando el activo no existe', async () => {
      await expect(
        service.obtenerTrazabilidad('ACT-INEXISTENTE'),
      ).rejects.toThrow(NotFoundException);
    });

    it('lanza BadRequestException cuando se envía un código vacío o inválido', async () => {
      await expect(service.obtenerTrazabilidad('')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('TAL-121: Filtros dinámicos de rango de fechas para mantenimientos', () => {
    it('retorna el listado completo original cuando no se proporcionan filtros de fecha', async () => {
      const resultado = await service.listarMantenimientos();

      expect(resultado.valido).toBe(true);
      expect(resultado.total).toBe(5);
      expect(resultado.datos.length).toBe(5);
      expect(resultado.filtrosAplicados.startDate).toBeNull();
      expect(resultado.filtrosAplicados.endDate).toBeNull();
    });

    it('filtra mantenimientos correctamente dentro de un rango YYYY-MM-DD', async () => {
      const resultado = await service.listarMantenimientos({
        startDate: '2026-10-01',
        endDate: '2026-10-25',
      });

      expect(resultado.valido).toBe(true);
      expect(resultado.total).toBe(2);
      expect(resultado.datos.map((m: any) => m.id_mantenimiento)).toEqual([
        'mant-001',
        'mant-002',
      ]);
    });

    it('filtra mantenimientos en formato ISO 8601', async () => {
      const resultado = await service.listarMantenimientos({
        startDate: '2026-10-20T00:00:00.000Z',
        endDate: '2026-10-31T23:59:59.999Z',
      });

      expect(resultado.valido).toBe(true);
      expect(resultado.total).toBe(2);
      expect(resultado.datos.map((m: any) => m.id_mantenimiento)).toEqual([
        'mant-002',
        'mant-003',
      ]);
    });

    it('retorna listado vacío cuando no hay mantenimientos en el rango seleccionado', async () => {
      const resultado = await service.listarMantenimientos({
        startDate: '2026-12-01',
        endDate: '2026-12-31',
      });

      expect(resultado.valido).toBe(true);
      expect(resultado.total).toBe(0);
      expect(resultado.datos).toEqual([]);
    });

    it('lanza BadRequestException si fecha inicio es posterior a fecha fin', async () => {
      await expect(
        service.listarMantenimientos({
          startDate: '2026-10-31',
          endDate: '2026-10-01',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('lanza BadRequestException con fechas de formato inválido', async () => {
      await expect(
        service.listarMantenimientos({
          startDate: 'fecha-invalida',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('recupera el listado completo al limpiar las fechas (Criterio de Aceptación 1)', async () => {
      const filtrado = await service.listarMantenimientos({
        startDate: '2026-10-10',
        endDate: '2026-10-18',
      });
      expect(filtrado.total).toBe(1);

      const restablecido = await service.listarMantenimientos({});
      expect(restablecido.total).toBe(5);
    });
  });

  describe('TAL-202: Alineación de Mantenimientos Preventivos con MER y OpenAPI v1.3.0', () => {
    it('retorna mantenimientos con las 4 columnas reales del MER sin campos inexistentes', async () => {
      const resultado = await service.listarMantenimientos();

      expect(resultado.valido).toBe(true);
      for (const mant of resultado.datos) {
        const rawMant = mant as Record<string, unknown>;
        expect(mant.id_mantenimiento).toBeDefined();
        expect(mant.id_activo).toBeDefined();
        expect(mant.fecha_programada).toBeDefined();
        expect(mant.fecha_creacion).toBeDefined();
        expect(rawMant.descripcion).toBeUndefined();
        expect(rawMant.tipo).toBeUndefined();
        expect(rawMant.estado).toBeUndefined();
      }
    });

    it('crea un mantenimiento preventivo recibiendo únicamente id_activo y fecha_programada', async () => {
      const fechaFutura = new Date(
        Date.now() + 7 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const creado = await service.crearMantenimiento({
        id_activo: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
        fecha_programada: fechaFutura,
      });

      const rawCreado = creado.datos as Record<string, unknown>;
      expect(creado.valido).toBe(true);
      expect(creado.datos.id_mantenimiento).toBeDefined();
      expect(creado.datos.id_activo).toBe(
        'f47ac10b-58cc-4372-a567-0e02b2c3d479',
      );
      expect(creado.datos.fecha_programada).toBeDefined();
      expect(creado.datos.fecha_creacion).toBeDefined();
      expect(rawCreado.descripcion).toBeUndefined();
      expect(rawCreado.tipo).toBeUndefined();
      expect(rawCreado.estado).toBeUndefined();
    });

    it('rechaza agendar dos mantenimientos en la misma fecha para el mismo activo, pero lo permite para otro activo distinto', async () => {
      const fechaComun = new Date(
        Date.now() + 14 * 24 * 60 * 60 * 1000,
      ).toISOString();

      const primero = await service.crearMantenimiento({
        id_activo: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
        fecha_programada: fechaComun,
      });
      expect(primero.valido).toBe(true);

      await expect(
        service.crearMantenimiento({
          id_activo: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
          fecha_programada: fechaComun,
        }),
      ).rejects.toThrow('ya cuenta con un mantenimiento preventivo programado');

      const otroActivoMismaFecha = await service.crearMantenimiento({
        id_activo: '550e8400-e29b-41d4-a716-446655440000',
        fecha_programada: fechaComun,
      });
      expect(otroActivoMismaFecha.valido).toBe(true);
    });
  });
});
