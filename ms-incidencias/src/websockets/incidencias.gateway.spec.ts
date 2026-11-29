import { Test, TestingModule } from '@nestjs/testing';
import {
  IncidenciasGateway,
  IncidenciaActualizadaPayload,
} from './incidencias.gateway';

describe('IncidenciasGateway', () => {
  let gateway: IncidenciasGateway;
  let mockServer: {
    to: jest.Mock;
    emit: jest.Mock;
  };

  beforeEach(async () => {
    mockServer = {
      to: jest.fn().mockReturnThis(),
      emit: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [IncidenciasGateway],
    }).compile();

    gateway = module.get<IncidenciasGateway>(IncidenciasGateway);
    gateway.server = mockServer as any;
  });

  it('debe estar definido e inicializarse correctamente', () => {
    expect(gateway).toBeDefined();
    expect(() => gateway.afterInit()).not.toThrow();
  });

  describe('Salas y Aislamiento (Criterio 2)', () => {
    it('auto-une al cliente a las salas correspondientes según query en la conexión', () => {
      const mockClient = {
        id: 'client-socket-1',
        handshake: {
          query: {
            incidencia: 'inc-123',
            edificio: 'Edificio-A',
            rol: 'COORDINADOR',
          },
        },
        join: jest.fn(),
      } as any;

      gateway.handleConnection(mockClient);

      expect(mockClient.join).toHaveBeenCalledWith('incidencia_inc-123');
      expect(mockClient.join).toHaveBeenCalledWith('edificio_Edificio-A');
      expect(mockClient.join).toHaveBeenCalledWith('rol_COORDINADOR');
      expect(mockClient.join).toHaveBeenCalledWith('coordinadores');
    });

    it('permite unirse explícitamente a salas con join_room', () => {
      const mockClient = {
        join: jest.fn(),
      } as any;

      const respuestaStr = gateway.handleJoinRoom(mockClient, 'coordinadores');
      expect(mockClient.join).toHaveBeenCalledWith('coordinadores');
      expect(respuestaStr.rooms).toContain('coordinadores');

      const respuestaObj = gateway.handleJoinRoom(mockClient, {
        id_incidencia: 'uuid-inc-99',
        id_edificio: 'Edificio-B',
        rol: 'ADMINISTRADOR',
      });

      expect(mockClient.join).toHaveBeenCalledWith('incidencia_uuid-inc-99');
      expect(mockClient.join).toHaveBeenCalledWith('edificio_Edificio-B');
      expect(mockClient.join).toHaveBeenCalledWith('rol_ADMINISTRADOR');
      expect(mockClient.join).toHaveBeenCalledWith('coordinadores');
      expect(respuestaObj.status).toBe('joined');
    });

    it('permite abandonar salas con leave_room', () => {
      const mockClient = {
        leave: jest.fn(),
      } as any;

      const resp = gateway.handleLeaveRoom(mockClient, 'edificio_Edificio-A');
      expect(mockClient.leave).toHaveBeenCalledWith('edificio_Edificio-A');
      expect(resp).toEqual({ status: 'left', room: 'edificio_Edificio-A' });
    });
  });

  describe('Emisión de Eventos y Latencia (Criterios 1 y 2)', () => {
    it('emite el evento incidencia_actualizada con el payload correcto hacia las salas requeridas', () => {
      const payload: IncidenciaActualizadaPayload = {
        id_incidencia: 'd45f4798-2831-419b-a010-86d634db38b3',
        nuevo_estado: 'EN_PROCESO',
        usuario_responsable: 'user-supervisor-01',
        id_edificio: 'Edificio-Central',
        timestamp: new Date().toISOString(),
        tipo_evento: 'CAMBIO_ESTADO',
      };

      const resultado = gateway.emitirIncidenciaActualizada(
        payload,
        'Edificio-Central',
      );

      // Verificación de salas aisladas
      expect(mockServer.to).toHaveBeenCalledWith(
        'incidencia_d45f4798-2831-419b-a010-86d634db38b3',
      );
      expect(mockServer.to).toHaveBeenCalledWith('coordinadores');
      expect(mockServer.to).toHaveBeenCalledWith('edificio_Edificio-Central');

      // Verificación de emisión de evento
      expect(mockServer.emit).toHaveBeenCalledWith(
        'incidencia_actualizada',
        payload,
      );

      // Verificación de criterio de latencia < 50ms
      expect(resultado.tiempoMs).toBeLessThan(50);
      expect(resultado.rooms).toEqual(
        expect.arrayContaining([
          'incidencia_d45f4798-2831-419b-a010-86d634db38b3',
          'coordinadores',
          'edificio_Edificio-Central',
        ]),
      );
    });

    it('cumple con latencia < 50ms en ráfaga de 50 eventos consecutivos', () => {
      const payload: IncidenciaActualizadaPayload = {
        id_incidencia: 'inc-bench-test',
        nuevo_estado: 'RESUELTA',
        usuario_responsable: 'tecnico-1',
        id_edificio: 'Edificio-Norte',
        timestamp: new Date().toISOString(),
        tipo_evento: 'CAMBIO_ESTADO',
      };

      for (let i = 0; i < 50; i++) {
        const resultado = gateway.emitirIncidenciaActualizada(
          payload,
          'Edificio-Norte',
        );
        expect(resultado.tiempoMs).toBeLessThan(50);
      }
    });
  });

  describe('Seguridad JWT en Handshake y Anti-Spoofing (TAL-184)', () => {
    it('rechaza conexiones anónimas y bloquea spoofing de query.rol cuando JwtService está activo', () => {
      const mockJwtService = {
        verify: jest.fn((tok: string) => {
          if (tok === 'valid-reportante') {
            return {
              sub: 'usr-rep-1',
              rol: 'REPORTANTE',
              permissions: ['incidencias:ver'],
              tokenUse: 'access',
            };
          }
          throw new Error('invalid token');
        }),
      } as any;

      const securedGateway = new IncidenciasGateway(mockJwtService);
      let middlewareFn: any = null;
      securedGateway.afterInit({
        use: (fn: any) => {
          middlewareFn = fn;
        },
      } as any);

      // 1. Handshake anónimo rechazado con código 4401
      let capturedErr: any = null;
      middlewareFn({ handshake: {} }, (err?: any) => {
        capturedErr = err;
      });
      expect(capturedErr?.data?.code).toBe(4401);

      // 2. Handshake válido con intento de spoofing query.rol=ADMINISTRADOR
      const spoofClient: any = {
        id: 'sock-spoof',
        handshake: {
          auth: { token: 'valid-reportante' },
          query: { rol: 'ADMINISTRADOR' },
        },
        data: {},
        join: jest.fn(),
        disconnect: jest.fn(),
      };
      middlewareFn(spoofClient, (err?: any) => {
        expect(err).toBeUndefined();
      });
      securedGateway.handleConnection(spoofClient);

      expect(spoofClient.join).toHaveBeenCalledWith('rol_REPORTANTE');
      expect(spoofClient.join).not.toHaveBeenCalledWith('rol_ADMINISTRADOR');
      expect(spoofClient.join).not.toHaveBeenCalledWith('coordinadores');

      const joinAttempt = securedGateway.handleJoinRoom(spoofClient, {
        rooms: ['coordinadores', 'incidencia_42', 'sala_arbitraria'],
      });
      expect(joinAttempt.rooms).toEqual(['incidencia_42']);
      expect((joinAttempt as any).denied).toContain('coordinadores');
      expect((joinAttempt as any).denied).toContain('sala_arbitraria');
    });

    it('exige tokenUse access, respeta PBAC ante permisos revocados y soporta reauth en caliente', () => {
      const mockJwtService = {
        verify: jest.fn((token: string) => {
          if (token === 'token-sin-use') {
            return { sub: 'usr-1', rol: 'SUPERVISOR', permissions: ['incidencias:ver'] };
          }
          if (token === 'supervisor-sin-permisos') {
            return { sub: 'usr-2', rol: 'SUPERVISOR', permissions: [], tokenUse: 'access' };
          }
          if (token === 'supervisor-renovado') {
            return {
              sub: 'usr-2',
              rol: 'SUPERVISOR',
              permissions: ['incidencias:ver', 'ordenes:asignar'],
              tokenUse: 'access',
            };
          }
          throw new Error('invalid token');
        }),
      } as any;

      const securedGateway = new IncidenciasGateway(mockJwtService);
      let middlewareFn: any = null;
      securedGateway.afterInit({
        use: (fn: any) => {
          middlewareFn = fn;
        },
      } as any);

      // CA-1: Rechazar token sin tokenUse='access'
      let errorSinTokenUse: any = null;
      middlewareFn({ handshake: { auth: { token: 'token-sin-use' } } }, (err?: any) => {
        errorSinTokenUse = err;
      });
      expect(errorSinTokenUse?.data?.code).toBe(4401);

      // CA-2: Usuario con permissions=[] (revocados en BD) no entra a coordinadores ni incidencia_*
      const revokedClient: any = {
        id: 'sock-revoked',
        handshake: {
          auth: { token: 'supervisor-sin-permisos' },
          query: { incidencia: '99' },
        },
        data: {},
        join: jest.fn(),
        disconnect: jest.fn(),
      };
      middlewareFn(revokedClient, (err?: any) => {
        expect(err).toBeUndefined();
      });
      securedGateway.handleConnection(revokedClient);
      expect(revokedClient.join).not.toHaveBeenCalledWith('coordinadores');
      expect(revokedClient.join).not.toHaveBeenCalledWith('incidencia_99');

      // CA-3: reauth en caliente actualiza claims sin desconectar
      const resultadoReauth = securedGateway.handleReauth(revokedClient, {
        token: 'supervisor-renovado',
      });
      expect(resultadoReauth).toEqual({ ok: true });
      const intentoTrasReauth = securedGateway.handleJoinRoom(revokedClient, {
        rooms: ['coordinadores', 'incidencia_99', 'rol_ADMINISTRADOR'],
      });
      expect(intentoTrasReauth.rooms).toEqual(
        expect.arrayContaining(['coordinadores', 'incidencia_99']),
      );
      expect((intentoTrasReauth as any).denied).toContain('rol_ADMINISTRADOR');
    });

    it('expulsa salas no autorizadas tras reauth con permisos revocados y evita emisiones duplicadas en emitirNuevaIncidencia', () => {
      const mockJwtService = {
        verify: jest.fn((token: string) => {
          if (token === 'coord-valido') {
            return {
              sub: 'usr-c1',
              rol: 'SUPERVISOR',
              permissions: ['incidencias:ver', 'ordenes:asignar'],
              tokenUse: 'access',
            };
          }
          if (token === 'coord-revocado') {
            return {
              sub: 'usr-c1',
              rol: 'SUPERVISOR',
              permissions: [],
              tokenUse: 'access',
            };
          }
          throw new Error('invalid token');
        }),
      } as any;

      const securedGateway = new IncidenciasGateway(mockJwtService);
      securedGateway.server = mockServer as any;

      const salas = new Set<string>(['sock-1', 'incidencias', 'coordinadores', 'incidencia_50', 'rol_SUPERVISOR']);
      const client: any = {
        id: 'sock-1',
        data: {
          user: {
            sub: 'usr-c1',
            rol: 'SUPERVISOR',
            permissions: ['incidencias:ver', 'ordenes:asignar'],
            hasExplicitPermissions: true,
          },
        },
        rooms: salas,
        join: jest.fn((r: string) => salas.add(r)),
        leave: jest.fn((r: string) => salas.delete(r)),
        disconnect: jest.fn(),
      };

      const resReauth = securedGateway.handleReauth(client, { token: 'coord-revocado' });
      expect(resReauth).toEqual({ ok: true });
      expect(client.leave).toHaveBeenCalledWith('coordinadores');
      expect(client.leave).toHaveBeenCalledWith('incidencias');
      expect(client.leave).toHaveBeenCalledWith('incidencia_50');
      expect(salas.has('rol_SUPERVISOR')).toBe(true);

      // emitirNuevaIncidencia debe encadenar .to() para emitir 1 vez por evento (sin duplicados multi-sala)
      securedGateway.emitirNuevaIncidencia(
        {
          id_incidencia: 'inc-new-1',
          titulo: 'Prueba sin duplicados',
          timestamp: new Date().toISOString(),
        },
        'ED-1',
      );
      expect(mockServer.emit).toHaveBeenCalledTimes(2);
      expect(mockServer.emit).toHaveBeenNthCalledWith(
        1,
        'nueva_incidencia',
        expect.objectContaining({ id_incidencia: 'inc-new-1' }),
      );
      expect(mockServer.emit).toHaveBeenNthCalledWith(
        2,
        'nueva-incidencia',
        expect.objectContaining({ id_incidencia: 'inc-new-1' }),
      );
    });
  });
});
