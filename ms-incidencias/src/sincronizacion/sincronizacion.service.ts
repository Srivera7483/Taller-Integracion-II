import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PrioridadIncidencia } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { IncidenciasService } from '../incidencias/incidencias.service';
import type { CrearIncidenciaDto } from '../incidencias/dto/crear-incidencia.dto';
import type { JwtUser } from '../auth/auth.types';
import type { SyncActionDto } from './dto/sync-action.dto';
import {
  ItemResultadoSincronizacion,
  PERMISOS_ACEPTADOS_POR_TIPO_ACCION,
  ResultadoLoteSincronizacion,
  TIPOS_ACCION_VALIDOS,
} from './sincronizacion.types';
import {
  buscarTransicionEstado,
  esEstadoTerminalIncidencia,
  ESTADOS_INCIDENCIA_ID,
  ESTADOS_PROHIBIDOS_EN_PATCH_ESTADO,
  IDS_ESTADOS_OFICIALES,
} from '../incidencias/estados-incidencia.config';
import { sanitizeStringXss } from '../validators/sanitize-xss.pipe';

/**
 * TAL-192: Servicio de sincronización masiva en lote para datos offline.
 *
 * Procesa cada acción del lote de forma aislada (ordenada por timestamp_local,
 * try/catch por ítem y transacción por escritura). El fallo de una acción no
 * revierte las acciones válidas ya aplicadas (Partial Success).
 */
@Injectable()
export class SincronizacionService {
  private readonly logger = new Logger(SincronizacionService.name);
  private readonly idempotenciaTtlMs = 30 * 60 * 1000;
  private readonly idempotenciaMaxEntries = 2000;
  private readonly accionesConfirmadas = new Map<
    string,
    { recurso_id?: string; expiresAt: number }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly incidenciasService: IncidenciasService,
  ) { }

  private obtenerResultadoIdempotente(
    clave: string,
  ): { recurso_id?: string } | null {
    const registro = this.accionesConfirmadas.get(clave);
    if (!registro) return null;
    if (Date.now() > registro.expiresAt) {
      this.accionesConfirmadas.delete(clave);
      return null;
    }
    return { recurso_id: registro.recurso_id };
  }

  private registrarResultadoIdempotente(
    clave: string,
    recurso_id?: string,
  ): void {
    const ahora = Date.now();
    if (this.accionesConfirmadas.size >= this.idempotenciaMaxEntries) {
      for (const [k, v] of this.accionesConfirmadas.entries()) {
        if (ahora > v.expiresAt) {
          this.accionesConfirmadas.delete(k);
        }
      }
      if (this.accionesConfirmadas.size >= this.idempotenciaMaxEntries) {
        const oldestKey = this.accionesConfirmadas.keys().next().value;
        if (oldestKey) this.accionesConfirmadas.delete(oldestKey);
      }
    }
    this.accionesConfirmadas.set(clave, {
      recurso_id,
      expiresAt: ahora + this.idempotenciaTtlMs,
    });
  }

  async procesarLote(
    acciones: SyncActionDto[],
    usuario: JwtUser,
    authHeader?: string,
  ): Promise<ResultadoLoteSincronizacion> {
    const idUsuario = usuario.sub || usuario.userId;
    const emailUsuario = usuario.email;
    const permisosUsuario: string[] = usuario.permissions ?? [];

    if (!idUsuario) {
      throw new BadRequestException('Usuario autenticado inválido');
    }

    // Respetar el orden cronológico en que el cliente registró las acciones offline.
    const accionesOrdenadas = [...acciones].sort(
      (a, b) => Date.parse(a.timestamp_local) - Date.parse(b.timestamp_local),
    );

    const detalle: ItemResultadoSincronizacion[] = [];

    for (const accion of accionesOrdenadas) {
      const resultadoItem: ItemResultadoSincronizacion = {
        id_accion_local: accion.id_accion_local,
        estado: 'ERROR',
      };

      const claveIdempotencia = accion.id_accion_local
        ? `${idUsuario}:${accion.tipo}:${accion.id_accion_local}`
        : null;
      if (claveIdempotencia) {
        const previo = this.obtenerResultadoIdempotente(claveIdempotencia);
        if (previo) {
          resultadoItem.estado = 'OK';
          resultadoItem.recurso_id = previo.recurso_id;
          detalle.push(resultadoItem);
          continue;
        }
      }

      try {
        // 1. Validación de permiso granular PBAC por tipo de acción (TAL-97 / TAL-222).
        const permisosAceptados = PERMISOS_ACEPTADOS_POR_TIPO_ACCION[accion.tipo];
        if (!permisosAceptados || !TIPOS_ACCION_VALIDOS.includes(accion.tipo)) {
          throw new BadRequestException(
            `Tipo de acción no soportado: ${accion.tipo}`,
          );
        }
        const tienePermisoBase = permisosAceptados.some((permiso) =>
          permisosUsuario.includes(permiso),
        );
        if (!tienePermisoBase) {
          throw new ForbiddenException(
            `Permiso insuficiente para ejecutar '${accion.tipo}': se requiere uno de [${permisosAceptados.join(', ')}]`,
          );
        }

        // 2. Ejecución aislada por tipo de acción.
        switch (accion.tipo) {
          case 'crear_incidencia': {
            if (
              accion.payload?.prioridad !== undefined &&
              accion.payload.prioridad !== 'media' &&
              !permisosUsuario.includes('incidencias:clasificar_prioridad')
            ) {
              throw new ForbiddenException(
                'No tienes permiso para establecer la prioridad inicial',
              );
            }

            const recurso_id = await this.ejecutarCrearIncidencia(
              accion,
              idUsuario,
              emailUsuario,
              authHeader,
              permisosUsuario,
            );
            resultadoItem.recurso_id = recurso_id;
            break;
          }
          case 'subir_evidencia': {
            const recurso_id = await this.ejecutarSubirEvidencia(
              accion,
              idUsuario,
              usuario.rol || usuario.role,
            );
            resultadoItem.recurso_id = recurso_id;
            break;
          }

          case 'actualizar_estado': {
            const recurso_id = await this.ejecutarActualizarEstado(
              accion,
              idUsuario,
              usuario.rol || usuario.role,
              permisosUsuario,
              emailUsuario,
              authHeader,
            );
            resultadoItem.recurso_id = recurso_id;
            break;
          }
          default:
            throw new BadRequestException(
              `Tipo de acción no implementado: ${accion.tipo}`,
            );
        }

        resultadoItem.estado = 'OK';
        if (claveIdempotencia) {
          this.registrarResultadoIdempotente(
            claveIdempotencia,
            resultadoItem.recurso_id,
          );
        }
      } catch (error: any) {
        // Fallo aislado: se registra y se continúa con la siguiente acción.
        // NO se hace rollback de las acciones válidas ya persistidas.
        resultadoItem.motivo =
          error?.message ||
          error?.toString() ||
          'Error inesperado al procesar la acción';
        this.logger.warn(
          `[Sincronizacion] Acción ${accion.id_accion_local} (${accion.tipo}) falló: ${resultadoItem.motivo}`,
        );
      }

      detalle.push(resultadoItem);
    }

    const exitosos = detalle.filter((d) => d.estado === 'OK').length;
    const errores = detalle.length - exitosos;
    const statusCode = errores > 0 ? 207 : 200;

    return {
      statusCode,
      message:
        errores > 0
          ? `Lote procesado con errores parciales: ${exitosos} exitosas, ${errores} fallidas.`
          : 'Todas las acciones del lote se procesaron correctamente.',
      resumen: { total: detalle.length, exitosos, errores },
      detalle,
    };
  }

  private async ejecutarCrearIncidencia(
    accion: SyncActionDto,
    idUsuario: string,
    emailUsuario?: string,
    authHeader?: string,
    permisosUsuario: string[] = [],
  ): Promise<string> {
    const payload = accion.payload ?? {};
    const idActivo = payload.id_activo;
    const titulo = payload.titulo;
    const descripcion = payload.descripcion;

    if (!idActivo || typeof idActivo !== 'string') {
      throw new BadRequestException('id_activo es obligatorio en el payload');
    }
    if (!titulo || typeof titulo !== 'string' || !titulo.trim()) {
      throw new BadRequestException('titulo es obligatorio en el payload');
    }
    if (
      !descripcion ||
      typeof descripcion !== 'string' ||
      !descripcion.trim()
    ) {
      throw new BadRequestException('descripcion es obligatorio en el payload');
    }

    const prioridadNormalizada = this.normalizarPrioridad(payload.prioridad);
    const puedeClasificar = permisosUsuario.includes(
      'incidencias:clasificar_prioridad',
    );
    const crearDto: CrearIncidenciaDto = {
      id_activo: idActivo,
      titulo: titulo.trim(),
      descripcion: descripcion.trim(),
      ...(puedeClasificar && prioridadNormalizada
        ? { prioridad: prioridadNormalizada }
        : {}),
    };

    const creada = authHeader
      ? await this.incidenciasService.crear(
        crearDto,
        idUsuario,
        emailUsuario,
        authHeader,
        permisosUsuario,
      )
      : await this.incidenciasService.crear(
        crearDto,
        idUsuario,
        emailUsuario,
        undefined,
        permisosUsuario,
      );
    if (!creada?.id_incidencia) {
      throw new Error(
        'No se obtuvo id_incidencia tras crear la incidencia',
      );
    }
    return creada.id_incidencia;
  }

  private normalizarRol(rol?: string): string {
    return (rol || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toUpperCase();
  }

  private async ejecutarSubirEvidencia(
    accion: SyncActionDto,
    idUsuario: string,
    rolUsuario?: string,
  ): Promise<string> {
    const payload = accion.payload ?? {};
    const idIncidencia = payload.id_incidencia;
    const idTipoEvidencia = payload.id_tipo_evidencia;
    const urlEvidencia = payload.url_evidencia ?? payload.url_cloudinary;

    if (!idIncidencia || typeof idIncidencia !== 'string') {
      throw new BadRequestException(
        'id_incidencia es obligatorio en el payload',
      );
    }
    if (!urlEvidencia || typeof urlEvidencia !== 'string') {
      throw new BadRequestException(
        'url_evidencia es obligatorio en el payload',
      );
    }
    const urlTrimmed = urlEvidencia.trim();
    if (!urlTrimmed.startsWith('https://')) {
      throw new BadRequestException(
        'url_evidencia debe ser una URL HTTPS válida',
      );
    }
    if (!idTipoEvidencia) {
      throw new BadRequestException(
        'id_tipo_evidencia es obligatorio en el payload',
      );
    }

    const evidencia = await this.prisma.$transaction(async (tx) => {
      const incidencia = await tx.incidencias.findUnique({
        where: { id_incidencia: idIncidencia },
      });
      if (!incidencia) {
        throw new NotFoundException('La incidencia referenciada no existe');
      }

      const ultimoHistorial =
        typeof (tx.historialEstados as any)?.findFirst === 'function'
          ? await tx.historialEstados.findFirst({
              where: { id_incidencia: idIncidencia },
              orderBy: [{ fecha_creacion: 'desc' }, { id_historial: 'desc' }],
              select: { id_estado: true },
            })
          : null;
      if (ultimoHistorial?.id_estado === ESTADOS_INCIDENCIA_ID.CERRADA) {
        throw new ConflictException(
          'No se pueden agregar evidencias a una incidencia cerrada.',
        );
      }

      // Únicamente el reportante que creó la incidencia o el técnico asignado en la orden de trabajo vigente pueden añadir evidencias.
      const esReportantePropio =
        Boolean((incidencia as any).id_reportante) &&
        (incidencia as any).id_reportante === idUsuario;
      if (!esReportantePropio) {
        const ultimaOrden = await tx.ordenTrabajo.findFirst({
          where: { id_incidencia: idIncidencia },
          orderBy: [{ fecha_creacion: 'desc' }, { id_orden: 'desc' }],
        });
        if (!ultimaOrden || ultimaOrden.id_tecnico !== idUsuario) {
          throw new ForbiddenException(
            'Acceso denegado: Solo el reportante que creó esta incidencia o el técnico asignado puede añadir evidencias.',
          );
        }
      }

      if (typeof (tx.evidencia as any)?.count === 'function') {
        const totalEvidencias = await tx.evidencia.count({
          where: { id_incidencia: idIncidencia },
        });
        if (totalEvidencias >= 5) {
          throw new BadRequestException(
            'Se alcanzó el límite máximo de 5 evidencias por incidencia',
          );
        }
      }

      const tipoEvidencia = await tx.tipoEvidencia.findUnique({
        where: { id_tipo_evidencia: Number(idTipoEvidencia) },
      });
      if (!tipoEvidencia) {
        throw new NotFoundException(
          'El tipo de evidencia indicado no existe',
        );
      }

      return tx.evidencia.create({
        data: {
          id_incidencia: idIncidencia,
          id_tipo_evidencia: Number(idTipoEvidencia),
          url_cloudinary: urlTrimmed,
        },
      });
    });

    if (!evidencia?.id_evidencia) {
      throw new Error(
        'No se obtuvo id_evidencia tras crear la evidencia',
      );
    }
    return evidencia.id_evidencia;
  }

  private async ejecutarActualizarEstado(
    accion: SyncActionDto,
    idUsuario: string,
    rolUsuario?: string,
    permisosUsuario: string[] = [],
    emailUsuario?: string,
    authHeader?: string,
  ): Promise<string> {
    const payload = accion.payload ?? {};
    const idIncidencia = payload.id_incidencia;
    const idEstado = payload.id_estado;

    if (!idIncidencia || typeof idIncidencia !== 'string') {
      throw new BadRequestException(
        'id_incidencia es obligatorio en el payload',
      );
    }
    if (!idEstado) {
      throw new BadRequestException('id_estado es obligatorio en el payload');
    }

    const efectoPostTx = await this.prisma.$transaction(async (tx) => {
      const incidencia = await tx.incidencias.findUnique({
        where: { id_incidencia: idIncidencia },
      });
      if (!incidencia) {
        throw new NotFoundException('La incidencia referenciada no existe');
      }

      const idEstadoNum = Number(idEstado);
      if (!IDS_ESTADOS_OFICIALES.includes(idEstadoNum)) {
        throw new BadRequestException(
          'Estado no válido: solo se admiten los estados oficiales del 1 al 8.',
        );
      }

      if (ESTADOS_PROHIBIDOS_EN_PATCH_ESTADO.includes(idEstadoNum)) {
        throw new ConflictException(
          'Transición no permitida vía actualizar_estado: los estados 2 (Clasificada) y 3 (Asignada) deben registrarse desde sus flujos dedicados.',
        );
      }

      const estado = await tx.estadoIncidencia.findUnique({
        where: { id_estado: idEstadoNum },
      });
      if (!estado) {
        throw new NotFoundException(
          'El estado de incidencia indicado no existe',
        );
      }

      const comentarioRaw = payload.comentario ?? payload.motivo_rechazo;
      let comentarioLimpio: string | null = null;
      if (comentarioRaw !== undefined && comentarioRaw !== null) {
        if (typeof comentarioRaw !== 'string') {
          throw new BadRequestException(
            'El comentario debe ser una cadena de texto',
          );
        }
        const sanitizado = sanitizeStringXss(comentarioRaw).trim();
        if (!sanitizado) {
          throw new BadRequestException(
            'El comentario no puede contener únicamente espacios en blanco',
          );
        }
        if (sanitizado.length > 500) {
          throw new BadRequestException(
            'El comentario no puede exceder 500 caracteres',
          );
        }
        comentarioLimpio = sanitizado;
      }

      let idEstadoActual: number = ESTADOS_INCIDENCIA_ID.PENDIENTE_REVISION;
      let ultimaOrdenVigente: { id_orden: string; id_tecnico: string } | null = null;

      // TAL-193 / TAL-192 / TAL-221: Validar concurrencia optimista y máquina de 8 estados
      if (typeof tx.historialEstados?.findFirst === 'function') {
        const ultimoHistorial = await tx.historialEstados.findFirst({
          where: { id_incidencia: idIncidencia },
          orderBy: [{ fecha_creacion: 'desc' }, { id_historial: 'desc' }],
          include: { estado: { select: { id_estado: true, nombre_estado: true } } },
        });

        if (ultimoHistorial?.fecha_creacion) {
          const serverMs = new Date(ultimoHistorial.fecha_creacion).getTime();
          const localMs = Date.parse(accion.timestamp_local);
          if (!Number.isNaN(serverMs) && !Number.isNaN(localMs) && serverMs > localMs) {
            throw new ConflictException(
              `Conflicto de concurrencia (409): la incidencia ya fue actualizada en el servidor a '${ultimoHistorial.estado?.nombre_estado ?? ultimoHistorial.id_estado}' el ${new Date(ultimoHistorial.fecha_creacion).toISOString()}, posteriormente a la acción offline (${accion.timestamp_local}).`,
            );
          }
        }

        if (
          esEstadoTerminalIncidencia(
            ultimoHistorial?.id_estado,
            ultimoHistorial?.estado?.nombre_estado,
          )
        ) {
          throw new ConflictException(
            `Conflicto de estado terminal (409): la incidencia ya se encuentra finalizada en '${ultimoHistorial?.estado?.nombre_estado ?? ultimoHistorial?.id_estado}'.`,
          );
        }

        idEstadoActual =
          ultimoHistorial?.id_estado ??
          ESTADOS_INCIDENCIA_ID.PENDIENTE_REVISION;

        const transicion = buscarTransicionEstado(idEstadoActual, idEstadoNum);
        if (!transicion || transicion.via !== 'estado') {
          throw new ConflictException(
            `Transición offline no permitida desde estado ${idEstadoActual} hacia ${idEstadoNum}.`,
          );
        }

        // Validar permiso PBAC exacto y actor permitido por la matriz oficial de 8 estados
        const cumplePermisoTransicion = transicion.permisos_requeridos.every(
          (permiso) => permisosUsuario.includes(permiso),
        );
        const rolNormalizado = this.normalizarRol(rolUsuario);
        const rolProhibido =
          rolNormalizado === 'ADMINISTRADOR' ||
          (Boolean(rolNormalizado) &&
            !transicion.roles_permitidos.includes(rolNormalizado));

        if (!cumplePermisoTransicion || rolProhibido) {
          throw new ForbiddenException(
            `Acceso denegado: la transición ${idEstadoActual} -> ${idEstadoNum} requiere permiso PBAC [${transicion.permisos_requeridos.join(', ')}] y actor autorizado (${transicion.roles_permitidos.join(', ')}).`,
          );
        }

        // Ownership técnico estricto en transiciones ejecutadas por TECNICO
        if (
          transicion.roles_permitidos.includes('TECNICO') &&
          typeof tx.ordenTrabajo?.findFirst === 'function'
        ) {
          ultimaOrdenVigente = await tx.ordenTrabajo.findFirst({
            where: { id_incidencia: idIncidencia },
            orderBy: [{ fecha_creacion: 'desc' }, { id_orden: 'desc' }],
          });
          if (!ultimaOrdenVigente || ultimaOrdenVigente.id_tecnico !== idUsuario) {
            throw new ForbiddenException(
              'Acceso denegado: Solo el técnico asignado a la orden vigente puede ejecutar esta transición offline.',
            );
          }
        }

        if (transicion.requiere_comentario && !comentarioLimpio) {
          throw new BadRequestException(
            `La transición hacia '${estado.nombre_estado}' requiere un comentario obligatorio.`,
          );
        }
      }

      await tx.historialEstados.create({
        data: {
          id_incidencia: idIncidencia,
          id_estado: idEstadoNum,
          id_usuario_cambio: idUsuario,
          comentario: comentarioLimpio,
        },
      });

      // TAL-194: Paridad con el flujo online.
      // La resolución se registra en HISTORIAL_ESTADOS.comentario.
      // Los cambios de estado no sobrescriben el diagnóstico técnico.

      if (typeof (tx.ordenTrabajo as any)?.updateMany === 'function') {
        if (
          idEstadoNum === ESTADOS_INCIDENCIA_ID.RESUELTA ||
          idEstadoNum === ESTADOS_INCIDENCIA_ID.CERRADA
        ) {
          await tx.ordenTrabajo.updateMany({
            where: { id_incidencia: idIncidencia, fecha_cierre: null },
            data: { fecha_cierre: new Date() },
          });
        } else if (
          idEstadoActual === ESTADOS_INCIDENCIA_ID.RESUELTA &&
          idEstadoNum === ESTADOS_INCIDENCIA_ID.EN_REPARACION
        ) {
          const ordenAReabrir =
            ultimaOrdenVigente ??
            (typeof tx.ordenTrabajo?.findFirst === 'function'
              ? await tx.ordenTrabajo.findFirst({
                  where: { id_incidencia: idIncidencia },
                  orderBy: [{ fecha_creacion: 'desc' }, { id_orden: 'desc' }],
                })
              : null);
          if (ordenAReabrir?.id_orden) {
            await tx.ordenTrabajo.updateMany({
              where: { id_orden: ordenAReabrir.id_orden },
              data: { fecha_cierre: null },
            });
          }
        }
      }

      const ordenParaNotificacion = await tx.ordenTrabajo.findFirst({
        where: { id_incidencia: idIncidencia },
        orderBy: [
          { fecha_creacion: 'desc' },
          { id_orden: 'desc' },
        ],
        select: {
          diagnostico_tecnico: true,
        },
      });

      return {
        incidencia: {
          id_incidencia: idIncidencia,
          id_activo: (incidencia as any).id_activo,
          id_reportante: (incidencia as any).id_reportante ?? null,
          titulo: (incidencia as any).titulo ?? 'Incidencia',
          prioridad: (incidencia as any).prioridad ?? null,
          diagnostico_tecnico: ordenParaNotificacion?.diagnostico_tecnico ?? null,
          estado: {
            id_estado: estado.id_estado,
            nombre_estado: estado.nombre_estado,
          },
        },
        idEstadoNuevo: idEstadoNum,
        comentario: comentarioLimpio,
      };
    });

    // TAL-185: Emitir eventos WebSocket, RabbitMQ y correo idénticos al flujo online
    if (
      typeof (this.incidenciasService as any)?.emitirEfectosCambioEstado ===
      'function'
    ) {
      await this.incidenciasService.emitirEfectosCambioEstado({
        incidencia: efectoPostTx.incidencia,
        idEstadoNuevo: efectoPostTx.idEstadoNuevo,
        usuarioId: idUsuario,
        emailUsuario,
        authHeader,
        comentario: efectoPostTx.comentario,
      });
    }

    return idIncidencia;
  }

  private normalizarPrioridad(valor: unknown): PrioridadIncidencia | undefined {
    if (valor === undefined || valor === null || valor === '') {
      return undefined;
    }
    const v = String(valor)
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    switch (v) {
      case 'baja':
        return PrioridadIncidencia.baja;
      case 'media':
        return PrioridadIncidencia.media;
      case 'alta':
        return PrioridadIncidencia.alta;
      case 'critica':
        return PrioridadIncidencia.critica;
      default:
        throw new BadRequestException(
          'prioridad debe ser una de: baja, media, alta o critica',
        );
    }
  }
}
