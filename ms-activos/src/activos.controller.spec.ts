import 'reflect-metadata';
import { ActivosController } from './activos.controller';
import { ActivosService } from './activos.service';
import { PrismaService } from './prisma.service';
import { CategoriaActivo, EstadoActivo } from './interfaces/activo.interface';

const crearPrismaControllerMock = () => {
  const activos: any[] = [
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

  const mantenimientos = [
    {
      id_mantenimiento: 'mant-001',
      id_activo: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
      fecha_programada: new Date('2026-10-15T10:00:00.000Z'),
      fecha_creacion: new Date('2026-10-01T10:00:00.000Z'),
    },
  ];

  return {
    activo: {
      findMany: jest.fn(async () => [...activos]),
      count: jest.fn(async () => activos.length),
      findUnique: jest.fn(
        async ({ where }: any) =>
          activos.find((a) => a.id === where?.id) ?? null,
      ),
      findFirst: jest.fn(async ({ where, include }: any) => {
        let found: any = null;
        if (where?.OR) {
          for (const cond of where.OR) {
            if (cond.codigoQr?.equals) {
              found = activos.find(
                (a) =>
                  a.codigoQr.toUpperCase() ===
                  cond.codigoQr.equals.toUpperCase(),
              );
            } else if (cond.id) {
              found = activos.find(
                (a) => a.id.toLowerCase() === String(cond.id).toLowerCase(),
              );
            }
            if (found) break;
          }
        } else if (where?.codigoQr?.equals) {
          found = activos.find(
            (a) =>
              a.codigoQr.toUpperCase() ===
                where.codigoQr.equals.toUpperCase() &&
              (!where.NOT?.id || a.id !== where.NOT.id),
          );
        }
        if (!found) return null;
        if (include?.mantenimientos) {
          return {
            ...found,
            mantenimientos: mantenimientos.filter(
              (m) => m.id_activo === found.id,
            ),
          };
        }
        return { ...found };
      }),
      create: jest.fn(async ({ data }: any) => {
        const creado = { ...data, fechaRegistro: new Date() };
        activos.unshift(creado);
        return creado;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const idx = activos.findIndex((a) => a.id === where.id);
        activos[idx] = { ...activos[idx], ...data };
        return activos[idx];
      }),
    },
    mantenimiento: {
      findMany: jest.fn(async () => [...mantenimientos]),
    },
  } as unknown as PrismaService;
};

describe('ActivosController - TAL-6 y TAL-13', () => {
  let controller: ActivosController;
  let service: ActivosService;
  let prismaMock: PrismaService;

  beforeEach(() => {
    prismaMock = crearPrismaControllerMock();
    service = new ActivosService(prismaMock);
    controller = new ActivosController(service);
  });

  describe('TAL-6: Endpoints estadísticos', () => {
    it('retorna el resumen estadístico de activos', async () => {
      const respuesta = await controller.obtenerEstadisticas();

      expect(respuesta.valido).toBe(true);
      expect(respuesta.datos.totalActivos).toBeGreaterThan(0);
      expect(respuesta.datos.porEstado).toBeDefined();
      expect(respuesta.datos.porCategoria).toBeDefined();
      expect(respuesta.datos.porcentajes).toBeDefined();
    });

    it('permite filtrar estadísticas por ubicación desde el controlador', async () => {
      const respuesta = await controller.obtenerEstadisticas({
        ubicacion: 'Edificio B',
      });

      expect(respuesta.datos.totalActivos).toBe(2);
    });

    it('lista todos los activos', async () => {
      const respuesta = await controller.listarActivos();

      expect(respuesta.valido).toBe(true);
      expect(respuesta.total).toBe(6);
      expect(respuesta.datos.length).toBe(6);
    });
  });

  describe('TAL-13: API de trazabilidad e historial de activos', () => {
    it('retorna la trazabilidad del activo consultado por código QR o ID', async () => {
      const respuesta = await controller.obtenerTrazabilidad('ACT-2026-0001');

      expect(respuesta).toBeDefined();
      expect(respuesta.activo.codigoQr).toBe('ACT-2026-0001');
      expect(respuesta.trazabilidad).toBeDefined();
      expect(respuesta.paginacion).toBeDefined();
      expect(respuesta.resumenEstadistico).toBeDefined();
      expect(respuesta.paginacion.pagina).toBe(1);
    });

    it('soporta query parameters de paginación y filtros en el controlador', async () => {
      const respuesta = await controller.obtenerTrazabilidad('ACT-2026-0001', {
        page: 1,
        limit: 1,
        tipoFiltro: 'mantenimiento',
      });

      expect(respuesta.paginacion.pagina).toBe(1);
      expect(respuesta.paginacion.limite).toBe(1);
      expect(respuesta.trazabilidad.length).toBe(1);
      expect(respuesta.trazabilidad[0].tipo).toBe('mantenimiento');
    });

    it('propaga NotFoundException si el activo no existe', async () => {
      await expect(
        controller.obtenerTrazabilidad('CODIGO-INEXISTENTE'),
      ).rejects.toThrow();
    });
  });

  describe('Gestión CRUD de Activos para ADMINISTRADOR (activos:gestionar)', () => {
    it('registra, modifica y da de baja un activo en inventario', async () => {
      const creado = await controller.crearActivo({
        codigoQr: 'UCT-TEST-99',
        nombre: 'Switch de Prueba Laboratorio',
        categoria: 'REDES',
        modelo: 'Catalyst 2960',
        numeroSerie: 'SN-UCT-99',
        ubicacion: 'Edificio C - Rack 1',
      });
      expect(creado.valido).toBe(true);
      expect(creado.datos.codigoQr).toBe('UCT-TEST-99');

      const actualizado = await controller.actualizarActivo(creado.datos.id, {
        ubicacion: 'Edificio E - Sala Servidores',
      });
      expect(actualizado.datos.ubicacion).toBe('Edificio E - Sala Servidores');

      const baja = await controller.darDeBajaActivo(creado.datos.id);
      expect(baja.datos.estado).toBe('DADO_DE_BAJA');
    });

    it('obtiene un activo por su codigo QR con campos normalizados snake_case (TAL-199)', async () => {
      const activo = await controller.obtenerActivoPorCodigoQr('ACT-2026-0001');
      expect(activo.codigo_qr).toBe('ACT-2026-0001');
      expect(activo.id_activo).toBeDefined();
      expect(activo.fecha_creacion).toBeDefined();
    });
  });
});
