import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { AsignarOrdenDto } from './dto/asignar-orden.dto';
import { FiltrarOrdenesDto } from './dto/filtrar-ordenes.dto';
import { sanitizeStringXss } from '../validators/sanitize-xss.pipe';
import {
  IncidenciasGateway,
  IncidenciaActualizadaPayload,
} from '../websockets/incidencias.gateway';
import { RabbitmqProducerService } from '../rabbitmq/rabbitmq-producer.service';
import {
  esEstadoSinAsignacionPermitida,
  ESTADOS_INCIDENCIA_ID,
} from '../incidencias/estados-incidencia.config';

@Injectable()
export class OrdenesTrabajoService {
  private readonly logger = new Logger(OrdenesTrabajoService.name);
  private readonly activosUrl =
    process.env.MS_ACTIVOS_URL ?? 'http://localhost:3003';
  private readonly edificioPorActivoCache = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly incidenciasGateway?: IncidenciasGateway,
    private readonly rabbitmqProducer?: RabbitmqProducerService,
    private readonly httpService?: HttpService,
  ) { }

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
      // Fallback silencioso
    }

    return null;
  }

  private extraerEdificio(ubicacion: string): string | null {
    if (!ubicacion) return null;
    const match = ubicacion.match(/(?:Edificio\s+([A-Za-z0-9_-]+))/i);
    return match ? match[1] : ubicacion.split('-')[0].trim();
  }

  /**
   * Valida contra ms-auth que el técnico exista en BD, esté activo y posea rol TECNICO.
   */
  private async validarTecnicoEnAuth(
    idTecnico: string,
    authHeader?: string,
  ): Promise<{ email?: string; nombre?: string }> {
    const baseUrls = Array.from(
      new Set(
        [
          process.env.MS_AUTH_URL,
          process.env.AUTH_SERVICE_URL,
          'http://localhost:3001',
          'http://ms-auth:3001',
        ]
          .filter((u): u is string => Boolean(u))
          .map((u) => u.replace(/\/$/, '')),
      ),
    );

    let usuarios: any[] | null = null;
    let tecnico: any = null;

    for (const baseUrl of baseUrls) {
      const endpoints = [
        `${baseUrl}/auth/usuarios?rol=TECNICO&limit=50`,
        `${baseUrl}/usuarios?rol=TECNICO&limit=50`,
        `${baseUrl}/auth/usuarios?limit=50`,
        `${baseUrl}/auth/usuarios`,
        `${baseUrl}/usuarios?limit=50`,
        `${baseUrl}/usuarios`,
      ];

      for (const url of endpoints) {
        try {
          const res = await fetch(url, {
            signal: AbortSignal.timeout(2000),
            headers: {
              Accept: 'application/json',
              ...(authHeader ? { Authorization: authHeader } : {}),
            },
          });
          if (!res.ok) continue;
          const json = await res.json();
          const lista = json?.datos || json?.data || json?.usuarios || json;
          if (Array.isArray(lista)) {
            usuarios = lista;
            tecnico = lista.find((u) => (u.id_usuario || u.id) === idTecnico) || null;
            const totalPages = Number(json?.totalPages) || 1;
            if (!tecnico && totalPages > 1 && url.includes('limit=50')) {
              for (let pagina = 2; pagina <= Math.min(totalPages, 20); pagina += 1) {
                const pageUrl = `${url}&page=${pagina}`;
                const pageRes = await fetch(pageUrl, {
                  signal: AbortSignal.timeout(2000),
                  headers: {
                    Accept: 'application/json',
                    ...(authHeader ? { Authorization: authHeader } : {}),
                  },
                });
                if (!pageRes.ok) break;
                const pageJson = await pageRes.json();
                const pageLista =
                  pageJson?.datos || pageJson?.data || pageJson?.usuarios || pageJson;
                if (Array.isArray(pageLista)) {
                  usuarios = [...usuarios, ...pageLista];
                  tecnico =
                    pageLista.find((u) => (u.id_usuario || u.id) === idTecnico) || null;
                  if (tecnico) break;
                }
              }
            }
            break;
          }
        } catch {
          // Intentar siguiente endpoint o host
        }
      }

      if (usuarios) break;
    }

    if (!usuarios) {
      throw new BadRequestException(
        'No fue posible verificar la validez del técnico con el servicio de autenticación.',
      );
    }

    if (!tecnico) {
      tecnico = usuarios.find((u) => (u.id_usuario || u.id) === idTecnico);
    }
    if (!tecnico) {
      throw new NotFoundException(
        'El técnico seleccionado no existe en la base de datos.',
      );
    }

    if (tecnico.activo === false) {
      throw new BadRequestException(
        'No se puede asignar una orden a un técnico inactivo.',
      );
    }

    const rolNormalizado = JSON.stringify(
      tecnico.rol || tecnico.roles || tecnico.nombre_rol || '',
    )
      .toUpperCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    if (!rolNormalizado.includes('TECNICO')) {
      throw new BadRequestException(
        'El usuario seleccionado no posee el rol de Técnico habilitado para órdenes de trabajo.',
      );
    }

    const emailRaw = tecnico.email || tecnico.correo;
    const email =
      typeof emailRaw === 'string' && emailRaw.trim()
        ? emailRaw.trim()
        : undefined;
    const nombre =
      [tecnico.nombre, tecnico.apellido].filter(Boolean).join(' ').trim() ||
      undefined;

    return { email, nombre };
  }

  async asignarOrden(
    dto: AsignarOrdenDto,
    usuarioCambioId: string,
    authHeader?: string,
  ) {
    if (!dto.id_incidencia || typeof dto.id_incidencia !== 'string') {
      throw new BadRequestException('El ID de la incidencia es obligatorio');
    }

    if (!dto.id_tecnico || typeof dto.id_tecnico !== 'string') {
      throw new BadRequestException('El ID del técnico es obligatorio');
    }

    const infoTecnico = await this.validarTecnicoEnAuth(
      dto.id_tecnico,
      authHeader,
    );

    let idActivoIncidencia: string | null = null;
    let tituloIncidencia: string | undefined;
    let prioridadIncidencia: string | null = null;
    let idReportanteIncidencia: string | null = null;

    const resultadoOrden = await this.prisma.$transaction(async (transaction) => {
      const incidencia = await transaction.incidencias.findUnique({
        where: { id_incidencia: dto.id_incidencia },
        include: {
          historial_estados: {
            orderBy: [{ fecha_creacion: 'desc' }, { id_historial: 'desc' }],
            take: 1,
            include: {
              estado: { select: { id_estado: true, nombre_estado: true } },
            },
          },
          ordenes_trabajo: {
            orderBy: [{ fecha_creacion: 'desc' }, { id_orden: 'desc' }],
            take: 1,
          },
        },
      });

      if (!incidencia) {
        throw new NotFoundException('Incidencia no encontrada');
      }

      idActivoIncidencia = incidencia.id_activo ?? null;
      tituloIncidencia = incidencia.titulo || undefined;
      prioridadIncidencia = incidencia.prioridad ?? null;
      idReportanteIncidencia = incidencia.id_reportante ?? null;

      const historialActual = incidencia.historial_estados?.[0] || null;
      const estadoActualObj = historialActual?.estado || null;
      const nombreEstadoActual =
        estadoActualObj?.nombre_estado || 'Pendiente de revisión';

      if (
        esEstadoSinAsignacionPermitida(
          estadoActualObj?.id_estado,
          nombreEstadoActual,
        )
      ) {
        throw new BadRequestException(
          `No se puede asignar o reasignar una incidencia en estado "${estadoActualObj?.nombre_estado}".`,
        );
      }

      const ordenAnterior = incidencia.ordenes_trabajo?.[0] || null;

      if (dto.fecha_referencia) {
        const ultimaActualizacion =
          historialActual?.fecha_creacion ??
          ordenAnterior?.fecha_creacion ??
          incidencia.fecha_creacion;
        const refMs = Date.parse(dto.fecha_referencia);
        const serverMs = ultimaActualizacion
          ? new Date(ultimaActualizacion).getTime()
          : Number.NaN;
        if (!Number.isNaN(refMs) && !Number.isNaN(serverMs) && serverMs > refMs) {
          throw new ConflictException({
            statusCode: 409,
            error: 'Conflict',
            codigo: 'CONFLICTO_CONCURRENCIA',
            message:
              'Conflicto de concurrencia: la incidencia o su asignación fue modificada en el servidor con posterioridad a la copia local.',
            estado_servidor: {
              id_incidencia: dto.id_incidencia,
              estado_actual: nombreEstadoActual,
              id_tecnico_actual: ordenAnterior?.id_tecnico ?? null,
              ultima_actualizacion: new Date(serverMs).toISOString(),
            },
          });
        }
      }

      if (ordenAnterior && ordenAnterior.id_tecnico === dto.id_tecnico) {
        throw new BadRequestException(
          'La incidencia ya se encuentra asignada actualmente a este mismo técnico.',
        );
      }

      const textoInicial = dto.diagnostico_tecnico ?? dto.instrucciones ?? null;
      const diagnosticoSanitizado = textoInicial
        ? sanitizeStringXss(textoInicial).trim()
        : null;

      // 1. Insertar nueva Orden de Trabajo (preserva las anteriores como historial auditable)
      const nuevaOrden = await transaction.ordenTrabajo.create({
        data: {
          id_incidencia: dto.id_incidencia,
          id_tecnico: dto.id_tecnico,
          diagnostico_tecnico: diagnosticoSanitizado,
        },
      });

      // 2. Buscar estado "Asignada" en el catálogo EstadoIncidencia
      const estadosCatalogo = await transaction.estadoIncidencia.findMany({
        orderBy: { id_estado: 'asc' },
      });
      const estadoAsignada =
        estadosCatalogo.find((estadoCatalogo) => {
          const nombreNormalizado = estadoCatalogo.nombre_estado
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
          return nombreNormalizado === 'asignada';
        }) ||
        estadosCatalogo.find(
          (estadoCatalogo) =>
            estadoCatalogo.id_estado === ESTADOS_INCIDENCIA_ID.ASIGNADA,
        );

      const idEstadoDestino =
        estadoAsignada?.id_estado ?? historialActual?.id_estado;

      // 3. Registrar trazabilidad de asignación / reasignación en HISTORIAL_ESTADOS
      if (idEstadoDestino) {
        let comentarioHistorial: string | null = null;
        if (dto.comentario !== undefined && dto.comentario !== null) {
          if (typeof dto.comentario !== 'string') {
            throw new BadRequestException('El comentario debe ser una cadena de texto');
          }
          const comentarioSanitizado = sanitizeStringXss(dto.comentario).trim();
          if (!comentarioSanitizado) {
            throw new BadRequestException(
              'El comentario no puede contener únicamente espacios en blanco',
            );
          }
          if (comentarioSanitizado.length > 500) {
            throw new BadRequestException(
              'El comentario no puede exceder 500 caracteres',
            );
          }
          comentarioHistorial = comentarioSanitizado;
        }

        await transaction.historialEstados.create({
          data: {
            id_incidencia: dto.id_incidencia,
            id_estado: idEstadoDestino,
            id_usuario_cambio: usuarioCambioId,
            ...(comentarioHistorial !== null
              ? { comentario: comentarioHistorial }
              : {}),
          },
        });
      }

      return {
        ...nuevaOrden,
        es_reasignacion: Boolean(ordenAnterior),
        tecnico_anterior_id: ordenAnterior?.id_tecnico || null,
        estado_incidencia:
          estadoAsignada?.nombre_estado ||
          estadoActualObj?.nombre_estado ||
          'Asignada',
      };
    });

    // Emisión en tiempo real vía WebSocket y Broker RabbitMQ (TAL-185 / TAL-11)
    const idEdificio = await this.obtenerEdificioDeActivo(
      idActivoIncidencia,
      authHeader,
    );

    const payloadWs: IncidenciaActualizadaPayload = {
      id_incidencia: dto.id_incidencia,
      id_orden: (resultadoOrden as any)?.id_orden || null,
      ...(idActivoIncidencia ? { id_activo: idActivoIncidencia } : {}),
      ...(idReportanteIncidencia ? { id_reportante: idReportanteIncidencia } : {}),
      ...(prioridadIncidencia ? { prioridad: prioridadIncidencia } : {}),
      titulo: tituloIncidencia,
      nuevo_estado: 'ASIGNADA',
      id_tecnico: dto.id_tecnico,
      ...(infoTecnico.email ? { email_tecnico: infoTecnico.email } : {}),
      usuario_responsable: dto.id_tecnico,
      nombre_tecnico: infoTecnico.nombre,
      es_reasignacion: Boolean(resultadoOrden.es_reasignacion),
      tecnico_anterior_id: resultadoOrden.tecnico_anterior_id ?? undefined,
      accion: resultadoOrden.es_reasignacion ? 'REASIGNACION' : 'ASIGNACION',
      id_edificio: idEdificio,
      timestamp: new Date().toISOString(),
      tipo_evento: 'ASIGNACION_ORDEN',
    };

    if (this.incidenciasGateway) {
      this.incidenciasGateway.emitirIncidenciaActualizada(payloadWs, idEdificio);
    }

    if (this.rabbitmqProducer) {
      this.rabbitmqProducer
        .emitirIncidenciaActualizada({
          evento: 'ORDEN_TRABAJO_ASIGNADA',
          ...payloadWs,
          ...(tituloIncidencia ? { titulo: tituloIncidencia } : {}),
          ...(infoTecnico.email
            ? { emailTecnico: infoTecnico.email, email: infoTecnico.email }
            : {}),
          ...(infoTecnico.nombre ? { tecnico: infoTecnico.nombre } : {}),
          ...((resultadoOrden as any)?.diagnostico_tecnico
            ? { diagnostico_tecnico: (resultadoOrden as any).diagnostico_tecnico }
            : {}),
        })
        .catch((err) => {
          this.logger.error(
            `[RABBITMQ] Error no controlado al emitir asignacion de orden: ${err}`,
          );
        });
    }

    return resultadoOrden;
  }

  async listarTodas(filtros?: FiltrarOrdenesDto) {
    const page = Math.max(1, Number(filtros?.page) || 1);
    const limit = Math.max(1, Math.min(50, Number(filtros?.limit) || 10));
    const skip = (page - 1) * limit;
    const orden = filtros?.orden?.toLowerCase() === 'asc' ? 'asc' : 'desc';

    const where: {
      id_incidencia?: string;
      id_tecnico?: string;
      fecha_creacion?: { gte?: Date; lte?: Date };
    } = {};

    if (filtros?.id_incidencia) {
      where.id_incidencia = filtros.id_incidencia;
    }
    if (filtros?.id_tecnico) {
      where.id_tecnico = filtros.id_tecnico;
    }
    if (filtros?.fechaDesde || filtros?.fechaHasta) {
      where.fecha_creacion = {};
      if (filtros.fechaDesde) {
        where.fecha_creacion.gte = new Date(filtros.fechaDesde);
      }
      if (filtros.fechaHasta) {
        where.fecha_creacion.lte = new Date(filtros.fechaHasta);
      }
    }

    const tieneFiltros = Object.keys(where).length > 0;

    const [total, ordenes] = await Promise.all([
      tieneFiltros
        ? this.prisma.ordenTrabajo.count({ where })
        : this.prisma.ordenTrabajo.count(),
      this.prisma.ordenTrabajo.findMany({
        ...(tieneFiltros ? { where } : {}),
        include: {
          incidencia: {
            include: {
              evidencias: true,
              historial_estados: {
                orderBy: [{ fecha_creacion: 'desc' }, { id_historial: 'desc' }],
                take: 1,
                include: {
                  estado: { select: { id_estado: true, nombre_estado: true } },
                },
              },
            },
          },
        },
        orderBy: [{ fecha_creacion: orden }, { id_orden: orden }],
        skip,
        take: limit,
      }),
    ]);

    return {
      total,
      totalItems: total,
      page,
      currentPage: page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
      data: ordenes,
      datos: ordenes,
    };
  }

  async listarPorTecnico(idTecnico: string, filtros?: FiltrarOrdenesDto) {
    if (!idTecnico || typeof idTecnico !== 'string') {
      throw new BadRequestException('El ID del técnico es obligatorio');
    }

    const page = Math.max(1, Number(filtros?.page) || 1);
    const limit = Math.max(1, Math.min(50, Number(filtros?.limit) || 10));
    const skip = (page - 1) * limit;
    const orden = filtros?.orden?.toLowerCase() === 'asc' ? 'asc' : 'desc';

    const where: {
      id_tecnico: string;
      fecha_creacion?: { gte?: Date; lte?: Date };
    } = {
      id_tecnico: idTecnico,
    };

    if (filtros?.fechaDesde || filtros?.fechaHasta) {
      where.fecha_creacion = {};
      if (filtros.fechaDesde) {
        where.fecha_creacion.gte = new Date(filtros.fechaDesde);
      }
      if (filtros.fechaHasta) {
        where.fecha_creacion.lte = new Date(filtros.fechaHasta);
      }
    }

    const ordenes = await this.prisma.ordenTrabajo.findMany({
      where,
      include: {
        incidencia: {
          include: {
            evidencias: true,
            historial_estados: {
              orderBy: [{ fecha_creacion: 'desc' }, { id_historial: 'desc' }],
              take: 1,
              include: {
                estado: { select: { id_estado: true, nombre_estado: true } },
              },
            },
            ordenes_trabajo: {
              orderBy: [{ fecha_creacion: 'desc' }, { id_orden: 'desc' }],
              take: 1,
            },
          },
        },
      },
      orderBy: [{ fecha_creacion: orden }, { id_orden: orden }],
    });

    // Conservar solo órdenes vigentes donde este técnico sigue siendo el último asignado
    const ordenesVigentes = ordenes.filter((ot) => {
      const ultimaOt = ot.incidencia?.ordenes_trabajo?.[0];
      return !ultimaOt || ultimaOt.id_orden === ot.id_orden;
    });

    const total = ordenesVigentes.length;
    const paginadas = ordenesVigentes.slice(skip, skip + limit);

    return {
      total,
      totalItems: total,
      page,
      currentPage: page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
      data: paginadas,
    };
  }

  async obtenerPorId(idOrden: string) {
    const orden = await this.prisma.ordenTrabajo.findUnique({
      where: { id_orden: idOrden },
      include: {
        incidencia: {
          include: {
            evidencias: {
              include: {
                tipo_evidencia: {
                  select: { id_tipo_evidencia: true, nombre_tipo: true },
                },
              },
              orderBy: [{ fecha_creacion: 'asc' }, { id_evidencia: 'asc' }],
            },
            historial_estados: {
              orderBy: [{ fecha_creacion: 'desc' }, { id_historial: 'desc' }],
              take: 1,
              include: {
                estado: { select: { id_estado: true, nombre_estado: true } },
              },
            },
          },
        },
      },
    });

    if (!orden) {
      throw new NotFoundException('Orden de trabajo no encontrada');
    }

    if (orden.incidencia && Array.isArray(orden.incidencia.evidencias)) {
      return {
        ...orden,
        incidencia: {
          ...orden.incidencia,
          evidencias: orden.incidencia.evidencias.map((ev: any) => ({
            id_evidencia: ev.id_evidencia,
            id_incidencia: ev.id_incidencia,
            id_tipo_evidencia: ev.id_tipo_evidencia,
            tipo: ev.tipo_evidencia ?? null,
            url_evidencia: ev.url_cloudinary,
            url_cloudinary: ev.url_cloudinary,
            fecha_creacion: ev.fecha_creacion,
          })),
        },
      };
    }

    return orden;
  }

  async actualizarDiagnostico(
    idOrden: string,
    diagnostico_tecnico: string,
    idTecnicoPeticion: string,
    rolUsuario?: string,
    fechaReferencia?: string,
    diagnosticoEsperado?: string,
  ) {
    const ejecutarEnTransaccion = async (tx: any) => {
      const ordenRepo =
        typeof tx.ordenTrabajo?.findUnique === 'function'
          ? tx.ordenTrabajo
          : this.prisma.ordenTrabajo;
      const orden = await ordenRepo.findUnique({
        where: { id_orden: idOrden },
        include: {
          incidencia: {
            include: {
              historial_estados: {
                orderBy: [{ fecha_creacion: 'desc' }, { id_historial: 'desc' }],
                take: 1,
                include: {
                  estado: { select: { id_estado: true, nombre_estado: true } },
                },
              },
              ordenes_trabajo: {
                orderBy: [{ fecha_creacion: 'desc' }, { id_orden: 'desc' }],
                take: 1,
              },
            },
          },
        },
      });

      if (!orden) {
        throw new NotFoundException('Orden de trabajo no encontrada');
      }

      const ultimaOrdenVigente = orden.incidencia?.ordenes_trabajo?.[0];
      if (ultimaOrdenVigente && ultimaOrdenVigente.id_orden !== orden.id_orden) {
        throw new ForbiddenException(
          'Acceso denegado: Esta orden de trabajo fue reasignada a otro técnico.',
        );
      }

      if (orden.id_tecnico !== idTecnicoPeticion) {
        throw new ForbiddenException(
          'Acceso denegado: Solo el técnico actualmente asignado puede registrar el diagnóstico o resolución.',
        );
      }

      // TAL-193: Control de concurrencia optimista sin alterar el MER oficial
      const ultimoHistorial = orden.incidencia?.historial_estados?.[0];
      const estadoActual = ultimoHistorial?.estado?.nombre_estado ?? null;
      const ultimaActualizacion =
        orden.fecha_cierre ??
        ultimoHistorial?.fecha_creacion ??
        orden.fecha_creacion ??
        null;

      const estadoServidor = {
        id_orden: orden.id_orden,
        id_incidencia: orden.id_incidencia,
        estado_actual: estadoActual,
        diagnostico_tecnico: orden.diagnostico_tecnico ?? null,
        fecha_cierre: orden.fecha_cierre ?? null,
        ultima_actualizacion: ultimaActualizacion,
      };

      const estaEnEstadoTerminal = esEstadoSinAsignacionPermitida(
        ultimoHistorial?.estado?.id_estado,
        estadoActual,
      );

      if (orden.fecha_cierre || estaEnEstadoTerminal) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          codigo: 'CONFLICTO_CONCURRENCIA',
          message:
            'Conflicto de concurrencia: la orden de trabajo o su incidencia ya fue cerrada en el servidor.',
          estado_servidor: estadoServidor,
        });
      }

      if (fechaReferencia && ultimaActualizacion) {
        const refMs = Date.parse(fechaReferencia);
        const serverMs = new Date(ultimaActualizacion).getTime();
        if (!Number.isNaN(refMs) && !Number.isNaN(serverMs) && serverMs > refMs) {
          throw new ConflictException({
            statusCode: 409,
            error: 'Conflict',
            codigo: 'CONFLICTO_CONCURRENCIA',
            message:
              'Conflicto de concurrencia: la orden fue modificada en el servidor con posterioridad a la copia local del cliente.',
            estado_servidor: estadoServidor,
          });
        }
      }

      if (diagnosticoEsperado !== undefined) {
        const actualNorm = (orden.diagnostico_tecnico ?? '').trim();
        const esperadoNorm = sanitizeStringXss(diagnosticoEsperado).trim();
        if (actualNorm !== esperadoNorm) {
          throw new ConflictException({
            statusCode: 409,
            error: 'Conflict',
            codigo: 'CONFLICTO_CONCURRENCIA',
            message:
              'Conflicto de concurrencia: el diagnóstico técnico fue modificado por otro usuario antes de guardar.',
            estado_servidor: estadoServidor,
          });
        }
      }

      const diagnosticoSanitizado = sanitizeStringXss(diagnostico_tecnico).trim();
      const diagnosticoPrevioExacto = orden.diagnostico_tecnico ?? null;
      const diagnosticoCambio =
        (diagnosticoPrevioExacto ?? '').trim() !== diagnosticoSanitizado;

      // TAL-193 (CA2 / CA3): Escritura atómica Compare-And-Swap en PostgreSQL.
      // La condición sobre diagnostico_tecnico + fecha_cierre IS NULL + id_tecnico
      // se re-evalúa atómicamente bajo row lock; si otra petición concurrente modificó
      // el diagnóstico entre la lectura y la escritura, count === 0 y se rechaza con 409.
      let ordenActualizada: any;
      if (typeof ordenRepo?.updateMany === 'function') {
        const resultadoCas = await ordenRepo.updateMany({
          where: {
            id_orden: idOrden,
            id_tecnico: idTecnicoPeticion,
            fecha_cierre: null,
            diagnostico_tecnico: diagnosticoPrevioExacto,
          },
          data: { diagnostico_tecnico: diagnosticoSanitizado },
        });

        if (resultadoCas.count === 0) {
          const ordenFresca = await ordenRepo.findUnique({
            where: { id_orden: idOrden },
          });
          throw new ConflictException({
            statusCode: 409,
            error: 'Conflict',
            codigo: 'CONFLICTO_CONCURRENCIA',
            message:
              'Conflicto de concurrencia: el diagnóstico técnico o el estado de la orden fue modificado simultáneamente por otra petición.',
            estado_servidor: {
              ...estadoServidor,
              diagnostico_tecnico:
                ordenFresca?.diagnostico_tecnico ?? estadoServidor.diagnostico_tecnico,
              fecha_cierre: ordenFresca?.fecha_cierre ?? estadoServidor.fecha_cierre,
            },
          });
        }

        ordenActualizada = (await ordenRepo.findUnique({
          where: { id_orden: idOrden },
        })) ?? {
          ...orden,
          diagnostico_tecnico: diagnosticoSanitizado,
        };
      } else {
        ordenActualizada = await ordenRepo.update({
          where: { id_orden: idOrden },
          data: { diagnostico_tecnico: diagnosticoSanitizado },
        });
      }

      // Automatización 3 -> 4: al registrar diagnóstico desde estado Asignada (3), se registra En diagnóstico (4).
      const estaEnEstadoAsignada =
        ultimoHistorial?.estado?.id_estado === ESTADOS_INCIDENCIA_ID.ASIGNADA ||
        (estadoActual ?? '').trim().toLowerCase() === 'asignada';

      if (
        estaEnEstadoAsignada &&
        typeof tx.estadoIncidencia?.findUnique === 'function' &&
        typeof tx.historialEstados?.create === 'function'
      ) {
        const estadoEnDiagnostico = await tx.estadoIncidencia.findUnique({
          where: { id_estado: ESTADOS_INCIDENCIA_ID.EN_DIAGNOSTICO },
        });
        if (estadoEnDiagnostico) {
          await tx.historialEstados.create({
            data: {
              id_incidencia: orden.id_incidencia,
              id_estado: estadoEnDiagnostico.id_estado,
              id_usuario_cambio: idTecnicoPeticion,
              comentario: diagnosticoSanitizado,
            },
          });
        }
      } else if (
        diagnosticoCambio &&
        ultimoHistorial?.estado?.id_estado &&
        typeof tx.historialEstados?.create === 'function'
      ) {
        // TAL-193: Registrar marca temporal auditable en HISTORIAL_ESTADOS al modificar diagnóstico
        // en estados activos (4/5) para avanzar ultima_actualizacion y detectar escrituras concurrentes.
        await tx.historialEstados.create({
          data: {
            id_incidencia: orden.id_incidencia,
            id_estado: ultimoHistorial.estado.id_estado,
            id_usuario_cambio: idTecnicoPeticion,
            comentario: diagnosticoSanitizado.slice(0, 500),
          },
        });
      }

      return ordenActualizada;
    };

    if (typeof (this.prisma as any)?.$transaction === 'function') {
      return this.prisma.$transaction((tx) => ejecutarEnTransaccion(tx));
    }
    return ejecutarEnTransaccion(this.prisma);
  }

  async registrarDiagnostico(
    dto: AsignarOrdenDto,
    idUsuario: string,
    rolUsuario?: string,
  ) {
    if (!dto.id_incidencia) {
      throw new BadRequestException('El ID de la incidencia es obligatorio');
    }

    if (!dto.diagnostico_tecnico?.trim()) {
      throw new BadRequestException('El diagnóstico es obligatorio');
    }

    const idTecnico = idUsuario;

    if (!idTecnico) {
      throw new BadRequestException('El ID del técnico es obligatorio');
    }

    const diagnosticoSanitizado =
      sanitizeStringXss(dto.diagnostico_tecnico).trim();

    return this.prisma.$transaction(async (transaction) => {
      const incidencia = await transaction.incidencias.findUnique({
        where: { id_incidencia: dto.id_incidencia },
        select: {
          id_incidencia: true,
          historial_estados: {
            orderBy: [{ fecha_creacion: 'desc' }, { id_historial: 'desc' }],
            take: 1,
            include: {
              estado: { select: { id_estado: true, nombre_estado: true } },
            },
          },
        },
      });

      if (!incidencia) {
        throw new NotFoundException('Incidencia no encontrada');
      }

      const ordenExistente = await transaction.ordenTrabajo.findFirst({
        where: { id_incidencia: dto.id_incidencia },
        orderBy: [{ fecha_creacion: 'desc' }, { id_orden: 'desc' }],
      });

      if (ordenExistente) {
        if (ordenExistente.id_tecnico !== idUsuario) {
          throw new ForbiddenException(
            'Acceso denegado: Solo el técnico asignado puede registrar o modificar el diagnóstico de esta orden.',
          );
        }

        const ultimoHistorial = (incidencia as any).historial_estados?.[0];
        const estadoActual = ultimoHistorial?.estado?.nombre_estado ?? null;
        const ultimaActualizacion =
          ordenExistente.fecha_cierre ??
          ultimoHistorial?.fecha_creacion ??
          ordenExistente.fecha_creacion ??
          null;
        const estadoServidor = {
          id_orden: ordenExistente.id_orden,
          id_incidencia: ordenExistente.id_incidencia,
          estado_actual: estadoActual,
          diagnostico_tecnico: ordenExistente.diagnostico_tecnico ?? null,
          fecha_cierre: ordenExistente.fecha_cierre ?? null,
          ultima_actualizacion: ultimaActualizacion,
        };

        if (
          ordenExistente.fecha_cierre ||
          esEstadoSinAsignacionPermitida(
            ultimoHistorial?.estado?.id_estado,
            estadoActual,
          )
        ) {
          throw new ConflictException({
            statusCode: 409,
            error: 'Conflict',
            codigo: 'CONFLICTO_CONCURRENCIA',
            message:
              'Conflicto de concurrencia: la orden de trabajo o su incidencia ya fue cerrada en el servidor.',
            estado_servidor: estadoServidor,
          });
        }

        if (dto.fecha_referencia && ultimaActualizacion) {
          const refMs = Date.parse(dto.fecha_referencia);
          const serverMs = new Date(ultimaActualizacion).getTime();
          if (!Number.isNaN(refMs) && !Number.isNaN(serverMs) && serverMs > refMs) {
            throw new ConflictException({
              statusCode: 409,
              error: 'Conflict',
              codigo: 'CONFLICTO_CONCURRENCIA',
              message:
                'Conflicto de concurrencia: la orden fue modificada en el servidor con posterioridad a la copia local del cliente.',
              estado_servidor: estadoServidor,
            });
          }
        }

        if (dto.diagnostico_esperado !== undefined) {
          const actualNorm = (ordenExistente.diagnostico_tecnico ?? '').trim();
          const esperadoNorm = sanitizeStringXss(dto.diagnostico_esperado).trim();
          if (actualNorm !== esperadoNorm) {
            throw new ConflictException({
              statusCode: 409,
              error: 'Conflict',
              codigo: 'CONFLICTO_CONCURRENCIA',
              message:
                'Conflicto de concurrencia: el diagnóstico técnico fue modificado por otro usuario antes de guardar.',
              estado_servidor: estadoServidor,
            });
          }
        }

        const diagnosticoPrevioExacto = ordenExistente.diagnostico_tecnico ?? null;

        // TAL-193 (CA2 / CA3): Escritura atómica Compare-And-Swap eliminando TOCTOU
        let ordenActualizada: any;
        if (typeof (transaction.ordenTrabajo as any)?.updateMany === 'function') {
          const resultadoCas = await transaction.ordenTrabajo.updateMany({
            where: {
              id_orden: ordenExistente.id_orden,
              id_tecnico: idUsuario,
              fecha_cierre: null,
              diagnostico_tecnico: diagnosticoPrevioExacto,
            },
            data: { diagnostico_tecnico: diagnosticoSanitizado },
          });

          if (resultadoCas.count === 0) {
            const ordenFresca =
              typeof (transaction.ordenTrabajo as any)?.findUnique === 'function'
                ? await transaction.ordenTrabajo.findUnique({
                    where: { id_orden: ordenExistente.id_orden },
                  })
                : null;
            throw new ConflictException({
              statusCode: 409,
              error: 'Conflict',
              codigo: 'CONFLICTO_CONCURRENCIA',
              message:
                'Conflicto de concurrencia: el diagnóstico técnico o el estado de la orden fue modificado simultáneamente por otra petición.',
              estado_servidor: {
                ...estadoServidor,
                diagnostico_tecnico:
                  ordenFresca?.diagnostico_tecnico ?? estadoServidor.diagnostico_tecnico,
                fecha_cierre: ordenFresca?.fecha_cierre ?? estadoServidor.fecha_cierre,
              },
            });
          }

          ordenActualizada =
            typeof (transaction.ordenTrabajo as any)?.findUnique === 'function'
              ? (await transaction.ordenTrabajo.findUnique({
                  where: { id_orden: ordenExistente.id_orden },
                })) ?? {
                  ...ordenExistente,
                  diagnostico_tecnico: diagnosticoSanitizado,
                }
              : {
                  ...ordenExistente,
                  diagnostico_tecnico: diagnosticoSanitizado,
                };
        } else {
          ordenActualizada = await transaction.ordenTrabajo.update({
            where: { id_orden: ordenExistente.id_orden },
            data: { diagnostico_tecnico: diagnosticoSanitizado },
          });
        }

        if (
          (diagnosticoPrevioExacto ?? '').trim() !== diagnosticoSanitizado &&
          ultimoHistorial?.estado?.id_estado &&
          typeof (transaction.historialEstados as any)?.create === 'function'
        ) {
          await transaction.historialEstados.create({
            data: {
              id_incidencia: ordenExistente.id_incidencia,
              id_estado: ultimoHistorial.estado.id_estado,
              id_usuario_cambio: idUsuario,
              comentario: diagnosticoSanitizado.slice(0, 500),
            },
          });
        }

        return ordenActualizada;
      }

      throw new ForbiddenException(
        'Acceso denegado: La incidencia debe tener una orden de trabajo asignada al técnico para registrar diagnóstico.',
      );
    });
  }
}