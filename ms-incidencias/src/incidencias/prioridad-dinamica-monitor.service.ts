import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PrioridadDinamicaService } from './prioridad-dinamica.service';
import { RabbitmqProducerService } from '../rabbitmq/rabbitmq-producer.service';
import { PrioridadDinamicaEscaladaEvento } from '../rabbitmq/interfaces/incidencia-evento.interface';
import { IncidenciasGateway } from '../websockets/incidencias.gateway';

export interface ResultadoEvaluacionPrioridades {
  evaluadas: number;
  escaladas_detectadas: number;
  notificaciones_emitidas: number;
  duplicados_omitidos: number;
  eventos_emitidos: PrioridadDinamicaEscaladaEvento[];
}

const ORDEN_PRIORIDAD: Record<string, number> = {
  baja: 0,
  media: 1,
  alta: 2,
  critica: 3,
};

@Injectable()
export class PrioridadDinamicaMonitorService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrioridadDinamicaMonitorService.name);
  private readonly ultimaPrioridadNotificada = new Map<string, string>();
  private timer: NodeJS.Timeout | null = null;
  private ejecutando = false;
  private tablaDeduplicacionLista = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly prioridadDinamicaService: PrioridadDinamicaService,
    @Optional()
    private readonly rabbitmqProducer?: RabbitmqProducerService,
    @Optional()
    private readonly incidenciasGateway?: IncidenciasGateway,
  ) {}

  onModuleInit() {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.PRIORIDAD_DINAMICA_MONITOR_ENABLED === 'false'
    ) {
      return;
    }

    const intervalMs = Math.max(
      10_000,
      Number(process.env.PRIORIDAD_DINAMICA_INTERVAL_MS || 15 * 60 * 1000),
    );

    this.timer = setInterval(() => {
      void this.evaluarYNotificarCambiosPrioridad().catch((err) => {
        this.logger.warn(
          `[PRIORIDAD_DINAMICA] Error en ciclo periódico de evaluación: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      });
    }, intervalMs);

    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  limpiarHistorialNotificaciones() {
    this.ultimaPrioridadNotificada.clear();
  }

  private soportaPersistenciaDeduplicacion(): boolean {
    return (
      typeof (this.prisma as any)?.$executeRawUnsafe === 'function' &&
      typeof (this.prisma as any)?.$queryRawUnsafe === 'function'
    );
  }

  private async asegurarTablaDeduplicacion(): Promise<boolean> {
    if (!this.soportaPersistenciaDeduplicacion()) {
      return false;
    }
    if (this.tablaDeduplicacionLista) {
      return true;
    }
    try {
      await this.prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "ALERTAS_ESCALAMIENTO_ENVIADAS" (
          "id_incidencia" TEXT NOT NULL,
          "prioridad_escalada" VARCHAR(20) NOT NULL,
          "enviada_en" TIMESTAMP NOT NULL DEFAULT NOW(),
          PRIMARY KEY ("id_incidencia", "prioridad_escalada")
        )
      `);
      this.tablaDeduplicacionLista = true;
      return true;
    } catch (error) {
      this.logger.warn(
        `[PRIORIDAD_DINAMICA] No se pudo inicializar tabla persistente de deduplicación; operando con respaldo en memoria: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  }

  /**
   * TAL-222: Reserva de forma atómica y persistente en PostgreSQL la notificación
   * `(id_incidencia, prioridad_escalada)` para evitar duplicados tras reinicios o entre réplicas.
   * Devuelve `true` si esta instancia ganó la reserva y debe publicar, o `false` si ya fue emitida.
   */
  private async reservarNotificacionPersistente(
    idIncidencia: string,
    clavePrioridad: string,
  ): Promise<boolean> {
    if (!(await this.asegurarTablaDeduplicacion())) {
      return true;
    }
    try {
      const filas = await this.prisma.$queryRawUnsafe<
        Array<{ id_incidencia: string }>
      >(
        `INSERT INTO "ALERTAS_ESCALAMIENTO_ENVIADAS" ("id_incidencia", "prioridad_escalada")
         VALUES ($1, $2)
         ON CONFLICT ("id_incidencia", "prioridad_escalada") DO NOTHING
         RETURNING "id_incidencia"`,
        idIncidencia,
        clavePrioridad,
      );
      return Array.isArray(filas) && filas.length > 0;
    } catch {
      return true;
    }
  }

  private async liberarReservaPersistente(
    idIncidencia: string,
    clavePrioridad: string,
  ): Promise<void> {
    if (!this.tablaDeduplicacionLista) return;
    try {
      await this.prisma.$executeRawUnsafe(
        `DELETE FROM "ALERTAS_ESCALAMIENTO_ENVIADAS"
         WHERE "id_incidencia" = $1 AND "prioridad_escalada" = $2`,
        idIncidencia,
        clavePrioridad,
      );
    } catch {
      // Ignorar errores de limpieza en rollback
    }
  }

  private async limpiarAlertasPersistentesIncidencia(
    idIncidencia: string,
  ): Promise<void> {
    if (!this.tablaDeduplicacionLista) return;
    try {
      await this.prisma.$executeRawUnsafe(
        `DELETE FROM "ALERTAS_ESCALAMIENTO_ENVIADAS" WHERE "id_incidencia" = $1`,
        idIncidencia,
      );
    } catch {
      // Ignorar si la limpieza falla
    }
  }

  private clavePrioridad(prioridad: string): string {
    return String(prioridad || 'media')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  /**
   * Evalúa las incidencias abiertas y publica eventos en RabbitMQ (exchange `uct.activos.events`)
   * únicamente cuando ocurre un cambio efectivo de prioridad por antigüedad, evitando duplicados.
   */
  async evaluarYNotificarCambiosPrioridad(
    opciones: {
      fechaActual?: Date;
      excluirFinesDeSemana?: boolean;
    } = {},
  ): Promise<ResultadoEvaluacionPrioridades> {
    if (this.ejecutando) {
      return {
        evaluadas: 0,
        escaladas_detectadas: 0,
        notificaciones_emitidas: 0,
        duplicados_omitidos: 0,
        eventos_emitidos: [],
      };
    }

    this.ejecutando = true;
    const eventosEmitidos: PrioridadDinamicaEscaladaEvento[] = [];
    let escaladasDetectadas = 0;
    let duplicadosOmitidos = 0;

    try {
      const incidencias = await this.prisma.incidencias.findMany({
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

      const idsActivos = new Set<string>();

      for (const inc of incidencias) {
        const calculo = this.prioridadDinamicaService.calcularPrioridadRelativa(
          inc,
          opciones,
        );

        const estaActiva = this.prioridadDinamicaService.esEstadoInactivo(
          calculo.estado_actual,
        );
        if (!estaActiva) {
          this.ultimaPrioridadNotificada.delete(inc.id_incidencia);
          await this.limpiarAlertasPersistentesIncidencia(inc.id_incidencia);
          continue;
        }

        idsActivos.add(inc.id_incidencia);

        const claveBase = this.clavePrioridad(calculo.prioridad_original);
        const claveNueva = this.clavePrioridad(calculo.prioridad_relativa);
        const claveAnteriorNotificada = this.ultimaPrioridadNotificada.get(
          inc.id_incidencia,
        );
        const claveReferencia = claveAnteriorNotificada ?? claveBase;

        // Solo existe cambio efectivo si está escalada y el nivel relativo supera el nivel previo conocido
        const nivelReferencia = ORDEN_PRIORIDAD[claveReferencia] ?? 1;
        const nivelNuevo = ORDEN_PRIORIDAD[claveNueva] ?? 1;

        if (!calculo.escalada) {
          continue;
        }

        if (nivelNuevo <= nivelReferencia) {
          if (claveAnteriorNotificada && claveNueva === claveAnteriorNotificada) {
            duplicadosOmitidos++;
          }
          continue;
        }

        const reservadaEnDb = await this.reservarNotificacionPersistente(
          inc.id_incidencia,
          claveNueva,
        );
        if (!reservadaEnDb) {
          this.ultimaPrioridadNotificada.set(inc.id_incidencia, claveNueva);
          duplicadosOmitidos++;
          continue;
        }

        escaladasDetectadas++;

        const prioridadAnteriorLabel = claveAnteriorNotificada
          ? this.prioridadDinamicaService.normalizarPrioridad(
              claveAnteriorNotificada,
            )
          : calculo.prioridad_original;

        const evento: PrioridadDinamicaEscaladaEvento = {
          evento: 'PRIORIDAD_DINAMICA_ESCALADA',
          id_incidencia: inc.id_incidencia,
          id_activo: inc.id_activo,
          titulo: inc.titulo,
          estado_actual: calculo.estado_actual,
          prioridad_anterior: prioridadAnteriorLabel,
          prioridad_nueva: calculo.prioridad_relativa,
          tiempo_inactividad_horas: calculo.tiempo_inactividad_horas,
          antiguedad_dias: calculo.antiguedad_dias,
          motivo_escalamiento:
            calculo.motivo_escalamiento ||
            'Prioridad escalada automáticamente por antigüedad.',
          id_tecnico: inc.ordenes_trabajo?.[0]?.id_tecnico ?? null,
          timestamp: (opciones.fechaActual ?? new Date()).toISOString(),
        };

        const publicado = this.rabbitmqProducer
          ? await this.rabbitmqProducer.emitirCambioPrioridadDinamica(evento)
          : false;

        if (!publicado) {
          await this.liberarReservaPersistente(inc.id_incidencia, claveNueva);
          continue;
        }

        if (publicado) {
          this.ultimaPrioridadNotificada.set(inc.id_incidencia, claveNueva);
          eventosEmitidos.push(evento);

          if (this.incidenciasGateway) {
            this.incidenciasGateway.emitirIncidenciaActualizada({
              id_incidencia: inc.id_incidencia,
              id_reportante: inc.id_reportante ?? null,
              titulo: inc.titulo,
              id_activo: inc.id_activo,
              nuevo_estado: calculo.estado_actual,
              prioridad: calculo.prioridad_relativa,
              prioridad_anterior: prioridadAnteriorLabel,
              accion: 'CAMBIO_PRIORIDAD',
              tipo_cambio: 'CAMBIO_PRIORIDAD',
              cambio_prioridad: true,
              usuario_responsable: null,
              timestamp: evento.timestamp,
              tipo_evento: 'CAMBIO_ESTADO',
            });
          }
        }
      }

      // Depurar entradas obsoletas de incidencias ya inexistentes
      for (const idRegistrado of Array.from(this.ultimaPrioridadNotificada.keys())) {
        if (!idsActivos.has(idRegistrado)) {
          this.ultimaPrioridadNotificada.delete(idRegistrado);
        }
      }

      return {
        evaluadas: incidencias.length,
        escaladas_detectadas: escaladasDetectadas,
        notificaciones_emitidas: eventosEmitidos.length,
        duplicados_omitidos: duplicadosOmitidos,
        eventos_emitidos: eventosEmitidos,
      };
    } finally {
      this.ejecutando = false;
    }
  }
}
