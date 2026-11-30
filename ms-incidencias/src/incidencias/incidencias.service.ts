import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { Prisma, PrioridadIncidencia } from '@prisma/client';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import type { CrearEvidenciaDto } from './dto/crear-evidencia.dto';
import type { CrearIncidenciaDto } from './dto/crear-incidencia.dto';
import type { ListarIncidenciasQueryDto } from './dto/listar-incidencias-query.dto';
import { PrioridadDinamicaService } from './prioridad-dinamica.service';
import type { PrioridadDinamicaQueryDto } from './dto/prioridad-dinamica-query.dto';
import { ExportarIncidenciasService } from './exportar-incidencias.service';
import type { ExportarIncidenciasQueryDto } from './dto/exportar-incidencias-query.dto';
import { RabbitmqProducerService } from '../rabbitmq/rabbitmq-producer.service';
import { CloudinaryService } from './cloudinary.service';
import {
  IncidenciasGateway,
  IncidenciaActualizadaPayload,
} from '../websockets/incidencias.gateway';
import {
  buscarTransicionEstado,
  enriquecerEstadoApi,
  esEstadoTerminalIncidencia,
  ESTADOS_INCIDENCIA_ID,
  ESTADOS_PROHIBIDOS_EN_PATCH_ESTADO,
  IDS_ESTADOS_OFICIALES,
  normalizarNombreEstado,
  obtenerTransicionesApi,
} from './estados-incidencia.config';
import { sanitizeStringXss } from '../validators/sanitize-xss.pipe';

const SYSTEM_CRON_REPORTER_ID = '00000000-0000-4000-8000-000000000001';
const SYSTEM_CRON_USUARIO = {
  nombre: 'Sistema',
  apellido: '(Mantenimiento Preventivo)',
  email: 'cron-mantenimientos@uct.cl',
};
const SYSTEM_CRON_DISPLAY_NAME = `${SYSTEM_CRON_USUARIO.nombre} ${SYSTEM_CRON_USUARIO.apellido}`;

const incidenciaConEstadoActual = {
  include: {
    historial_estados: {
      orderBy: [{ fecha_creacion: 'desc' as const }, { id_historial: 'desc' as const }],
      take: 1,
      include: { estado: { select: { id_estado: true, nombre_estado: true } } },
    },
    evidencias: {
      include: { tipo_evidencia: true },
      orderBy: { fecha_creacion: 'desc' as const },
    },
    ordenes_trabajo: {
      orderBy: [{ fecha_creacion: 'desc' as const }, { id_orden: 'desc' as const }],
    },
  },
} satisfies Prisma.IncidenciasDefaultArgs;

type IncidenciaConEstadoActual = Prisma.IncidenciasGetPayload<
  typeof incidenciaConEstadoActual
>;

@Injectable()
export class IncidenciasService {
  private readonly logger = new Logger(IncidenciasService.name);
  private readonly notificacionesUrl = (() => {
    const raw = (
      process.env.MS_NOTIFICACIONES_URL ??
      'http://ms-notificaciones:3004/notificar'
    )
      .trim()
      .replace(/\/+$/, '');
    return raw.endsWith('/notificar') ? raw : `${raw}/notificar`;
  })();
  private readonly activosUrl = (
    process.env.MS_ACTIVOS_URL ?? 'http://localhost:3003'
  )
    .trim()
    .replace(/\/+$/, '');
  private readonly authUrl =
    process.env.MS_AUTH_URL ??
    process.env.AUTH_SERVICE_URL ??
    'http://localhost:3001';
  private readonly edificioPorActivoCache = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly httpService: HttpService,
    private readonly rabbitmqProducer?: RabbitmqProducerService,
    private readonly prioridadDinamicaService: PrioridadDinamicaService = new PrioridadDinamicaService(),
    private readonly exportarIncidenciasService: ExportarIncidenciasService = new ExportarIncidenciasService(),
    private readonly cloudinaryService: CloudinaryService = new CloudinaryService(),
    private readonly incidenciasGateway?: IncidenciasGateway,
  ) {}

  async obtenerEdificioDeActivo(
    idActivo?: string | null,
    authHeader?: string,
  ): Promise<string | null> {
    if (!idActivo) return null;
    if (this.edificioPorActivoCache.has(idActivo)) {
      return this.edificioPorActivoCache.get(idActivo) ?? null;
    }

    try {
      if (typeof this.httpService?.get === 'function') {
        const resp = await firstValueFrom(
          this.httpService.get(`${this.activosUrl}/api/v1/activos/${idActivo}`, {
            timeout: 1500,
            ...(authHeader ? { headers: { Authorization: authHeader } } : {}),
          }),
        );
        const data = resp?.data?.datos || resp?.data;
        const edificio =
          data?.id_edificio ||
          data?.idEdificio ||
          data?.edificio ||
          (data?.ubicacion ? this.extraerEdificio(data.ubicacion) : null);
        if (edificio) {
          const edificioStr = String(edificio);
          this.edificioPorActivoCache.set(idActivo, edificioStr);
          return edificioStr;
        }
      }
    } catch {
      // Ignorar fallback si ms-activos no responde
    }

    return null;
  }

  private extraerEdificio(ubicacion: string): string | null {
    if (!ubicacion) return null;
    const match = ubicacion.match(/(?:Edificio\s+([A-Za-z0-9_-]+))/i);
    return match ? match[1] : ubicacion.split('-')[0].trim();
  }

  private esIncidenciaCritica(
    prioridad: PrioridadIncidencia,
  ): boolean {
    return prioridad === PrioridadIncidencia.critica;
  }

  private async obtenerEmailReportante(
    idReportante?: string | null,
    emailFallback?: string,
    authHeader?: string,
  ): Promise<string | undefined> {
    if (idReportante) {
      try {
        const usuarios = await this.resolverUsuarios(authHeader);
        const emailResuelto = usuarios.get(idReportante)?.email?.trim();
        if (emailResuelto && emailResuelto.includes('@')) {
          return emailResuelto;
        }
      } catch {
        // Usar fallback si ms-auth o BD compartida no están disponibles
      }
    }
    const fallbackLimpio = emailFallback?.trim();
    return fallbackLimpio && fallbackLimpio.includes('@')
      ? fallbackLimpio
      : undefined;
  }

  /**
   * TAL-221: Verifica que el técnico que intenta operar sobre una incidencia
   * sea exactamente el titular de la Orden de Trabajo vigente (más reciente).
   */
  private async verificarOwnershipTecnico(
    idIncidencia: string,
    idTecnico: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<void> {
    const ultimaOrden = await client.ordenTrabajo.findFirst({
      where: { id_incidencia: idIncidencia },
      orderBy: [{ fecha_creacion: 'desc' }, { id_orden: 'desc' }],
    });

    if (!ultimaOrden || ultimaOrden.id_tecnico !== idTecnico) {
      throw new ForbiddenException(
        'Acceso denegado: Esta incidencia no está asignada a tu usuario o fue reasignada a otro técnico.',
      );
    }
  }

  async listar(query: ListarIncidenciasQueryDto, authHeader?: string) {
    const limite = query.limite ?? query.limit ?? 20;
    const pagina = query.pagina ?? query.page ?? 1;
    const offset = (pagina - 1) * limite;
    const idActivo = query.id_activo ?? null;
    const idEstado = query.id_estado ?? null;
    const idTecnico = query.id_tecnico ?? null;
    const idReportante = query.id_reportante ?? null;
    const prioridad = query.prioridad ?? null;

    const ids = await this.prisma.$queryRaw<Array<{ id_incidencia: string }>>(
      Prisma.sql`
        SELECT i."id_incidencia"
        FROM "INCIDENCIAS" i
        LEFT JOIN LATERAL (
          SELECT h."id_estado"
          FROM "HISTORIAL_ESTADOS" h
          WHERE h."id_incidencia" = i."id_incidencia"
          ORDER BY h."fecha_creacion" DESC, h."id_historial" DESC
          LIMIT 1
        ) estado_actual ON TRUE
        LEFT JOIN LATERAL (
          SELECT o."id_tecnico"
          FROM "ORDENES_TRABAJO" o
          WHERE o."id_incidencia" = i."id_incidencia"
          ORDER BY o."fecha_creacion" DESC, o."id_orden" DESC
          LIMIT 1
        ) orden_actual ON TRUE
        WHERE (${idActivo}::uuid IS NULL OR i."id_activo" = ${idActivo}::uuid)
          AND (${idEstado}::integer IS NULL OR estado_actual."id_estado" = ${idEstado}::integer)
          AND (${idTecnico}::uuid IS NULL OR orden_actual."id_tecnico" = ${idTecnico}::uuid)
          AND (${idReportante}::uuid IS NULL OR i."id_reportante" = ${idReportante}::uuid)
          AND (${prioridad}::text IS NULL OR i."prioridad"::text = ${prioridad}::text)
        ORDER BY i."fecha_creacion" DESC, i."id_incidencia" DESC
        LIMIT ${limite} OFFSET ${offset}
      `,
    );
    if (ids.length === 0) return [];

    const [incidencias, activosPorId, usuariosPorId] = await Promise.all([
      this.prisma.incidencias.findMany({
        where: { id_incidencia: { in: ids.map((row) => row.id_incidencia) } },
        ...incidenciaConEstadoActual,
      }),
      this.resolverActivos(authHeader),
      this.resolverUsuarios(authHeader),
    ]);

    const porId = new Map(
      incidencias.map((incidencia) => [incidencia.id_incidencia, incidencia]),
    );

    return ids.flatMap((row) => {
      const incidencia = porId.get(row.id_incidencia);
      return incidencia
        ? [this.toApiIncidencia(incidencia, { activosPorId, usuariosPorId })]
        : [];
    });
  }

  /**
   * TAL-201 + 8 estados: Obtiene contadores globales reales de toda la tabla INCIDENCIAS
   * agrupados según la convención oficial: 1-2 pendientes, 3-5 en proceso, 6-8 resueltas
   * (separando cerradas para auditoría y tarjetas KPI).
   */
  async obtenerResumenMetricas() {
    const incidencias = await this.prisma.incidencias.findMany({
      ...incidenciaConEstadoActual,
      orderBy: { fecha_creacion: 'desc' },
    });

    let pendientesRevision = 0;
    let clasificadas = 0;
    let enProceso = 0;
    let criticas = 0;
    let resueltas = 0;
    let verificadas = 0;
    let cerradas = 0;
    let sinAsignar = 0;

    for (const incidencia of incidencias) {
      const estadoActual = incidencia.historial_estados?.[0]?.estado;
      const idEstadoActual = estadoActual?.id_estado ?? null;
      const estadoNombre = normalizarNombreEstado(
        estadoActual?.nombre_estado ?? 'Pendiente de revisión',
      );

      const esCerrada =
        idEstadoActual === ESTADOS_INCIDENCIA_ID.CERRADA ||
        estadoNombre === 'cerrada';
      const esVerificada =
        idEstadoActual === ESTADOS_INCIDENCIA_ID.VERIFICADA ||
        estadoNombre === 'verificada';
      const esResuelta =
        idEstadoActual === ESTADOS_INCIDENCIA_ID.RESUELTA ||
        estadoNombre === 'resuelta' ||
        estadoNombre === 'completada';

      if (esCerrada) {
        cerradas += 1;
        continue;
      }

      if (esVerificada) {
        verificadas += 1;
        resueltas += 1;
        continue;
      }

      if (esResuelta) {
        resueltas += 1;
        continue;
      }

      const esEnProceso =
        idEstadoActual === ESTADOS_INCIDENCIA_ID.ASIGNADA ||
        idEstadoActual === ESTADOS_INCIDENCIA_ID.EN_DIAGNOSTICO ||
        idEstadoActual === ESTADOS_INCIDENCIA_ID.EN_REPARACION ||
        ['asignada', 'en diagnostico', 'en reparacion', 'en progreso'].includes(
          estadoNombre,
        );

      const esClasificada =
        idEstadoActual === ESTADOS_INCIDENCIA_ID.CLASIFICADA ||
        estadoNombre === 'clasificada';

      if (esEnProceso) {
        enProceso += 1;
      } else if (esClasificada) {
        clasificadas += 1;
      } else {
        pendientesRevision += 1;
      }

      if (!incidencia.ordenes_trabajo?.length) {
        sinAsignar += 1;
      }

      const calculo =
        this.prioridadDinamicaService.calcularPrioridadRelativa(incidencia);
      const prioridadNormalizada = normalizarNombreEstado(
        calculo.prioridad_relativa,
      );

      if (
        prioridadNormalizada === 'critica' ||
        prioridadNormalizada === 'alta'
      ) {
        criticas += 1;
      }
    }

    const pendientesAgrupadas = pendientesRevision + clasificadas;
    const activasTotales = pendientesAgrupadas + enProceso;

    return {
      total: incidencias.length,
      pendientes: pendientesAgrupadas,
      en_proceso: enProceso,
      activas: activasTotales,
      reportadas: pendientesRevision,
      pendientes_revision: pendientesRevision,
      clasificadas,
      asignadas: enProceso,
      criticas,
      resueltas,
      verificadas,
      cerradas,
      resueltas_totales: resueltas + cerradas,
      sin_asignar: sinAsignar,
    };
  }

  private async validarExistenciaActivo(
    idActivo: string,
    authHeader?: string,
  ): Promise<void> {
    if (typeof this.httpService?.get !== 'function') {
      return;
    }

    const idLimpio = String(idActivo || '').trim();
    if (!idLimpio) {
      throw new BadRequestException('id_activo no puede estar vacío');
    }

    try {
      const resp = await firstValueFrom(
        this.httpService.get(
          `${this.activosUrl}/api/v1/activos/${encodeURIComponent(idLimpio)}`,
          {
            timeout: 3000,
            ...(authHeader ? { headers: { Authorization: authHeader } } : {}),
          },
        ),
      );
      const data = resp?.data?.datos || resp?.data?.activo || resp?.data;
      if (!data || (!data.id && !data.id_activo)) {
        throw new NotFoundException(
          `El activo indicado en id_activo ('${idLimpio}') no existe.`,
        );
      }

      const estadoActivo = String(data?.estado || '')
        .trim()
        .toUpperCase();
      if (estadoActivo === 'DADO_DE_BAJA') {
        throw new BadRequestException(
          `El activo '${idLimpio}' se encuentra DADO_DE_BAJA y no admite nuevas incidencias.`,
        );
      }

      const edificio =
        data?.id_edificio ||
        data?.idEdificio ||
        data?.edificio ||
        (data?.ubicacion ? this.extraerEdificio(data.ubicacion) : null);
      if (edificio) {
        this.edificioPorActivoCache.set(idLimpio, String(edificio));
      }
    } catch (error: any) {
      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      const status = error?.response?.status ?? error?.status;
      if (status === 404) {
        throw new NotFoundException(
          `El activo indicado en id_activo ('${idLimpio}') no existe.`,
        );
      }
      if (status === 400) {
        throw new BadRequestException(
          error?.response?.data?.message ||
            `El identificador de activo '${idLimpio}' no es válido.`,
        );
      }
      this.logger.warn(
        `[ACTIVOS] No se pudo verificar la existencia del activo '${idLimpio}' en ${this.activosUrl}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw new ServiceUnavailableException(
        'No fue posible verificar la existencia del activo en el servicio de inventario.',
      );
    }
  }

  async crear(
    body: CrearIncidenciaDto,
    usuarioId: string,
    emailUsuario?: string,
    authHeader?: string,
    permisosUsuario?: string[],
  ) {
    await this.validarExistenciaActivo(body.id_activo, authHeader);

    // Solo un usuario con permiso PBAC `incidencias:clasificar_prioridad` puede asignar prioridad inicial.
    // En caso contrario (o si no se indica), la incidencia nace sin prioridad (null = Sin clasificar).
    const puedeClasificar = Array.isArray(permisosUsuario)
      ? permisosUsuario.includes('incidencias:clasificar_prioridad')
      : true;
    const prioridadAsignada: PrioridadIncidencia | null =
      puedeClasificar && body.prioridad ? body.prioridad : null;

    const creada = await this.prisma.$transaction(async (transaction) => {
      let estadoInicial = await transaction.estadoIncidencia.findFirst({
        where: { id_estado: ESTADOS_INCIDENCIA_ID.PENDIENTE_REVISION },
      });

      if (!estadoInicial) {
        estadoInicial = await transaction.estadoIncidencia.findFirst({
          where: {
            nombre_estado: {
              in: ['Pendiente de revisión', 'Pendiente de revision', 'Reportada'],
            },
          },
        });
      }

      if (!estadoInicial) {
        throw new InternalServerErrorException('No está configurado el estado inicial');
      }

      const incidencia = await transaction.incidencias.create({
        data: {
          id_activo: body.id_activo,
          id_reportante: usuarioId,
          titulo: body.titulo.trim(),
          descripcion: body.descripcion.trim(),
          prioridad: prioridadAsignada,
        },
      });

      await transaction.historialEstados.create({
        data: {
          id_incidencia: incidencia.id_incidencia,
          id_estado: estadoInicial.id_estado,
          id_usuario_cambio: usuarioId,
          comentario: null,
        },
      });

      const creadaRecord = await transaction.incidencias.findUnique({
        where: { id_incidencia: incidencia.id_incidencia },
        ...incidenciaConEstadoActual,
      });

      if (!creadaRecord) throw new InternalServerErrorException();
      return this.toApiIncidencia(creadaRecord);
    });

    await this.notificarIncidencia(
      emailUsuario,
      `Nueva Incidencia Reportada: ${creada.titulo}`,
      `La incidencia "${creada.titulo}" fue reportada correctamente.`,
    );

    if (this.incidenciasGateway) {
      const idEdificio = await this.obtenerEdificioDeActivo(
        creada.id_activo,
        authHeader,
      );
      this.incidenciasGateway.emitirNuevaIncidencia(
        {
          ...creada,
          id_incidencia: creada.id_incidencia,
          id: creada.id_incidencia,
          id_edificio: idEdificio,
          timestamp: new Date().toISOString(),
        },
        idEdificio,
      );
    }

    if (
      prioridadAsignada &&
      this.esIncidenciaCritica(prioridadAsignada) &&
      this.rabbitmqProducer
    ) {
      this.rabbitmqProducer
        .emitirIncidenciaCritica({
          evento: 'INCIDENCIA_CRITICA_REGISTRADA',
          id_incidencia: creada.id_incidencia,
          id_activo: creada.id_activo,
          id_reportante: usuarioId,
          ...(emailUsuario ? { email: emailUsuario } : {}),
          titulo: creada.titulo,
          descripcion: creada.descripcion,
          prioridad: prioridadAsignada,
          fecha_creacion: creada.fecha_creacion,
          estado: creada.estado?.nombre_estado || 'Pendiente de revisión',
        })
        .catch((err) => {
          this.logger.error(`[RABBITMQ] Error no controlado al emitir evento: ${err}`);
        });
    }

    return creada;
  }

  async obtener(id: string, authHeader?: string) {
    const incidencia = await this.prisma.incidencias.findUnique({
      where: { id_incidencia: id },
      ...incidenciaConEstadoActual,
    });
    if (!incidencia) throw new NotFoundException('Incidencia no encontrada');

    const [activosPorId, usuariosPorId] = await Promise.all([
      this.resolverActivos(authHeader),
      this.resolverUsuarios(authHeader),
    ]);

    if (!activosPorId.has(incidencia.id_activo)) {
      await this.resolverActivoPuntual(incidencia.id_activo, activosPorId, authHeader);
    }

    return this.toApiIncidencia(incidencia, { activosPorId, usuariosPorId });
  }

  private async notificarSupervisoresResolucion(
    tituloIncidencia: string,
    comentarioResolucion: string | null,
    authHeader?: string,
  ): Promise<void> {
    try {
      const usuarios = await this.resolverUsuarios(authHeader);
      const correosSupervisores = Array.from(usuarios.values())
        .filter((usuario) => {
          const rolNormalizado = this.normalizarRol(usuario.rol ?? '');
          return (
            rolNormalizado === 'SUPERVISOR' &&
            Boolean(usuario.email?.trim()) &&
            usuario.email!.includes('@')
          );
        })
        .map((usuario) => usuario.email!.trim());

      const destinatariosUnicos = Array.from(new Set(correosSupervisores));
      for (const correoSupervisor of destinatariosUnicos) {
        const detalle = comentarioResolucion
          ? `La incidencia "${tituloIncidencia}" fue marcada como Resuelta y requiere verificación. Comentario técnico: ${comentarioResolucion}`
          : `La incidencia "${tituloIncidencia}" fue marcada como Resuelta y requiere verificación.`;
        await this.notificarIncidencia(
          correoSupervisor,
          `Incidencia Resuelta pendiente de verificación: ${tituloIncidencia}`,
          detalle,
        );
      }
    } catch {
      // No bloquear la transición si el servicio de usuarios/notificaciones no responde
    }
  }

  async actualizarEstado(
    incidenciaId: string,
    idEstadoNuevo: number,
    usuarioId: string,
    rolUsuario: string,
    emailUsuario?: string,
    authHeader?: string,
    comentario?: string,
    permisosUsuario?: string[],
    fechaReferencia?: string,
  ) {
    if (!idEstadoNuevo || typeof idEstadoNuevo !== 'number') {
      throw new BadRequestException(
        'El ID del estado es obligatorio y debe ser numérico',
      );
    }

    if (!usuarioId) {
      throw new BadRequestException('El usuario es obligatorio');
    }

    if (ESTADOS_PROHIBIDOS_EN_PATCH_ESTADO.includes(idEstadoNuevo)) {
      const mensajeRuta =
        idEstadoNuevo === ESTADOS_INCIDENCIA_ID.CLASIFICADA
          ? 'Transición no permitida por PATCH /estado: use PATCH /incidencias/{id}/clasificacion o /prioridad para clasificar.'
          : 'Transición no permitida por PATCH /estado: use POST /ordenes-trabajo para asignar un técnico.';
      throw new ConflictException(mensajeRuta);
    }

    const comentarioLimpio = this.normalizarYValidarComentario(comentario);

    const resultado = await this.prisma.$transaction(async (transaction) => {
      const incidencia = await transaction.incidencias.findUnique({
        where: { id_incidencia: incidenciaId },
        ...incidenciaConEstadoActual,
      });

      if (!incidencia) {
        throw new NotFoundException('Incidencia no encontrada');
      }

      const estado = await transaction.estadoIncidencia.findUnique({
        where: { id_estado: idEstadoNuevo },
      });

      if (!estado) {
        throw new NotFoundException('Estado de incidencia no encontrado');
      }

      const idEstadoActual =
        incidencia.historial_estados?.[0]?.estado?.id_estado ??
        ESTADOS_INCIDENCIA_ID.PENDIENTE_REVISION;
      const nombreEstadoActual =
        incidencia.historial_estados?.[0]?.estado?.nombre_estado ??
        'Pendiente de revisión';
      const rolNormalizado = this.normalizarRol(rolUsuario);

      this.verificarConcurrenciaOptimista(
        fechaReferencia,
        incidencia.historial_estados?.[0]?.fecha_creacion ?? incidencia.fecha_creacion,
        {
          id_incidencia: incidencia.id_incidencia,
          estado_actual: nombreEstadoActual,
          prioridad: incidencia.prioridad ?? null,
        },
      );

      if (esEstadoTerminalIncidencia(idEstadoActual, nombreEstadoActual)) {
        throw new ConflictException(
          'Transición no permitida: la incidencia ya se encuentra en estado final Cerrada.',
        );
      }

      if (idEstadoActual === idEstadoNuevo) {
        throw new ConflictException(
          'La incidencia ya se encuentra actualmente en ese estado.',
        );
      }

      const transicion = buscarTransicionEstado(idEstadoActual, idEstadoNuevo);
      if (!transicion || transicion.via !== 'estado') {
        throw new ConflictException(
          `Transición no válida desde "${nombreEstadoActual}" (${idEstadoActual}) hacia "${estado.nombre_estado}" (${idEstadoNuevo}).`,
        );
      }

      const tienePermisosExplicitos = Array.isArray(permisosUsuario);
      const cumplePermisoPbac = tienePermisosExplicitos
        ? transicion.permisos_requeridos.every((permiso) =>
            permisosUsuario.includes(permiso),
          )
        : transicion.roles_permitidos.includes(rolNormalizado);

      if (
        !cumplePermisoPbac ||
        rolNormalizado === 'ADMINISTRADOR' ||
        !transicion.roles_permitidos.includes(rolNormalizado)
      ) {
        throw new ForbiddenException(
          `Acceso denegado: esta transición requiere el permiso PBAC ${transicion.permisos_requeridos.join(', ')}.`,
        );
      }

      if (transicion.roles_permitidos.includes('TECNICO')) {
        await this.verificarOwnershipTecnico(incidenciaId, usuarioId, transaction);
      }

      if (transicion.requiere_comentario && !comentarioLimpio) {
        throw new BadRequestException(
          `Esta transición hacia "${estado.nombre_estado}" requiere un comentario obligatorio.`,
        );
      }

      await transaction.historialEstados.create({
        data: {
          id_incidencia: incidencia.id_incidencia,
          id_estado: idEstadoNuevo,
          id_usuario_cambio: usuarioId,
          comentario: comentarioLimpio,
        },
      });

      if (typeof (transaction.ordenTrabajo as any)?.updateMany === 'function') {
        if (
          idEstadoNuevo === ESTADOS_INCIDENCIA_ID.RESUELTA ||
          idEstadoNuevo === ESTADOS_INCIDENCIA_ID.CERRADA
        ) {
          await transaction.ordenTrabajo.updateMany({
            where: { id_incidencia: incidencia.id_incidencia, fecha_cierre: null },
            data: { fecha_cierre: new Date() },
          });
        } else if (
          idEstadoActual === ESTADOS_INCIDENCIA_ID.RESUELTA &&
          idEstadoNuevo === ESTADOS_INCIDENCIA_ID.EN_REPARACION
        ) {
          // Al devolver una resolución a reparación (6 -> 5), se reabre la orden vigente para nueva intervención técnica.
          const ordenVigente = incidencia.ordenes_trabajo?.[0];
          if (ordenVigente) {
            await transaction.ordenTrabajo.updateMany({
              where: { id_orden: ordenVigente.id_orden },
              data: { fecha_cierre: null },
            });
          }
        }
      }

      const incidenciaActualizada = await transaction.incidencias.findUnique({
        where: { id_incidencia: incidenciaId },
        ...incidenciaConEstadoActual,
      });

      if (!incidenciaActualizada) throw new InternalServerErrorException();
      return {
        incidencia: this.toApiIncidencia(incidenciaActualizada),
        notificarResolucion: idEstadoNuevo === ESTADOS_INCIDENCIA_ID.RESUELTA,
        idEstadoNuevo,
      };
    });

    await this.emitirEfectosCambioEstado({
      incidencia: resultado.incidencia,
      idEstadoNuevo: resultado.idEstadoNuevo,
      usuarioId,
      emailUsuario,
      authHeader,
      comentario: comentarioLimpio,
    });

    return resultado.incidencia;
  }

  /**
   * TAL-185 / TAL-194: Emite de forma unificada las notificaciones por correo,
   * eventos WebSocket (Socket.io) y eventos RabbitMQ (uct.activos.events) tras
   * un cambio de estado, tanto desde endpoints online como desde sincronización offline.
   */
  async emitirEfectosCambioEstado(params: {
    incidencia: {
      id_incidencia: string;
      id_activo: string;
      id_reportante?: string | null;
      titulo: string;
      prioridad?: any;
      diagnostico_tecnico?: string | null;
      estado?: { id_estado?: number; nombre_estado?: string } | null;
    };
    idEstadoNuevo: number;
    usuarioId: string;
    emailUsuario?: string;
    authHeader?: string;
    comentario?: string | null;
  }): Promise<void> {
    const {
      incidencia,
      idEstadoNuevo,
      usuarioId,
      emailUsuario,
      authHeader,
      comentario,
    } = params;
    const nuevoEstado = incidencia.estado?.nombre_estado || 'DESCONOCIDO';
    const notificarResolucion = idEstadoNuevo === ESTADOS_INCIDENCIA_ID.RESUELTA;
    const esResolutivo =
      [
        ESTADOS_INCIDENCIA_ID.RESUELTA,
        ESTADOS_INCIDENCIA_ID.VERIFICADA,
        ESTADOS_INCIDENCIA_ID.CERRADA,
      ].includes(idEstadoNuevo as any) ||
      [
        'resuelta',
        'resuelto',
        'verificada',
        'verificado',
        'cerrada',
        'cerrado',
        'finalizada',
        'finalizado',
      ].includes(nuevoEstado.trim().toLowerCase());

    const emailReportante =
      notificarResolucion || (esResolutivo && this.rabbitmqProducer)
        ? await this.obtenerEmailReportante(
            incidencia.id_reportante,
            emailUsuario,
            authHeader,
          )
        : undefined;

    if (notificarResolucion) {
      await this.notificarIncidencia(
        emailReportante ?? emailUsuario,
        `Incidencia Resuelta: ${incidencia.titulo}`,
        `La incidencia "${incidencia.titulo}" fue resuelta.`,
      );
      await this.notificarSupervisoresResolucion(
        incidencia.titulo,
        comentario ?? null,
        authHeader,
      );
    }

    const idEdificio = await this.obtenerEdificioDeActivo(
      incidencia.id_activo,
      authHeader,
    );

    const payloadWs: IncidenciaActualizadaPayload = {
      id_incidencia: incidencia.id_incidencia,
      id_reportante: incidencia.id_reportante ?? null,
      titulo: incidencia.titulo,
      id_activo: incidencia.id_activo,
      nuevo_estado: nuevoEstado,
      prioridad: incidencia.prioridad ?? null,
      usuario_responsable: usuarioId,
      id_edificio: idEdificio,
      timestamp: new Date().toISOString(),
      tipo_evento: 'CAMBIO_ESTADO',
      ...(comentario ? { comentario } : {}),
    };

    if (this.incidenciasGateway) {
      this.incidenciasGateway.emitirIncidenciaActualizada(payloadWs, idEdificio);
    }

    if (this.rabbitmqProducer) {
      this.rabbitmqProducer
        .emitirIncidenciaActualizada({
          evento: 'INCIDENCIA_ACTUALIZADA',
          ...payloadWs,
          titulo: incidencia.titulo,
          ...(esResolutivo && emailReportante
            ? { emailReportante, email: emailReportante }
            : {}),
          ...(incidencia.diagnostico_tecnico
            ? {
                diagnostico_tecnico: incidencia.diagnostico_tecnico,
                resolucion: incidencia.diagnostico_tecnico,
              }
            : {}),
        })
        .catch((err) => {
          this.logger.error(
            `[RABBITMQ] Error no controlado al emitir actualización: ${err}`,
          );
        });
    }
  }

  async listarHistorial(id: string, authHeader?: string) {
    await this.assertIncidenciaExists(id);
    const [historial, usuariosPorId] = await Promise.all([
      this.prisma.historialEstados.findMany({
        where: { id_incidencia: id },
        include: { estado: { select: { id_estado: true, nombre_estado: true } } },
        orderBy: [{ fecha_creacion: 'asc' }, { id_historial: 'asc' }],
      }),
      this.resolverUsuarios(authHeader),
    ]);
    return historial.map((evento) => {
      const esSistemaCron = this.esUsuarioSistemaCron(evento.id_usuario_cambio);
      const usuarioInfo =
        (evento.id_usuario_cambio
          ? usuariosPorId.get(evento.id_usuario_cambio)
          : undefined) ?? (esSistemaCron ? SYSTEM_CRON_USUARIO : undefined);
      const nombreUsuario = usuarioInfo
        ? `${usuarioInfo.nombre || ''} ${usuarioInfo.apellido || ''}`.trim() ||
          usuarioInfo.email ||
          null
        : null;
      return {
        id_historial: evento.id_historial,
        id_incidencia: evento.id_incidencia,
        estado: enriquecerEstadoApi(evento.estado),
        id_usuario_cambio: evento.id_usuario_cambio,
        usuario_cambio: {
          nombre: usuarioInfo?.nombre || 'Usuario',
          apellido: usuarioInfo?.apellido || '',
        },
        nombre_usuario: nombreUsuario,
        comentario: evento.comentario ?? null,
        fecha_creacion: evento.fecha_creacion,
      };
    });
  }

  async listarEvidencias(id: string) {
    await this.assertIncidenciaExists(id);
    const evidencias = await this.prisma.evidencia.findMany({
      where: { id_incidencia: id },
      include: { tipo_evidencia: { select: { id_tipo_evidencia: true, nombre_tipo: true } } },
      orderBy: [{ fecha_creacion: 'asc' }, { id_evidencia: 'asc' }],
    });
    return evidencias.map((evidencia) => this.toApiEvidencia(evidencia));
  }

  async crearEvidencia(
    id: string,
    body?: CrearEvidenciaDto,
    file?: any,
    usuario?: { sub?: string; userId?: string; rol?: string; role?: string },
  ) {
    const incidencia = await this.prisma.incidencias.findUnique({
      where: { id_incidencia: id },
      select: { id_incidencia: true, id_reportante: true },
    });
    if (!incidencia) throw new NotFoundException('Incidencia no encontrada');

    const ultimoHistorial =
      typeof (this.prisma.historialEstados as any)?.findFirst === 'function'
        ? await this.prisma.historialEstados.findFirst({
            where: { id_incidencia: id },
            orderBy: [{ fecha_creacion: 'desc' }, { id_historial: 'desc' }],
            select: { id_estado: true },
          })
        : null;
    if (ultimoHistorial?.id_estado === ESTADOS_INCIDENCIA_ID.CERRADA) {
      throw new ConflictException(
        'No se pueden agregar evidencias a una incidencia cerrada.',
      );
    }

    if (usuario) {
      const rolNorm = this.normalizarRol(usuario.rol || usuario.role || '');
      const idUsuario = usuario.sub || usuario.userId;
      if (rolNorm === 'REPORTANTE') {
        if (!idUsuario) {
          throw new ForbiddenException(
            'Acceso denegado: No se pudo verificar la identidad del reportante autenticado.',
          );
        }
        const esReportantePropio =
          Boolean(incidencia.id_reportante) &&
          incidencia.id_reportante === idUsuario;
        if (!esReportantePropio) {
          throw new ForbiddenException(
            'Acceso denegado: Solo puedes añadir evidencias a las incidencias que tú reportaste.',
          );
        }
      } else if (rolNorm === 'TECNICO') {
        if (!idUsuario) {
          throw new ForbiddenException(
            'Acceso denegado: No se pudo verificar la identidad del técnico autenticado.',
          );
        }
        // Un técnico puede subir evidencias tanto en incidencias que él mismo reportó (incidencias:crear + evidencias:subir)
        // como en incidencias cuya orden de trabajo vigente esté asignada a su usuario.
        const esReportantePropio =
          Boolean(incidencia.id_reportante) &&
          incidencia.id_reportante === idUsuario;
        if (!esReportantePropio) {
          await this.verificarOwnershipTecnico(id, idUsuario);
        }
      }
    }

    // Contrato OpenAPI: admite como máximo 5 evidencias y responde 409 al superar el límite
    if (typeof this.prisma.evidencia?.count === 'function') {
      const totalEvidencias = await this.prisma.evidencia.count({
        where: { id_incidencia: id },
      });
      if (totalEvidencias >= 5) {
        throw new ConflictException('La incidencia ya tiene el máximo de 5 evidencias permitidas.');
      }
    }

    const urlRecibida = (body?.url_evidencia ?? body?.url_cloudinary ?? '').trim();

    if (!file && !urlRecibida) {
      throw new BadRequestException('Debe proporcionar un archivo de imagen o una url_evidencia válida.');
    }

    const idTipo = Number(body?.id_tipo_evidencia || 1);
    const tipo = await this.prisma.tipoEvidencia.findUnique({
      where: { id_tipo_evidencia: idTipo },
    });
    if (!tipo) throw new BadRequestException('id_tipo_evidencia no válido');

    let urlCloudinary = '';
    if (file) {
      urlCloudinary = await this.cloudinaryService.subirImagen(file);
    } else if (urlRecibida) {
      if (!this.cloudinaryService.validarUrlEvidencia(urlRecibida)) {
        throw new BadRequestException('url_evidencia debe ser una dirección HTTPS válida de Cloudinary');
      }
      urlCloudinary = urlRecibida;
    }

    const evidencia = await this.prisma.evidencia.create({
      data: {
        id_incidencia: id,
        id_tipo_evidencia: tipo.id_tipo_evidencia,
        url_cloudinary: urlCloudinary,
      },
      include: { tipo_evidencia: { select: { id_tipo_evidencia: true, nombre_tipo: true } } },
    });
    return this.toApiEvidencia(evidencia);
  }

  async procesarYGuardarEvidencia(
    idIncidencia: string,
    idTipoEvidencia: number,
    file: any,
    usuario?: { sub?: string; userId?: string; rol?: string; role?: string },
  ) {
    return this.crearEvidencia(idIncidencia, { id_tipo_evidencia: idTipoEvidencia }, file, usuario);
  }

  async listarEstados() {
    const estados = await this.prisma.estadoIncidencia.findMany({
      where: { id_estado: { in: [...IDS_ESTADOS_OFICIALES] } },
      select: { id_estado: true, nombre_estado: true },
      orderBy: { id_estado: 'asc' },
    });
    return estados.map((estado) => enriquecerEstadoApi(estado)!);
  }

  listarTransicionesEstados() {
    return obtenerTransicionesApi();
  }

  async listarTiposEvidencia() {
    return this.prisma.tipoEvidencia.findMany({
      select: { id_tipo_evidencia: true, nombre_tipo: true },
      orderBy: { id_tipo_evidencia: 'asc' },
    });
  }

  private async assertIncidenciaExists(id: string) {
    const exists = await this.prisma.incidencias.findUnique({
      where: { id_incidencia: id },
      select: { id_incidencia: true },
    });
    if (!exists) throw new NotFoundException('Incidencia no encontrada');
  }

  async resolverIncidencia(
    idIncidencia: string,
    idTecnico: string,
    rolUsuario: string,
    emailUsuario?: string,
    authHeader?: string,
    comentario?: string,
    permisosUsuario?: string[],
    fechaReferencia?: string,
  ) {
    const rolNormalizado = this.normalizarRol(rolUsuario);
    const tienePermisosExplicitos = Array.isArray(permisosUsuario);
    const tienePermisoResolver = tienePermisosExplicitos
      ? permisosUsuario.includes('incidencias:resolver')
      : rolNormalizado === 'TECNICO';

    if (!tienePermisoResolver || rolNormalizado !== 'TECNICO') {
      throw new ForbiddenException(
        'Acceso denegado: Solo el técnico asignado con permiso incidencias:resolver puede marcar una incidencia como Resuelta.',
      );
    }

    const comentarioLimpio = this.normalizarYValidarComentario(comentario);
    if (!comentarioLimpio) {
      throw new BadRequestException(
        'El comentario de resolución es obligatorio para pasar de En reparación (5) a Resuelta (6).',
      );
    }

    const resultado = await this.prisma.$transaction(async (transaction) => {
      await this.verificarOwnershipTecnico(idIncidencia, idTecnico, transaction);

      const ultimoHistorial = await transaction.historialEstados.findFirst({
        where: { id_incidencia: idIncidencia },
        orderBy: [{ fecha_creacion: 'desc' }, { id_historial: 'desc' }],
        include: { estado: true },
      });

      if (!ultimoHistorial) {
        throw new BadRequestException(
          'La incidencia no tiene un historial de estados válido.',
        );
      }

      const idEstadoActual = ultimoHistorial.estado.id_estado;
      const nombreEstadoActual = ultimoHistorial.estado.nombre_estado.trim();

      this.verificarConcurrenciaOptimista(
        fechaReferencia,
        ultimoHistorial.fecha_creacion,
        {
          id_incidencia: idIncidencia,
          estado_actual: nombreEstadoActual,
        },
      );

      if (idEstadoActual !== ESTADOS_INCIDENCIA_ID.EN_REPARACION) {
        throw new ConflictException(
          `Transición no válida: Solo una incidencia en estado "En reparación" (5) puede pasar a "Resuelta" (6) (estado actual: ${nombreEstadoActual}).`,
        );
      }

      const estadoDestino =
        (await transaction.estadoIncidencia.findFirst({
          where: { id_estado: ESTADOS_INCIDENCIA_ID.RESUELTA },
        })) ??
        (await transaction.estadoIncidencia.findFirst({
          where: {
            nombre_estado: {
              equals: 'Resuelta',
              mode: 'insensitive',
            },
          },
        }));

      if (!estadoDestino) {
        throw new InternalServerErrorException(
          'Error de configuración: El estado "Resuelta" no existe en la base de datos.',
        );
      }

      const incidencia = await transaction.incidencias.findUnique({
        where: { id_incidencia: idIncidencia },
        select: { titulo: true, id_activo: true, id_reportante: true, prioridad: true },
      });

      if (!incidencia) {
        throw new NotFoundException('Incidencia no encontrada');
      }

      const nuevoHistorial = await transaction.historialEstados.create({
        data: {
          id_incidencia: idIncidencia,
          id_estado: estadoDestino.id_estado,
          id_usuario_cambio: idTecnico,
          comentario: comentarioLimpio,
        },
        include: { estado: true },
      });

      if (typeof (transaction.ordenTrabajo as any)?.updateMany === 'function') {
        await transaction.ordenTrabajo.updateMany({
          where: { id_incidencia: idIncidencia, fecha_cierre: null },
          data: { fecha_cierre: new Date() },
        });
      }

      return {
        historial: {
          ...nuevoHistorial,
          estado: enriquecerEstadoApi(nuevoHistorial.estado),
        },
        titulo: incidencia.titulo,
        id_activo: incidencia.id_activo,
        id_reportante: incidencia.id_reportante,
        prioridad: incidencia.prioridad,
      };
    });

    const emailReportante = await this.obtenerEmailReportante(
      resultado.id_reportante,
      emailUsuario,
      authHeader,
    );

    await this.notificarIncidencia(
      emailReportante ?? emailUsuario,
      `Incidencia Resuelta: ${resultado.titulo}`,
      `La incidencia "${resultado.titulo}" fue resuelta.`,
    );
    await this.notificarSupervisoresResolucion(
      resultado.titulo,
      comentarioLimpio,
      authHeader,
    );

    const idEdificio = await this.obtenerEdificioDeActivo(
      resultado.id_activo,
      authHeader,
    );

    const payloadWs: IncidenciaActualizadaPayload = {
      id_incidencia: idIncidencia,
      id_reportante: resultado.id_reportante,
      titulo: resultado.titulo,
      id_activo: resultado.id_activo,
      prioridad: resultado.prioridad,
      nuevo_estado: 'Resuelta',
      usuario_responsable: idTecnico,
      id_edificio: idEdificio,
      comentario: comentarioLimpio,
      timestamp: new Date().toISOString(),
      tipo_evento: 'CAMBIO_ESTADO',
    };

    if (this.incidenciasGateway) {
      this.incidenciasGateway.emitirIncidenciaActualizada(payloadWs, idEdificio);
    }

    if (this.rabbitmqProducer) {
      this.rabbitmqProducer
        .emitirIncidenciaActualizada({
          evento: 'INCIDENCIA_ACTUALIZADA',
          ...payloadWs,
          titulo: resultado.titulo,
          ...(emailReportante
            ? { emailReportante, email: emailReportante }
            : {}),
        })
        .catch((err) => {
          this.logger.error(
            `[RABBITMQ] Error no controlado al emitir resolución: ${err}`,
          );
        });
    }

    return resultado.historial;
  }

  async clasificarPrioridad(
    idIncidencia: string,
    prioridadRaw: string,
    authHeader?: string,
    idUsuarioCambio?: string,
    comentario?: string,
    fechaReferencia?: string,
  ) {
    const normalizada = (prioridadRaw || '').trim().toLowerCase();
    const mapPrioridad: Record<string, string> = {
      baja: 'baja',
      media: 'media',
      alta: 'alta',
      critica: 'critica',
      'crítica': 'critica',
    };

    const prioridadEnum = mapPrioridad[normalizada];
    if (!prioridadEnum) {
      throw new BadRequestException(
        'Prioridad no válida. Valores permitidos: Baja, Media, Alta, Crítica',
      );
    }

    const comentarioLimpio = this.normalizarYValidarComentario(comentario);

    const { actualizada, prioridadAnterior } = await this.prisma.$transaction(
      async (transaction) => {
        const incidencia = await transaction.incidencias.findUnique({
          where: { id_incidencia: idIncidencia },
          ...incidenciaConEstadoActual,
        });

        if (!incidencia) {
          throw new NotFoundException('Incidencia no encontrada');
        }

        const estadoActual = incidencia.historial_estados?.[0]?.estado;
        if (
          esEstadoTerminalIncidencia(
            estadoActual?.id_estado,
            estadoActual?.nombre_estado,
          )
        ) {
          throw new ConflictException(
            'No se puede reclasificar una incidencia en estado final Cerrada.',
          );
        }

        this.verificarConcurrenciaOptimista(
          fechaReferencia,
          incidencia.historial_estados?.[0]?.fecha_creacion ??
            incidencia.fecha_creacion,
          {
            id_incidencia: incidencia.id_incidencia,
            estado_actual: estadoActual?.nombre_estado ?? null,
            prioridad: incidencia.prioridad ?? null,
          },
        );

        const prioridadPrev = incidencia.prioridad;

        await transaction.incidencias.update({
          where: { id_incidencia: idIncidencia },
          data: { prioridad: prioridadEnum as any },
        });

        const estaPendienteRevision =
          estadoActual?.id_estado === ESTADOS_INCIDENCIA_ID.PENDIENTE_REVISION ||
          normalizarNombreEstado(estadoActual?.nombre_estado) ===
            'pendiente de revision' ||
          normalizarNombreEstado(estadoActual?.nombre_estado) === 'reportada';

        // La transición 1 -> 2 ocurre automáticamente al clasificar; en cualquier otro estado solo se actualiza la prioridad.
        if (estaPendienteRevision && idUsuarioCambio) {
          const estadoClasificada = await transaction.estadoIncidencia.findUnique({
            where: { id_estado: ESTADOS_INCIDENCIA_ID.CLASIFICADA },
          });
          if (estadoClasificada) {
            await transaction.historialEstados.create({
              data: {
                id_incidencia: idIncidencia,
                id_estado: estadoClasificada.id_estado,
                id_usuario_cambio: idUsuarioCambio,
                comentario: comentarioLimpio,
              },
            });
          }
        }

        const recargada = await transaction.incidencias.findUnique({
          where: { id_incidencia: idIncidencia },
          ...incidenciaConEstadoActual,
        });

        if (!recargada) {
          throw new InternalServerErrorException();
        }

        return { actualizada: recargada, prioridadAnterior: prioridadPrev };
      },
    );

    const apiIncidencia = this.toApiIncidencia(actualizada);
    const idEdificio =
      this.incidenciasGateway || this.rabbitmqProducer
        ? await this.obtenerEdificioDeActivo(apiIncidencia.id_activo, authHeader)
        : null;

    const timestampEvento = new Date().toISOString();

    if (this.incidenciasGateway) {
      this.incidenciasGateway.emitirIncidenciaActualizada(
        {
          id_incidencia: idIncidencia,
          id_reportante: apiIncidencia.id_reportante,
          titulo: apiIncidencia.titulo,
          id_activo: apiIncidencia.id_activo,
          nuevo_estado:
            apiIncidencia.estado?.nombre_estado || 'Pendiente de revisión',
          prioridad: apiIncidencia.prioridad,
          prioridad_anterior: prioridadAnterior,
          accion: 'CAMBIO_PRIORIDAD',
          tipo_cambio: 'CAMBIO_PRIORIDAD',
          cambio_prioridad: true,
          usuario_responsable: idUsuarioCambio ?? null,
          id_edificio: idEdificio,
          ...(comentarioLimpio ? { comentario: comentarioLimpio } : {}),
          timestamp: timestampEvento,
          tipo_evento: 'CAMBIO_ESTADO',
        },
        idEdificio,
      );
    }

    if (this.rabbitmqProducer) {
      this.rabbitmqProducer
        .emitirIncidenciaActualizada({
          evento: 'INCIDENCIA_ACTUALIZADA',
          id_incidencia: idIncidencia,
          id_reportante: apiIncidencia.id_reportante,
          titulo: apiIncidencia.titulo,
          id_activo: apiIncidencia.id_activo,
          nuevo_estado:
            apiIncidencia.estado?.nombre_estado || 'Pendiente de revisión',
          prioridad: apiIncidencia.prioridad,
          prioridad_anterior: prioridadAnterior,
          accion: 'CAMBIO_PRIORIDAD',
          tipo_cambio: 'CAMBIO_PRIORIDAD',
          cambio_prioridad: true,
          usuario_responsable: idUsuarioCambio ?? null,
          id_edificio: idEdificio,
          ...(comentarioLimpio ? { comentario: comentarioLimpio } : {}),
          timestamp: timestampEvento,
          tipo_evento: 'CAMBIO_ESTADO',
        })
        .catch((err) => {
          this.logger.error(
            `[RABBITMQ] Error no controlado al emitir cambio de prioridad: ${err}`,
          );
        });

      // Si se escala manualmente a prioridad crítica (y antes no lo era), despachar también alerta crítica por correo
      if (
        prioridadEnum === 'critica' &&
        String(prioridadAnterior || '').toLowerCase() !== 'critica' &&
        typeof this.rabbitmqProducer.emitirIncidenciaCritica === 'function'
      ) {
        this.rabbitmqProducer
          .emitirIncidenciaCritica({
            evento: 'INCIDENCIA_CRITICA_REGISTRADA',
            id_incidencia: apiIncidencia.id_incidencia,
            id_activo: apiIncidencia.id_activo,
            id_reportante: apiIncidencia.id_reportante,
            titulo: apiIncidencia.titulo,
            descripcion: apiIncidencia.descripcion,
            prioridad: PrioridadIncidencia.critica,
            fecha_creacion: apiIncidencia.fecha_creacion,
            estado: apiIncidencia.estado?.nombre_estado || 'Pendiente de revisión',
          })
          .catch((err) => {
            this.logger.error(
              `[RABBITMQ] Error no controlado al emitir alerta crítica por escalamiento manual: ${err}`,
            );
          });
      }
    }

    return apiIncidencia;
  }

  /**
   * TAL-128: Endpoint de Métricas: Tiempo de Resolución Promedio (MTTR) e Indicadores de Incidencias.
   *
   * Regla de negocio acordada con el Scrum Master:
   * Tomar la fecha_creacion del registro más reciente en HISTORIAL_ESTADOS donde la incidencia
   * pasa a estado "Resuelta" (case-insensitive) como fecha de cierre para calcular el MTTR respecto
   * a la fecha_creacion de la orden de trabajo vigente (la más reciente) de esa incidencia.
   */
  async obtenerEstadisticasTiempoResolucion(authHeader?: string) {
    const incidencias = await this.prisma.incidencias.findMany({
      include: {
        historial_estados: {
          include: {
            estado: {
              select: { id_estado: true, nombre_estado: true },
            },
          },
          orderBy: [{ fecha_creacion: 'desc' }, { id_historial: 'desc' }],
        },
        ordenes_trabajo: {
          orderBy: [{ fecha_creacion: 'desc' }, { id_orden: 'desc' }],
        },
      },
      orderBy: { fecha_creacion: 'desc' },
    });

    const [activosPorId, usuariosPorId] = await Promise.all([
      this.resolverActivos(authHeader),
      this.resolverUsuarios(authHeader),
    ]);

    const conteoPorEstado: Record<string, number> = {};
    const conteoPorPrioridad: Record<string, number> = {};

    interface OrdenResueltaItem {
      id_incidencia: string;
      id_activo: string;
      id_tecnico: string | null;
      horas: number;
    }

    const ordenesResueltas: OrdenResueltaItem[] = [];

    for (const inc of incidencias) {
      // 1. Conteo por estado actual
      const estadosOrdenados = [...(inc.historial_estados ?? [])].sort(
        (a, b) =>
          new Date(b.fecha_creacion).getTime() - new Date(a.fecha_creacion).getTime() ||
          String(b.id_historial ?? '').localeCompare(String(a.id_historial ?? '')),
      );
      const estadoActual =
        estadosOrdenados[0]?.estado?.nombre_estado?.trim() ||
        'Pendiente de revisión';
      conteoPorEstado[estadoActual] = (conteoPorEstado[estadoActual] || 0) + 1;

      // 2. Conteo por prioridad
      const prioridad = inc.prioridad || 'sin_clasificar';
      conteoPorPrioridad[prioridad] = (conteoPorPrioridad[prioridad] || 0) + 1;

      // 3. Regla de negocio (Scrum Master TAL-128):
      // Requiere al menos una orden de trabajo, paso por "Resuelta" y que el estado ACTUAL
      // pertenezca al tramo resuelto/final (Resuelta, Verificada o Cerrada), excluyendo
      // incidencias que fueron devueltas a "En reparación" (6 -> 5).
      if (!inc.ordenes_trabajo?.length || !inc.historial_estados?.length) {
        continue;
      }

      const idEstadoActual = estadosOrdenados[0]?.estado?.id_estado;
      const estadoActualNorm = normalizarNombreEstado(estadoActual);
      const estaActualmenteResueltaOFirmada =
        idEstadoActual === ESTADOS_INCIDENCIA_ID.RESUELTA ||
        idEstadoActual === ESTADOS_INCIDENCIA_ID.VERIFICADA ||
        idEstadoActual === ESTADOS_INCIDENCIA_ID.CERRADA ||
        ['resuelta', 'verificada', 'cerrada'].includes(estadoActualNorm);

      if (!estaActualmenteResueltaOFirmada) {
        continue;
      }

      const historialResueltas = (inc.historial_estados ?? []).filter(
        (h) => h.estado?.nombre_estado?.trim().toLowerCase() === 'resuelta',
      );

      if (historialResueltas.length === 0) {
        continue;
      }

      historialResueltas.sort(
        (a, b) =>
          new Date(b.fecha_creacion).getTime() - new Date(a.fecha_creacion).getTime() ||
          String(b.id_historial ?? '').localeCompare(String(a.id_historial ?? '')),
      );
      const ultimoPasoResuelta = historialResueltas[0];
      const fechaResueltaMs = new Date(ultimoPasoResuelta.fecha_creacion).getTime();

      const ordenesOrdenadas = [...(inc.ordenes_trabajo ?? [])].sort(
        (a, b) =>
          new Date(b.fecha_creacion).getTime() - new Date(a.fecha_creacion).getTime() ||
          String(b.id_orden ?? '').localeCompare(String(a.id_orden ?? '')),
      );
      // Asociar la orden vigente que ya existía al momento de la resolución para evitar duraciones negativas.
      const ordenVigente =
        ordenesOrdenadas.find(
          (o) => new Date(o.fecha_creacion).getTime() <= fechaResueltaMs,
        ) ?? ordenesOrdenadas[0];

      const fechaOrdenMs = new Date(ordenVigente.fecha_creacion).getTime();

      const diffMs = fechaResueltaMs - fechaOrdenMs;
      const horasRaw = Math.max(0, diffMs / 3600000);
      const horas = Math.round(horasRaw * 100) / 100;

      ordenesResueltas.push({
        id_incidencia: inc.id_incidencia,
        id_activo: inc.id_activo,
        id_tecnico: ordenVigente.id_tecnico ?? null,
        horas,
      });
    }

    const totalOrdenesCerradas = ordenesResueltas.length;
    let sumaHorasTotal = 0;
    for (const item of ordenesResueltas) {
      sumaHorasTotal += item.horas;
    }

    const promedioHorasTotal =
      totalOrdenesCerradas > 0
        ? Math.round((sumaHorasTotal / totalOrdenesCerradas) * 100) / 100
        : 0;

    // Desglose por Técnico
    const grupoTecnico = new Map<
      string | null,
      { total: number; sumaHoras: number }
    >();
    for (const item of ordenesResueltas) {
      const actual = grupoTecnico.get(item.id_tecnico) || {
        total: 0,
        sumaHoras: 0,
      };
      actual.total += 1;
      actual.sumaHoras += item.horas;
      grupoTecnico.set(item.id_tecnico, actual);
    }

    const desglosePorTecnico = Array.from(grupoTecnico.entries()).map(
      ([idTecnico, data]) => {
        let nombreTecnico: string | null = null;
        if (idTecnico && usuariosPorId) {
          const u = usuariosPorId.get(idTecnico);
          if (u) {
            nombreTecnico =
              [u.nombre, u.apellido].filter(Boolean).join(' ').trim() ||
              u.email ||
              null;
          }
        }
        return {
          id_tecnico: idTecnico,
          nombre_tecnico: nombreTecnico,
          totalOrdenesCerradas: data.total,
          promedioHoras:
            data.total > 0
              ? Math.round((data.sumaHoras / data.total) * 100) / 100
              : 0,
        };
      },
    );

    // Desglose por Activo
    const grupoActivo = new Map<
      string,
      { total: number; sumaHoras: number }
    >();
    for (const item of ordenesResueltas) {
      const actual = grupoActivo.get(item.id_activo) || {
        total: 0,
        sumaHoras: 0,
      };
      actual.total += 1;
      actual.sumaHoras += item.horas;
      grupoActivo.set(item.id_activo, actual);
    }

    const desglosePorActivo = Array.from(grupoActivo.entries()).map(
      ([idActivo, data]) => {
        const nombreActivo = activosPorId?.get(idActivo)?.nombre ?? null;
        return {
          id_activo: idActivo,
          nombre_activo: nombreActivo,
          totalOrdenesCerradas: data.total,
          promedioHoras:
            data.total > 0
              ? Math.round((data.sumaHoras / data.total) * 100) / 100
              : 0,
        };
      },
    );

    return {
      promedioHorasTotal,
      totalOrdenesCerradas,
      desglosePorTecnico,
      desglosePorActivo,
      conteoPorEstado,
      conteoPorPrioridad,
    };
  }

  private async notificarIncidencia(
    email: string | undefined,
    asunto: string,
    cuerpoMensaje: string,
  ): Promise<void> {
    if (!email) {
      this.logger.warn(
        'No se envió la notificación porque el token no contiene el correo del usuario.',
      );
      return;
    }

    try {
      const internalApiKey = (process.env.INTERNAL_API_KEY || '').trim();
      const postObservable = internalApiKey
        ? this.httpService.post(
            this.notificacionesUrl,
            {
              email,
              asunto,
              cuerpoMensaje,
            },
            { headers: { 'x-internal-api-key': internalApiKey } },
          )
        : this.httpService.post(this.notificacionesUrl, {
            email,
            asunto,
            cuerpoMensaje,
          });
      await firstValueFrom(postObservable);
    } catch (error) {
      const detalle = error instanceof Error ? error.message : String(error);
      this.logger.error(`Error al notificar al usuario ${email}: ${detalle}`);
    }
  }

  private verificarConcurrenciaOptimista(
    fechaReferencia: string | undefined,
    ultimaActualizacion: Date | string | null | undefined,
    estadoServidor: Record<string, unknown>,
  ): void {
    if (!fechaReferencia || !ultimaActualizacion) {
      return;
    }
    const refMs = Date.parse(fechaReferencia);
    const serverMs = new Date(ultimaActualizacion).getTime();
    if (!Number.isNaN(refMs) && !Number.isNaN(serverMs) && serverMs > refMs) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        codigo: 'CONFLICTO_CONCURRENCIA',
        message:
          'Conflicto de concurrencia: el registro fue modificado en el servidor con posterioridad a la copia local del cliente.',
        estado_servidor: {
          ...estadoServidor,
          ultima_actualizacion: new Date(serverMs).toISOString(),
        },
      });
    }
  }

  private normalizarYValidarComentario(comentario?: unknown): string | null {
    if (comentario === undefined || comentario === null) {
      return null;
    }
    if (typeof comentario !== 'string') {
      throw new BadRequestException('El comentario debe ser una cadena de texto');
    }
    const limpio = sanitizeStringXss(comentario).trim();
    if (!limpio) {
      return null;
    }
    if (limpio.length > 500) {
      throw new BadRequestException(
        'El comentario no puede exceder 500 caracteres',
      );
    }
    return limpio;
  }

  private normalizarRol(rol: string): string {
    return rol
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();
  }

  private esUsuarioSistemaCron(idUsuario?: string | null): boolean {
    return (
      typeof idUsuario === 'string' &&
      idUsuario.trim().toLowerCase() === SYSTEM_CRON_REPORTER_ID
    );
  }

  private toApiIncidencia(
    incidencia: IncidenciaConEstadoActual,
    resolutores?: {
      activosPorId?: Map<string, { nombre: string; codigoQr?: string }>;
      usuariosPorId?: Map<
        string,
        { nombre: string; apellido?: string; email?: string }
      >;
    },
  ) {
    const ultimoHistorial = incidencia.historial_estados?.[0] ?? null;
    const estado = ultimoHistorial?.estado;
    const calculo =
      this.prioridadDinamicaService.calcularPrioridadRelativa(incidencia);
    const ordenActiva = incidencia.ordenes_trabajo?.[0] ?? null;
    const idTecnico = ordenActiva?.id_tecnico ?? null;

    const formatearUsuario = (idUsuario?: string | null): string | null => {
      if (!idUsuario) return null;
      const u = resolutores?.usuariosPorId?.get(idUsuario);
      if (!u) {
        return this.esUsuarioSistemaCron(idUsuario)
          ? SYSTEM_CRON_DISPLAY_NAME
          : null;
      }
      return `${u.nombre || ''} ${u.apellido || ''}`.trim() || u.email || null;
    };

    const nombreTecnico = formatearUsuario(idTecnico);
    const nombreReportante = formatearUsuario(incidencia.id_reportante);
    const idUsuarioUltimoCambio = ultimoHistorial?.id_usuario_cambio ?? null;
    const nombreUsuarioUltimoCambio = formatearUsuario(idUsuarioUltimoCambio);
    const infoActivo = resolutores?.activosPorId?.get(incidencia.id_activo);

    const historialAsignaciones = (incidencia.ordenes_trabajo ?? []).map((ot, index) => ({
      id_orden: ot.id_orden,
      id_tecnico: ot.id_tecnico,
      nombre_tecnico: formatearUsuario(ot.id_tecnico),
      diagnostico_tecnico: ot.diagnostico_tecnico ?? null,
      fecha_creacion: ot.fecha_creacion,
      vigente: index === 0,
    }));

    return {
      id_incidencia: incidencia.id_incidencia,
      id_activo: incidencia.id_activo,
      nombre_activo: infoActivo?.nombre ?? null,
      codigo_qr_activo: infoActivo?.codigoQr ?? null,
      id_reportante: incidencia.id_reportante,
      nombre_reportante: nombreReportante,
      id_orden: ordenActiva?.id_orden ?? null,
      id_tecnico: idTecnico,
      id_tecnico_asignado: idTecnico,
      nombre_tecnico: nombreTecnico,
      tecnico_asignado: nombreTecnico ?? idTecnico ?? null,
      fecha_asignacion: ordenActiva?.fecha_creacion ?? null,
      diagnostico_tecnico: ordenActiva?.diagnostico_tecnico ?? null,
      orden_trabajo: ordenActiva
        ? {
            id_orden: ordenActiva.id_orden,
            id_incidencia: ordenActiva.id_incidencia,
            id_tecnico: ordenActiva.id_tecnico,
            nombre_tecnico: nombreTecnico,
            diagnostico_tecnico: ordenActiva.diagnostico_tecnico ?? null,
            fecha_creacion: ordenActiva.fecha_creacion,
          }
        : null,
      historial_asignaciones: historialAsignaciones,
      titulo: incidencia.titulo,
      descripcion: incidencia.descripcion,
      estado: enriquecerEstadoApi(estado),
      id_usuario_ultimo_cambio: idUsuarioUltimoCambio,
      nombre_usuario_ultimo_cambio: nombreUsuarioUltimoCambio,
      fecha_ultimo_cambio: ultimoHistorial?.fecha_creacion ?? null,
      evidencias: incidencia.evidencias?.map((e) => this.toApiEvidencia(e as any)) || [],
      fecha_creacion: incidencia.fecha_creacion,
      prioridad: incidencia.prioridad ?? null,
      prioridad_original: incidencia.prioridad ?? null,
      prioridad_relativa: incidencia.prioridad ? calculo.prioridad_relativa : null,
      escalada: calculo.escalada,
      tiempo_inactividad_horas: calculo.tiempo_inactividad_horas,
      antiguedad_dias: calculo.antiguedad_dias,
      motivo_escalamiento: calculo.motivo_escalamiento,
    };
  }

  async obtenerReportePrioridades(query?: PrioridadDinamicaQueryDto) {
    const incidencias = await this.prisma.incidencias.findMany({
      ...incidenciaConEstadoActual,
      orderBy: { fecha_creacion: 'asc' },
    });

    return this.prioridadDinamicaService.generarReporte(incidencias, query);
  }

  async obtenerPrioridadDinamica(id: string, query?: PrioridadDinamicaQueryDto) {
    const incidencia = await this.prisma.incidencias.findUnique({
      where: { id_incidencia: id },
      ...incidenciaConEstadoActual,
    });

    if (!incidencia) throw new NotFoundException('Incidencia no encontrada');

    const calculo = this.prioridadDinamicaService.calcularPrioridadRelativa(incidencia, {
      excluirFinesDeSemana: Boolean(query?.excluir_fines_de_semana),
    });

    return {
      valido: true,
      id_incidencia: incidencia.id_incidencia,
      titulo: incidencia.titulo,
      id_activo: incidencia.id_activo,
      fecha_creacion: incidencia.fecha_creacion,
      ...calculo,
    };
  }

  async exportarIncidencias(query?: ExportarIncidenciasQueryDto) {
    const where: Prisma.IncidenciasWhereInput = {};

    if (query?.id_activo) {
      where.id_activo = query.id_activo;
    }

    if (query?.fecha_inicio || query?.fecha_fin) {
      where.fecha_creacion = {};
      if (query.fecha_inicio) {
        where.fecha_creacion.gte = new Date(query.fecha_inicio);
      }
      if (query.fecha_fin) {
        where.fecha_creacion.lte = new Date(query.fecha_fin);
      }
    }

    const incidencias = await this.prisma.incidencias.findMany({
      where,
      ...incidenciaConEstadoActual,
      orderBy: { fecha_creacion: 'desc' },
    });

    return this.exportarIncidenciasService.exportar(incidencias, query?.formato);
  }

  private toApiEvidencia(
    evidencia: Prisma.EvidenciaGetPayload<{
      include: { tipo_evidencia: true };
    }>,
  ) {
    return {
      id_evidencia: evidencia.id_evidencia,
      id_incidencia: evidencia.id_incidencia,
      id_tipo_evidencia: evidencia.id_tipo_evidencia,
      tipo: evidencia.tipo_evidencia,
      tipo_evidencia: evidencia.tipo_evidencia,
      url_evidencia: evidencia.url_cloudinary,
      url_cloudinary: evidencia.url_cloudinary,
      fecha_creacion: evidencia.fecha_creacion,
    };
  }

  private async resolverActivos(
    authHeader?: string,
  ): Promise<
    Map<string, { nombre: string; codigoQr?: string }>
  > {
    const mapa = new Map<string, { nombre: string; codigoQr?: string }>();
    try {
      if (typeof this.httpService?.get === 'function') {
        const resp = await firstValueFrom(
          this.httpService.get(`${this.activosUrl}/api/v1/activos?limit=50`, {
            timeout: 1500,
            ...(authHeader ? { headers: { Authorization: authHeader } } : {}),
          }),
        );
        const items = resp?.data?.datos || resp?.data;
        if (Array.isArray(items)) {
          for (const item of items) {
            const id = item?.id || item?.id_activo;
            if (id) {
              mapa.set(id, {
                nombre: item.nombre || 'Activo sin nombre',
                codigoQr: item.codigoQr || item.codigo_qr,
              });
              const ed =
                item.id_edificio ||
                item.idEdificio ||
                item.edificio ||
                (item.ubicacion ? this.extraerEdificio(item.ubicacion) : null);
              if (ed) {
                this.edificioPorActivoCache.set(id, String(ed));
              }
            }
          }
        }
      }
    } catch {
      // Continúa a consulta de respaldo en BD compartida si ms-activos no responde o restringe por rol
    }

    if (
      mapa.size === 0 &&
      typeof (this.prisma as any)?.$queryRaw === 'function'
    ) {
      try {
        const rows = await this.prisma.$queryRaw<
          Array<{ id: string; nombre: string; codigo_qr?: string }>
        >(Prisma.sql`SELECT "id", "nombre", "codigo_qr" FROM public."activos" LIMIT 200`);
        if (Array.isArray(rows)) {
          for (const row of rows) {
            if (row?.id) {
              mapa.set(row.id, {
                nombre: row.nombre || 'Activo sin nombre',
                codigoQr: row.codigo_qr,
              });
            }
          }
        }
      } catch {
        // Fallback silencioso si la tabla activos reside en instancia separada
      }
    }

    return mapa;
  }

  private async resolverActivoPuntual(
    idActivo: string,
    mapa: Map<string, { nombre: string; codigoQr?: string }>,
    authHeader?: string,
  ): Promise<void> {
    if (!idActivo) return;
    try {
      if (typeof this.httpService?.get === 'function') {
        const resp = await firstValueFrom(
          this.httpService.get(
            `${this.activosUrl}/api/v1/activos/validar-qr?codigoQr=${encodeURIComponent(idActivo)}`,
            {
              timeout: 1500,
              ...(authHeader ? { headers: { Authorization: authHeader } } : {}),
            },
          ),
        );
        const activo = resp?.data?.activo;
        if (activo) {
          mapa.set(idActivo, {
            nombre: activo.nombre || 'Activo sin nombre',
            codigoQr: activo.codigoQr || activo.codigo_qr,
          });
          const ed =
            activo.id_edificio ||
            activo.idEdificio ||
            activo.edificio ||
            (activo.ubicacion ? this.extraerEdificio(activo.ubicacion) : null);
          if (ed) {
            this.edificioPorActivoCache.set(idActivo, String(ed));
          }
        }
      }
    } catch {
      // Ignorar fallback silencioso
    }
  }

  private async resolverUsuarios(
    authHeader?: string,
  ): Promise<
    Map<string, { nombre: string; apellido?: string; email?: string; rol?: string }>
  > {
    const mapa = new Map<
      string,
      { nombre: string; apellido?: string; email?: string; rol?: string }
    >();
    const poblarDesdeRespuesta = (data: any) => {
      const items = data?.datos || data?.usuarios || data;
      if (!Array.isArray(items)) return;
      for (const item of items) {
        const id = item?.id_usuario || item?.id || item?.userId;
        if (id) {
          const rolResuelto =
            typeof item.rol === 'string'
              ? item.rol
              : item.rol?.nombre_rol || item.rol?.nombre || item.role;
          mapa.set(id, {
            nombre: item.nombre || 'Usuario',
            apellido: item.apellido,
            email: item.email || item.correo,
            rol: rolResuelto ? String(rolResuelto).toUpperCase() : undefined,
          });
        }
      }
    };

    if (typeof this.httpService?.get === 'function') {
      // Intenta primero /auth/usuarios (incluye email + rol para notificaciones a supervisores)
      // y cae a /auth/usuarios/resumen (accesible para cualquier rol autenticado en Trazabilidad/Historial).
      const rutasAuth = [
        `${this.authUrl}/auth/usuarios?limit=50`,
        `${this.authUrl}/auth/usuarios/resumen`,
      ];

      for (const url of rutasAuth) {
        if (mapa.size > 0) break;
        try {
          const resp = await firstValueFrom(
            this.httpService.get(url, {
              timeout: 1500,
              ...(authHeader ? { headers: { Authorization: authHeader } } : {}),
            }),
          );
          poblarDesdeRespuesta(resp?.data);
        } catch {
          // Intentar siguiente ruta o fallback SQL si ms-auth restringe o no responde
        }
      }
    }

    if (
      mapa.size === 0 &&
      typeof (this.prisma as any)?.$queryRaw === 'function'
    ) {
      try {
        const rows = await this.prisma.$queryRaw<
          Array<{
            id_usuario: string;
            nombre: string;
            apellido?: string;
            email?: string;
            nombre_rol?: string;
          }>
        >(
          Prisma.sql`SELECT u."id_usuario", u."nombre", u."apellido", u."email", r."nombre_rol" FROM public."USUARIOS" u LEFT JOIN public."ROLES" r ON r."id_rol" = u."id_rol" LIMIT 200`,
        );
        if (Array.isArray(rows)) {
          for (const row of rows) {
            if (row?.id_usuario) {
              mapa.set(row.id_usuario, {
                nombre: row.nombre || 'Usuario',
                apellido: row.apellido,
                email: row.email,
                rol: row.nombre_rol ? String(row.nombre_rol).toUpperCase() : undefined,
              });
            }
          }
        }
      } catch {
        // Fallback silencioso si la tabla USUARIOS reside en instancia separada
      }
    }

    return mapa;
  }
}