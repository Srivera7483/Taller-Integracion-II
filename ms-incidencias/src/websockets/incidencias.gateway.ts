import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

export interface IncidenciaActualizadaPayload {
  id_incidencia: string;
  id_orden?: string | null;
  nuevo_estado: string;
  prioridad?: string | null;
  accion?: string;
  tipo_cambio?: string;
  cambio_prioridad?: boolean;
  titulo?: string;
  id_activo?: string;
  id_tecnico?: string | null;
  nombre_tecnico?: string | null;
  es_reasignacion?: boolean;
  tecnico_anterior_id?: string | null;
  usuario_responsable: string | null;
  id_edificio?: string | null;
  timestamp: string;
  tipo_evento: 'CAMBIO_ESTADO' | 'ASIGNACION_ORDEN';
}

export interface NuevaIncidenciaPayload {
  id_incidencia: string;
  id?: string;
  titulo: string;
  descripcion?: string;
  prioridad?: string;
  id_activo?: string;
  id_reportante?: string;
  estado?: { id_estado?: number; nombre_estado: string } | string | null;
  fecha_creacion?: string | Date;
  id_edificio?: string | null;
  timestamp: string;
}

export interface EmisionResultado {
  tiempoMs: number;
  rooms: string[];
  payload: IncidenciaActualizadaPayload;
}

const DEFAULT_WS_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:4173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:3000',
  'http://localhost:8081',
  'http://localhost:19006',
  'capacitor://localhost',
  'ionic://localhost',
];

const resolveWsAllowedOrigins = (): string[] => {
  const raw = process.env.CORS_ORIGINS ?? process.env.CORS_ALLOWED_ORIGINS;
  if (!raw) {
    return DEFAULT_WS_ALLOWED_ORIGINS;
  }
  const parsed = raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : DEFAULT_WS_ALLOWED_ORIGINS;
};

@WebSocketGateway({
  cors: {
    origin: resolveWsAllowedOrigins(),
    credentials: true,
  },
})
export class IncidenciasGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(IncidenciasGateway.name);

  constructor(@Optional() private readonly jwtService?: JwtService) {}

  private extraerTokenHandshake(socket: Socket): string | null {
    const handshake: any = socket?.handshake || {};
    if (typeof handshake.auth?.token === 'string' && handshake.auth.token.trim()) {
      const raw = handshake.auth.token.trim();
      return /^Bearer\s+/i.test(raw) ? raw.replace(/^Bearer\s+/i, '').trim() : raw;
    }
    const authHeader = handshake.headers?.authorization;
    if (typeof authHeader === 'string' && /^Bearer\s+/i.test(authHeader)) {
      const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
      if (bearer) return bearer;
    }
    const queryToken = Array.isArray(handshake.query?.token)
      ? handshake.query.token[0]
      : handshake.query?.token;
    if (typeof queryToken === 'string' && queryToken.trim()) {
      return queryToken.trim();
    }
    return null;
  }

  private normalizarRol(rolRaw?: string | null): string {
    return String(rolRaw || '')
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();
  }

  private verificarYConstruirUsuario(token: string) {
    const payload: any = this.jwtService!.verify(token);
    if (payload?.tokenUse !== 'access') {
      throw new Error('Se requiere un access token');
    }
    const identificador = payload.sub || payload.userId;
    const rol = this.normalizarRol(payload.rol || payload.role);
    if (typeof identificador !== 'string' || !identificador || !rol) {
      throw new Error('Claims del JWT incompletos');
    }
    return {
      sub: identificador,
      rol,
      permissions: Array.isArray(payload.permissions) ? payload.permissions : [],
      hasExplicitPermissions: Array.isArray(payload.permissions),
    };
  }

  private esEntornoPruebasSinJwt(): boolean {
    return (
      !this.jwtService &&
      (Boolean(process.env.JEST_WORKER_ID) || process.env.NODE_ENV === 'test')
    );
  }

  private autenticarSocketConJwt(client: Socket): any | null {
    if (!this.jwtService) {
      if (this.esEntornoPruebasSinJwt()) {
        return null;
      }
      const errorConfig: any = new Error('JwtService no disponible para autenticar WebSocket');
      errorConfig.data = { code: 4401 };
      throw errorConfig;
    }
    const token = this.extraerTokenHandshake(client);
    if (!token) {
      const errorAutenticacion: any = new Error('Token de acceso requerido en handshake WebSocket');
      errorAutenticacion.data = { code: 4401 };
      throw errorAutenticacion;
    }
    try {
      const usuarioVerificado = this.verificarYConstruirUsuario(token);
      client.data = client.data || {};
      client.data.user = usuarioVerificado;
      return usuarioVerificado;
    } catch {
      const errorAutenticacion: any = new Error('Token JWT inválido o expirado en handshake WebSocket');
      errorAutenticacion.data = { code: 4401 };
      throw errorAutenticacion;
    }
  }

  private esUsuarioCoordinador(usuario: any): boolean {
    if (!usuario) return false;
    const permisos: string[] = Array.isArray(usuario.permissions) ? usuario.permissions : [];
    if (usuario.hasExplicitPermissions || permisos.length > 0) {
      return (
        permisos.includes('COORDINADOR') ||
        permisos.includes('ordenes:asignar') ||
        permisos.includes('usuarios:gestionar')
      );
    }
    const rol = this.normalizarRol(usuario.rol);
    return ['COORDINADOR', 'SUPERVISOR', 'ADMINISTRADOR'].includes(rol);
  }

  private tieneAccesoLecturaIncidencias(usuario: any): boolean {
    if (!usuario) return false;
    const permisos: string[] = Array.isArray(usuario.permissions) ? usuario.permissions : [];
    if (usuario.hasExplicitPermissions || permisos.length > 0) {
      return permisos.includes('incidencias:ver');
    }
    const rol = this.normalizarRol(usuario.rol);
    return ['REPORTANTE', 'TECNICO', 'SUPERVISOR', 'COORDINADOR', 'ADMINISTRADOR'].includes(rol);
  }

  afterInit(server?: Server) {
    this.logger.log('[WS] IncidenciasGateway inicializado para WebSockets');
    if (server && typeof server.use === 'function' && (this.jwtService || !this.esEntornoPruebasSinJwt())) {
      server.use((socket, next) => {
        try {
          this.autenticarSocketConJwt(socket);
          next();
        } catch (err: any) {
          next(err);
        }
      });
    }
  }

  handleConnection(client: Socket) {
    let verifiedUser = client?.data?.user || null;
    if ((this.jwtService || !this.esEntornoPruebasSinJwt()) && !verifiedUser) {
      try {
        verifiedUser = this.autenticarSocketConJwt(client);
      } catch {
        client.disconnect?.(true);
        return;
      }
    }

    this.logger.log(`[WS] Cliente conectado: ${client.id}`);
    const query = client.handshake?.query;

    if (verifiedUser && this.tieneAccesoLecturaIncidencias(verifiedUser)) {
      client.join('incidencias');
    }

    if (query?.incidencia) {
      const salaIncidencia = `incidencia_${query.incidencia}`;
      if (this.esSalaPermitida(salaIncidencia, client)) {
        client.join(salaIncidencia);
        this.logger.log(`[WS] Cliente ${client.id} auto-unido a sala ${salaIncidencia}`);
      }
    }

    if (query?.edificio) {
      const salaEdificio = `edificio_${query.edificio}`;
      if (this.esSalaPermitida(salaEdificio, client)) {
        client.join(salaEdificio);
        this.logger.log(`[WS] Cliente ${client.id} auto-unido a sala ${salaEdificio}`);
      }
    }

    const rolConfiable =
      this.jwtService || !this.esEntornoPruebasSinJwt()
        ? verifiedUser?.rol
        : verifiedUser?.rol || (query?.rol ? this.normalizarRol(String(query.rol)) : '');

    if (rolConfiable) {
      const salaRol = `rol_${rolConfiable}`;
      client.join(salaRol);
      const debeUnirseACoordinadores =
        this.jwtService || !this.esEntornoPruebasSinJwt()
          ? this.esUsuarioCoordinador(verifiedUser)
          : ['COORDINADOR', 'SUPERVISOR', 'ADMINISTRADOR'].includes(rolConfiable);
      if (debeUnirseACoordinadores) {
        client.join('coordinadores');
        this.logger.log(
          `[WS] Cliente ${client.id} auto-unido a sala coordinadores`,
        );
      }
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`[WS] Cliente desconectado: ${client.id}`);
  }

  @SubscribeMessage('unirse_sala')
  handleUnirseSala(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    data:
      | string
      | {
          room?: string;
          sala?: string;
          rooms?: string[];
          salas?: string[];
          id_incidencia?: string;
          id_edificio?: string;
          rol?: string;
        },
  ) {
    return this.handleJoinRoom(client, data);
  }

  private esSalaPermitida(roomName: string, client: Socket): boolean {
    if (!this.jwtService) {
      return this.esEntornoPruebasSinJwt();
    }
    const usuario = client?.data?.user;
    if (!usuario) return false;
    const salaLimpia = String(roomName || '').trim();
    if (!salaLimpia) return false;

    const rol = this.normalizarRol(usuario.rol);
    const esCoord = this.esUsuarioCoordinador(usuario);

    if (salaLimpia === 'coordinadores') return esCoord;
    if (salaLimpia.startsWith('rol_')) {
      const rolDestino = this.normalizarRol(salaLimpia.slice(4));
      return Boolean(rol) && rol === rolDestino;
    }
    if (salaLimpia === 'incidencias') {
      return this.tieneAccesoLecturaIncidencias(usuario);
    }
    if (salaLimpia.startsWith('incidencia_') || salaLimpia.startsWith('edificio_')) {
      const sufijo = salaLimpia.slice(salaLimpia.indexOf('_') + 1).trim();
      return Boolean(sufijo) && this.tieneAccesoLecturaIncidencias(usuario);
    }
    return false;
  }

  private sincronizarSalasTrasReauth(client: Socket, usuarioActualizado: any): void {
    const salasActuales = client?.rooms ? Array.from(client.rooms) : [];
    for (const sala of salasActuales) {
      if (sala === client.id) continue;
      if (!this.esSalaPermitida(sala, client)) {
        client.leave?.(sala);
      }
    }

    if (this.tieneAccesoLecturaIncidencias(usuarioActualizado)) {
      client.join?.('incidencias');
    }
    if (this.esUsuarioCoordinador(usuarioActualizado)) {
      client.join?.('coordinadores');
    }
    if (usuarioActualizado?.rol) {
      client.join?.(`rol_${usuarioActualizado.rol}`);
    }
  }

  @SubscribeMessage('reauth')
  handleReauth(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: string | { token?: string },
  ) {
    if (!this.jwtService) {
      if (this.esEntornoPruebasSinJwt()) {
        return { ok: true };
      }
      client.disconnect?.(true);
      return { ok: false, code: 4401, message: 'JwtService no disponible' };
    }
    const tokenCrudo =
      typeof data === 'string'
        ? data.trim()
        : typeof data?.token === 'string'
          ? data.token.trim()
          : '';
    const tokenLimpio = /^Bearer\s+/i.test(tokenCrudo)
      ? tokenCrudo.replace(/^Bearer\s+/i, '').trim()
      : tokenCrudo;

    if (!tokenLimpio) {
      client.disconnect?.(true);
      return { ok: false, code: 4401, message: 'Token de acceso requerido' };
    }

    try {
      const usuarioActualizado = this.verificarYConstruirUsuario(tokenLimpio);
      client.data = client.data || {};
      client.data.user = usuarioActualizado;
      this.sincronizarSalasTrasReauth(client, usuarioActualizado);
      return { ok: true };
    } catch {
      client.disconnect?.(true);
      return { ok: false, code: 4401, message: 'Token JWT inválido o expirado' };
    }
  }

  @SubscribeMessage('join_room')
  handleJoinRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    data:
      | string
      | {
          room?: string;
          sala?: string;
          rooms?: string[];
          salas?: string[];
          id_incidencia?: string;
          id_edificio?: string;
          rol?: string;
        },
  ) {
    const candidatas = new Set<string>();

    if (typeof data === 'string' && data.trim()) {
      candidatas.add(data.trim());
    } else if (data && typeof data === 'object') {
      const roomName = data.room || data.sala;
      if (roomName) {
        candidatas.add(roomName);
      }
      const roomList = Array.isArray(data.rooms)
        ? data.rooms
        : Array.isArray(data.salas)
          ? data.salas
          : [];
      for (const r of roomList) {
        if (r) {
          candidatas.add(r);
        }
      }
      if (data.id_incidencia) {
        candidatas.add(`incidencia_${data.id_incidencia}`);
      }
      if (data.id_edificio) {
        candidatas.add(`edificio_${data.id_edificio}`);
      }
      if (data.rol) {
        const rolUpper = this.normalizarRol(String(data.rol));
        candidatas.add(`rol_${rolUpper}`);
        if (['COORDINADOR', 'SUPERVISOR', 'ADMINISTRADOR'].includes(rolUpper)) {
          candidatas.add('coordinadores');
        }
      }
    }

    const salasUnidas: string[] = [];
    const salasDenegadas: string[] = [];

    for (const sala of candidatas) {
      if (this.esSalaPermitida(sala, client)) {
        client.join(sala);
        salasUnidas.push(sala);
      } else {
        salasDenegadas.push(sala);
      }
    }

    return {
      status: 'joined',
      rooms: salasUnidas,
      ...(salasDenegadas.length > 0 ? { denied: salasDenegadas } : {}),
    };
  }

  @SubscribeMessage('dejar_sala')
  handleDejarSala(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: string | { room?: string; sala?: string },
  ) {
    return this.handleLeaveRoom(client, data);
  }

  @SubscribeMessage('leave_room')
  handleLeaveRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: string | { room?: string; sala?: string },
  ) {
    const room =
      typeof data === 'string' ? data : data?.room || data?.sala;
    if (room) {
      client.leave(room);
      return { status: 'left', room };
    }
    return { status: 'error', message: 'Sala no especificada' };
  }

  /**
   * Emite el evento `incidencia_actualizada` hacia:
   * 1. Sala de la incidencia (`incidencia_${id_incidencia}`)
   * 2. Sala de coordinadores (`coordinadores`)
   * 3. Sala del edificio (`edificio_${id_edificio}`) si está disponible
   *
   * Cumple con emitir en menos de 50ms mediante despacho en memoria.
   */
  emitirIncidenciaActualizada(
    payload: IncidenciaActualizadaPayload,
    idEdificio?: string | null,
  ): EmisionResultado {
    const inicio = performance.now();

    const salasTarget = new Set<string>();
    salasTarget.add(`incidencia_${payload.id_incidencia}`);
    salasTarget.add('coordinadores');

    // TAL-186 / TAL-190: Las asignaciones de orden también se transmiten hacia la sala 'incidencias'
    // para que técnicos y reportantes en línea reciban su alerta en tiempo real en la campana
    if (payload.tipo_evento === 'ASIGNACION_ORDEN') {
      salasTarget.add('incidencias');
    }

    const edificio = idEdificio ?? payload.id_edificio;
    if (edificio) {
      salasTarget.add(`edificio_${edificio}`);
    }

    if (this.server) {
      let emisor: any = this.server;
      for (const sala of salasTarget) {
        emisor = emisor.to(sala);
      }
      emisor.emit('incidencia_actualizada', payload);
    }

    const duracion = performance.now() - inicio;

    if (duracion > 50) {
      this.logger.warn(
        `[WS] Alerta de latencia: emisión tomó ${duracion.toFixed(2)}ms (>50ms)`,
      );
    } else {
      this.logger.debug(
        `[WS] Evento 'incidencia_actualizada' emitido a salas [${Array.from(salasTarget).join(', ')}] en ${duracion.toFixed(2)}ms`,
      );
    }

    return {
      tiempoMs: duracion,
      rooms: Array.from(salasTarget),
      payload,
    };
  }

  /**
   * Emite el evento `nueva_incidencia` hacia la sala general `incidencias`,
   * `coordinadores` y la sala del edificio (`edificio_${id_edificio}`).
   */
  emitirNuevaIncidencia(
    payload: NuevaIncidenciaPayload,
    idEdificio?: string | null,
  ) {
    const inicio = performance.now();
    const salasTarget = new Set<string>(['incidencias', 'coordinadores']);

    const edificio = idEdificio ?? payload.id_edificio;
    if (edificio) {
      salasTarget.add(`edificio_${edificio}`);
    }

    if (this.server) {
      let emisor: any = this.server;
      for (const sala of salasTarget) {
        emisor = emisor.to(sala);
      }
      emisor.emit('nueva_incidencia', payload);
      emisor.emit('nueva-incidencia', payload);
    }

    return {
      tiempoMs: performance.now() - inicio,
      rooms: Array.from(salasTarget),
      payload,
    };
  }
}
