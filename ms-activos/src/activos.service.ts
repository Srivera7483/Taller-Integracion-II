import {
  Activo,
  EstadoActivo,
  CategoriaActivo,
  RespuestaValidacionQR,
  RespuestaRedireccionIncidencia,
  EstadisticasActivos,
  FiltroEstadisticasDto,
  RespuestaEstadisticas,
} from './interfaces/activo.interface';
import {
  EventoTrazabilidad,
  RespuestaTrazabilidadActivo,
} from './interfaces/trazabilidad.interface';
import { ValidarQrDto } from './dto/validar-qr.dto';
import { ValidarFiltroEstadisticasDto } from './dto/filtrar-estadisticas.dto';
import { TrazabilidadQueryDto } from './dto/trazabilidad-query.dto';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from './prisma.service';
import { CrearMantenimientoDto } from './dto/crear-mantenimiento.dto';

@Injectable()
export class ActivosService {
  constructor(private readonly prisma: PrismaService) {}

  private asegurarRepositorioActivos() {
    if (!this.prisma?.activo) {
      throw new ServiceUnavailableException(
        'Base de datos de activos no disponible temporalmente.',
      );
    }
    return this.prisma.activo;
  }

  private asegurarRepositorioMantenimientos() {
    if (!this.prisma?.mantenimiento) {
      throw new ServiceUnavailableException(
        'Base de datos de mantenimientos no disponible temporalmente.',
      );
    }
    return this.prisma.mantenimiento;
  }

  async listarMantenimientos(filtros?: {
    startDate?: string;
    endDate?: string;
    id_activo?: string;
  }) {
    let fechaInicio: Date | undefined;
    let fechaFin: Date | undefined;

    if (filtros?.startDate) {
      fechaInicio = new Date(filtros.startDate);
      if (Number.isNaN(fechaInicio.getTime())) {
        throw new BadRequestException(
          'Formato de fecha de inicio inválido. Use ISO o YYYY-MM-DD.',
        );
      }
      if (filtros.startDate.length === 10) {
        fechaInicio.setUTCHours(0, 0, 0, 0);
      }
    }

    if (filtros?.endDate) {
      fechaFin = new Date(filtros.endDate);
      if (Number.isNaN(fechaFin.getTime())) {
        throw new BadRequestException(
          'Formato de fecha de fin inválido. Use ISO o YYYY-MM-DD.',
        );
      }
      if (filtros.endDate.length === 10) {
        fechaFin.setUTCHours(23, 59, 59, 999);
      }
    }

    if (fechaInicio && fechaFin && fechaInicio > fechaFin) {
      throw new BadRequestException(
        'La fecha de inicio no puede ser posterior a la fecha de fin.',
      );
    }

    const repoMantenimientos = this.asegurarRepositorioMantenimientos();

    try {
      const where: Record<string, any> = {};
      if (filtros?.id_activo) {
        where.id_activo = filtros.id_activo;
      }
      if (fechaInicio || fechaFin) {
        where.fecha_programada = {};
        if (fechaInicio) where.fecha_programada.gte = fechaInicio;
        if (fechaFin) where.fecha_programada.lte = fechaFin;
      }

      const dbMantenimientos = await repoMantenimientos.findMany({
        where,
        include: {
          activo: {
            select: {
              id: true,
              nombre: true,
              codigoQr: true,
              ubicacion: true,
              categoria: true,
              estado: true,
            },
          },
        },
        orderBy: { fecha_programada: 'asc' },
        take: 50,
      });

      const listaReal = Array.isArray(dbMantenimientos) ? dbMantenimientos : [];
      return {
        valido: true,
        mensaje: 'Mantenimientos obtenidos exitosamente desde base de datos',
        total: listaReal.length,
        filtrosAplicados: {
          startDate: filtros?.startDate || null,
          endDate: filtros?.endDate || null,
          id_activo: filtros?.id_activo || null,
        },
        datos: listaReal,
      };
    } catch (err) {
      if (
        err instanceof BadRequestException ||
        err instanceof ServiceUnavailableException
      ) {
        throw err;
      }
      throw new ServiceUnavailableException(
        'Base de datos de mantenimientos no disponible temporalmente.',
      );
    }
  }

  async crearMantenimiento(dto: CrearMantenimientoDto) {
    const fechaProgramada = new Date(dto.fecha_programada);
    const ahora = new Date();

    if (Number.isNaN(fechaProgramada.getTime())) {
      throw new BadRequestException(
        'Formato de fecha_programada inválido. Use ISO 8601 o YYYY-MM-DD.',
      );
    }

    if (fechaProgramada < ahora) {
      throw new BadRequestException(
        'No se puede agendar un mantenimiento con fecha en el pasado.',
      );
    }

    const repoActivos = this.asegurarRepositorioActivos();
    const repoMantenimientos = this.asegurarRepositorioMantenimientos();

    let activoExiste: any = null;
    try {
      activoExiste = await repoActivos.findUnique({
        where: { id: dto.id_activo },
      });
    } catch {
      throw new ServiceUnavailableException(
        'Base de datos de activos no disponible temporalmente.',
      );
    }

    if (!activoExiste) {
      throw new NotFoundException(
        `No existe un activo con el ID ${dto.id_activo} en el sistema.`,
      );
    }

    const obtenerPartesChile = (fecha: Date) => {
      const partes = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Santiago',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(fecha);
      const mapa: Record<string, number> = {};
      for (const p of partes) {
        if (p.type !== 'literal') mapa[p.type] = Number(p.value);
      }
      return {
        year: mapa.year,
        month: mapa.month,
        day: mapa.day,
        hour: mapa.hour === 24 ? 0 : mapa.hour,
        minute: mapa.minute,
        second: mapa.second,
      };
    };

    const crearInstanteChile = (
      year: number,
      month: number,
      day: number,
      hour: number,
      minute: number,
      second: number,
      ms: number,
    ) => {
      const muroUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
      const offsetPara = (f: Date) => {
        const pt = obtenerPartesChile(f);
        return (
          Date.UTC(pt.year, pt.month - 1, pt.day, pt.hour, pt.minute, pt.second, f.getUTCMilliseconds()) -
          f.getTime()
        );
      };
      const offset1 = offsetPara(new Date(muroUtc));
      const offset2 = offsetPara(new Date(muroUtc - offset1));
      return new Date(muroUtc - offset2);
    };

    const idActivoCanonico = activoExiste.id;
    const partesProgramada = obtenerPartesChile(fechaProgramada);
    const inicioDia = crearInstanteChile(
      partesProgramada.year,
      partesProgramada.month,
      partesProgramada.day,
      0,
      0,
      0,
      0,
    );
    const finDia = crearInstanteChile(
      partesProgramada.year,
      partesProgramada.month,
      partesProgramada.day,
      23,
      59,
      59,
      999,
    );

    let mantenimientoDuplicado: any = null;
    try {
      mantenimientoDuplicado = await repoMantenimientos.findFirst({
        where: {
          id_activo: idActivoCanonico,
          fecha_programada: {
            gte: inicioDia,
            lte: finDia,
          },
        },
      });
    } catch {
      throw new ServiceUnavailableException(
        'Base de datos de mantenimientos no disponible temporalmente.',
      );
    }

    if (mantenimientoDuplicado) {
      throw new ConflictException(
        'Este equipo ya cuenta con un mantenimiento preventivo programado para esa misma fecha.',
      );
    }

    try {
      const nuevoMantenimiento = await repoMantenimientos.create({
        data: {
          id_activo: idActivoCanonico,
          fecha_programada: fechaProgramada,
        },
      });

      return {
        valido: true,
        mensaje: 'Mantenimiento agendado exitosamente en base de datos',
        datos: nuevoMantenimiento,
      };
    } catch {
      throw new ServiceUnavailableException(
        'No fue posible persistir el mantenimiento en la base de datos.',
      );
    }
  }

  private construirEnlacesRedireccion(activo: Activo): {
    urlWeb: string;
    deepLinkMovil: string;
  } {
    const params = new URLSearchParams({
      activoId: activo.id,
      codigoQr: activo.codigoQr,
      nombre: activo.nombre,
      ubicacion: activo.ubicacion,
      categoria: String(activo.categoria),
    });

    const queryString = params.toString();

    return {
      urlWeb: `/incidencias/crear?${queryString}`,
      deepLinkMovil: `app://incidencias/crear?${queryString}`,
    };
  }

  async validarCodigoQR(codigoBruto: string): Promise<RespuestaValidacionQR> {
    const resultadoValidacion = ValidarQrDto.validar(codigoBruto);
    if (!resultadoValidacion.valido || !resultadoValidacion.codigoLimpio) {
      return {
        valido: false,
        mensaje: resultadoValidacion.error || 'Formato de código QR inválido.',
        permiteReportarIncidencia: false,
      };
    }

    const codigoBuscado = resultadoValidacion.codigoLimpio.toUpperCase();
    const repoActivos = this.asegurarRepositorioActivos();

    let activo: Activo | null = null;
    try {
      const dbActivo = await repoActivos.findFirst({
        where: {
          OR: [
            { codigoQr: { equals: codigoBuscado, mode: 'insensitive' } },
            { id: codigoBuscado.toLowerCase() },
            { numeroSerie: { equals: codigoBuscado, mode: 'insensitive' } },
          ],
        },
      });
      if (dbActivo) {
        activo = dbActivo as unknown as Activo;
      }
    } catch {
      throw new ServiceUnavailableException(
        'Base de datos de activos no disponible temporalmente.',
      );
    }

    if (!activo) {
      return {
        valido: false,
        mensaje: `No se encontró ningún activo registrado con el código '${codigoBuscado}'.`,
        permiteReportarIncidencia: false,
      };
    }

    if (String(activo.estado) === EstadoActivo.DADO_DE_BAJA) {
      return {
        valido: false,
        mensaje: `El activo '${activo.nombre}' (${activo.codigoQr}) está DADO DE BAJA y ya no se encuentra en servicio activo.`,
        activo,
        permiteReportarIncidencia: false,
      };
    }

    const enlaces = this.construirEnlacesRedireccion(activo);

    return {
      valido: true,
      mensaje: `Activo '${activo.nombre}' validado exitosamente.`,
      activo,
      permiteReportarIncidencia: true,
      urlRedireccion: enlaces.urlWeb,
      deepLinkMovil: enlaces.deepLinkMovil,
    };
  }

  async generarEnlaceIncidencia(
    codigoBruto: string,
  ): Promise<RespuestaRedireccionIncidencia> {
    const validacion = await this.validarCodigoQR(codigoBruto);

    if (
      !validacion.valido ||
      !validacion.activo ||
      !validacion.permiteReportarIncidencia
    ) {
      return {
        valido: false,
        mensaje: validacion.mensaje,
      };
    }

    const activo = validacion.activo;
    const enlaces = this.construirEnlacesRedireccion(activo);

    return {
      valido: true,
      mensaje: `Enlace de redirección generado para '${activo.nombre}'.`,
      urlRedireccion: enlaces.urlWeb,
      deepLinkMovil: enlaces.deepLinkMovil,
      datosPrecargados: {
        activoId: activo.id,
        codigoQr: activo.codigoQr,
        nombre: activo.nombre,
        ubicacion: activo.ubicacion,
        categoria: String(activo.categoria),
      },
    };
  }

  async obtenerPorId(id: string): Promise<Activo | null> {
    const repoActivos = this.asegurarRepositorioActivos();
    try {
      const dbActivo = await repoActivos.findUnique({ where: { id } });
      return dbActivo ? (dbActivo as unknown as Activo) : null;
    } catch {
      throw new ServiceUnavailableException(
        'Base de datos de activos no disponible temporalmente.',
      );
    }
  }

  async listarTodos(query?: {
    page?: number;
    limit?: number;
    busqueda?: string;
  }): Promise<Activo[]> {
    const page = Math.max(1, Number(query?.page) || 1);
    const limit = Math.max(1, Math.min(50, Number(query?.limit) || 50));
    const skip = (page - 1) * limit;
    const termino = query?.busqueda?.trim();

    const repoActivos = this.asegurarRepositorioActivos();

    try {
      const where = termino
        ? {
            OR: [
              { nombre: { contains: termino, mode: 'insensitive' as const } },
              { codigoQr: { contains: termino, mode: 'insensitive' as const } },
              {
                numeroSerie: { contains: termino, mode: 'insensitive' as const },
              },
              { ubicacion: { contains: termino, mode: 'insensitive' as const } },
              { modelo: { contains: termino, mode: 'insensitive' as const } },
            ],
          }
        : undefined;
      const activosDb = await repoActivos.findMany({
        where,
        orderBy: { fechaRegistro: 'desc' },
        skip,
        take: limit,
      });
      return Array.isArray(activosDb) ? (activosDb as unknown as Activo[]) : [];
    } catch {
      throw new ServiceUnavailableException(
        'Base de datos de activos no disponible temporalmente.',
      );
    }
  }

  async contarTotalActivos(busqueda?: string): Promise<number> {
    const termino = busqueda?.trim();
    const repoActivos = this.asegurarRepositorioActivos();

    try {
      const where = termino
        ? {
            OR: [
              { nombre: { contains: termino, mode: 'insensitive' as const } },
              { codigoQr: { contains: termino, mode: 'insensitive' as const } },
              {
                numeroSerie: { contains: termino, mode: 'insensitive' as const },
              },
              { ubicacion: { contains: termino, mode: 'insensitive' as const } },
              { modelo: { contains: termino, mode: 'insensitive' as const } },
            ],
          }
        : undefined;
      return await repoActivos.count({ where });
    } catch {
      throw new ServiceUnavailableException(
        'Base de datos de activos no disponible temporalmente.',
      );
    }
  }

  async crearActivo(payload: any): Promise<Activo> {
    const nombre = String(payload?.nombre || '').trim();
    const codigoQr = String(payload?.codigoQr || payload?.codigo_qr || '')
      .trim()
      .toUpperCase();
    const ubicacion = String(payload?.ubicacion || '').trim();
    const categoriaRaw = String(payload?.categoria || CategoriaActivo.OTRO)
      .trim()
      .toUpperCase();
    const estadoRaw = String(payload?.estado || EstadoActivo.OPERATIVO)
      .trim()
      .toUpperCase();
    const modelo = payload?.modelo ? String(payload.modelo).trim() : null;
    const numeroSerie = (payload?.numeroSerie ?? payload?.numero_serie)
      ? String(payload.numeroSerie ?? payload.numero_serie).trim()
      : null;

    if (!nombre || !codigoQr || !ubicacion) {
      throw new BadRequestException(
        'Los campos nombre, codigoQr y ubicacion son obligatorios para registrar un activo.',
      );
    }

    const categoriasValidas = Object.values(CategoriaActivo) as string[];
    const estadosValidos = Object.values(EstadoActivo) as string[];
    if (!categoriasValidas.includes(categoriaRaw)) {
      throw new BadRequestException(
        `Categoría inválida. Valores permitidos: ${categoriasValidas.join(', ')}`,
      );
    }
    if (!estadosValidos.includes(estadoRaw)) {
      throw new BadRequestException(
        `Estado inválido. Valores permitidos: ${estadosValidos.join(', ')}`,
      );
    }

    const repoActivos = this.asegurarRepositorioActivos();

    try {
      const existente = await repoActivos.findFirst({
        where: { codigoQr: { equals: codigoQr, mode: 'insensitive' } },
      });
      if (existente) {
        throw new ConflictException(
          `Ya existe un activo registrado con el código QR '${codigoQr}'.`,
        );
      }

      const creado = await repoActivos.create({
        data: {
          id: randomUUID(),
          codigoQr,
          nombre,
          categoria: categoriaRaw as any,
          modelo,
          numeroSerie,
          ubicacion,
          estado: estadoRaw as any,
        },
      });
      return creado as unknown as Activo;
    } catch (err) {
      if (
        err instanceof ConflictException ||
        err instanceof BadRequestException ||
        err instanceof ServiceUnavailableException
      ) {
        throw err;
      }
      throw new ServiceUnavailableException(
        'No fue posible registrar el activo en la base de datos.',
      );
    }
  }

  async actualizarActivo(id: string, payload: any): Promise<Activo> {
    const actual = await this.obtenerPorId(id);
    if (!actual) {
      throw new NotFoundException(
        `No se encontró ningún activo con ID '${id}'.`,
      );
    }

    const dataUpdate: Record<string, any> = {};
    if (payload?.nombre !== undefined) {
      const n = String(payload.nombre).trim();
      if (!n) {
        throw new BadRequestException(
          'El nombre del activo no puede quedar vacío.',
        );
      }
      dataUpdate.nombre = n;
    }
    if (payload?.codigoQr !== undefined || payload?.codigo_qr !== undefined) {
      const qr = String(payload.codigoQr ?? payload.codigo_qr)
        .trim()
        .toUpperCase();
      if (!qr) {
        throw new BadRequestException(
          'El código QR no puede quedar vacío.',
        );
      }
      dataUpdate.codigoQr = qr;
    }
    if (payload?.ubicacion !== undefined) {
      const u = String(payload.ubicacion).trim();
      if (!u) {
        throw new BadRequestException(
          'La ubicación no puede quedar vacía.',
        );
      }
      dataUpdate.ubicacion = u;
    }
    if (payload?.modelo !== undefined) {
      dataUpdate.modelo = payload.modelo ? String(payload.modelo).trim() : null;
    }
    if (
      payload?.numeroSerie !== undefined ||
      payload?.numero_serie !== undefined
    ) {
      const ns = payload.numeroSerie ?? payload.numero_serie;
      dataUpdate.numeroSerie = ns ? String(ns).trim() : null;
    }
    if (payload?.categoria !== undefined) {
      const cat = String(payload.categoria).trim().toUpperCase();
      if (!(Object.values(CategoriaActivo) as string[]).includes(cat)) {
        throw new BadRequestException('Categoría de activo no válida.');
      }
      dataUpdate.categoria = cat;
    }
    if (payload?.estado !== undefined) {
      const est = String(payload.estado).trim().toUpperCase();
      if (!(Object.values(EstadoActivo) as string[]).includes(est)) {
        throw new BadRequestException('Estado de activo no válido.');
      }
      dataUpdate.estado = est;
    }

    const repoActivos = this.asegurarRepositorioActivos();

    try {
      if (dataUpdate.codigoQr && dataUpdate.codigoQr !== actual.codigoQr) {
        const colision = await repoActivos.findFirst({
          where: {
            codigoQr: { equals: dataUpdate.codigoQr, mode: 'insensitive' },
            NOT: { id: actual.id },
          },
        });
        if (colision) {
          throw new ConflictException(
            `El código QR '${dataUpdate.codigoQr}' ya está asignado a otro equipo.`,
          );
        }
      }
      const actualizado = await repoActivos.update({
        where: { id: actual.id },
        data: dataUpdate,
      });
      return actualizado as unknown as Activo;
    } catch (err) {
      if (
        err instanceof ConflictException ||
        err instanceof BadRequestException ||
        err instanceof NotFoundException ||
        err instanceof ServiceUnavailableException
      ) {
        throw err;
      }
      throw new ServiceUnavailableException(
        'No fue posible actualizar el activo en la base de datos.',
      );
    }
  }

  async darDeBajaActivo(id: string): Promise<Activo> {
    return this.actualizarActivo(id, { estado: EstadoActivo.DADO_DE_BAJA });
  }

  async obtenerEstadisticas(
    filtros?: FiltroEstadisticasDto,
  ): Promise<RespuestaEstadisticas> {
    const filtrosSanitizados = ValidarFiltroEstadisticasDto.sanitizar(filtros);
    const repoActivos = this.asegurarRepositorioActivos();

    let activosTotales: Activo[] = [];
    try {
      const dbActivos = await repoActivos.findMany();
      activosTotales = Array.isArray(dbActivos)
        ? (dbActivos as unknown as Activo[])
        : [];
    } catch {
      throw new ServiceUnavailableException(
        'Base de datos de activos no disponible temporalmente.',
      );
    }

    let activosFiltrados = activosTotales;

    if (filtrosSanitizados.ubicacion) {
      const termUbicacion = filtrosSanitizados.ubicacion.toLowerCase();
      activosFiltrados = activosFiltrados.filter((item) =>
        item.ubicacion.toLowerCase().includes(termUbicacion),
      );
    }

    if (filtrosSanitizados.categoria) {
      activosFiltrados = activosFiltrados.filter(
        (item) =>
          String(item.categoria).toUpperCase() === filtrosSanitizados.categoria,
      );
    }

    const totalActivos = activosFiltrados.length;

    let operativos = 0;
    let enMantenimiento = 0;
    let enRevision = 0;
    let dadosDeBaja = 0;

    const porCategoria: Record<string, number> = {};
    const porUbicacion: Record<string, number> = {};

    for (const activo of activosFiltrados) {
      const estadoNorm = String(activo.estado).toUpperCase();
      switch (estadoNorm) {
        case EstadoActivo.OPERATIVO:
          operativos++;
          break;
        case EstadoActivo.EN_MANTENIMIENTO:
          enMantenimiento++;
          break;
        case EstadoActivo.EN_REVISION:
          enRevision++;
          break;
        case EstadoActivo.DADO_DE_BAJA:
          dadosDeBaja++;
          break;
        default:
          operativos++;
          break;
      }

      const catKey = String(activo.categoria);
      porCategoria[catKey] = (porCategoria[catKey] || 0) + 1;

      const ubiKey = activo.ubicacion;
      porUbicacion[ubiKey] = (porUbicacion[ubiKey] || 0) + 1;
    }

    const redondear = (valor: number): number => Math.round(valor * 100) / 100;

    const tasaOperatividad =
      totalActivos > 0 ? redondear((operativos / totalActivos) * 100) : 0;
    const tasaMantenimiento =
      totalActivos > 0 ? redondear((enMantenimiento / totalActivos) * 100) : 0;
    const tasaRevision =
      totalActivos > 0 ? redondear((enRevision / totalActivos) * 100) : 0;
    const tasaBaja =
      totalActivos > 0 ? redondear((dadosDeBaja / totalActivos) * 100) : 0;

    const estadisticas: EstadisticasActivos = {
      totalActivos,
      porEstado: {
        operativos,
        enMantenimiento,
        enRevision,
        dadosDeBaja,
      },
      porCategoria,
      porUbicacion,
      porcentajes: {
        tasaOperatividad,
        tasaMantenimiento,
        tasaRevision,
        tasaBaja,
      },
      resumen: {
        disponibles: operativos,
        noDisponibles: enMantenimiento + enRevision + dadosDeBaja,
      },
    };

    return {
      valido: true,
      mensaje: 'Estadísticas de activos calculadas exitosamente.',
      datos: estadisticas,
    };
  }

  /**
   * TAL-13: Obtener trazabilidad e historial del ciclo de vida del activo
   * Permite consultar tanto por UUID como por código QR, con filtros y paginación.
   */
  async obtenerTrazabilidad(
    idOQr: string,
    query?: TrazabilidadQueryDto,
  ): Promise<RespuestaTrazabilidadActivo> {
    if (!idOQr || typeof idOQr !== 'string' || !idOQr.trim()) {
      throw new BadRequestException(
        'El identificador o código QR del activo es obligatorio.',
      );
    }

    const idNormalizado = idOQr.trim();
    const { page, limit, tipoFiltro } = TrazabilidadQueryDto.sanitizar(query);
    const repoActivos = this.asegurarRepositorioActivos();

    let activoPrisma: any = null;
    try {
      activoPrisma = await repoActivos.findFirst({
        where: {
          OR: [
            { id: idNormalizado },
            { codigoQr: { equals: idNormalizado, mode: 'insensitive' } },
          ],
        },
        include: {
          mantenimientos: true,
        },
      });
    } catch {
      throw new ServiceUnavailableException(
        'Base de datos de activos no disponible temporalmente.',
      );
    }

    if (!activoPrisma) {
      throw new NotFoundException(
        `No se encontró ningún activo con el identificador o código '${idNormalizado}'.`,
      );
    }

    const activoEncontrado: Activo = {
      id: activoPrisma.id,
      codigoQr: activoPrisma.codigoQr,
      nombre: activoPrisma.nombre,
      categoria: activoPrisma.categoria as unknown as CategoriaActivo,
      modelo: activoPrisma.modelo ?? undefined,
      numeroSerie: activoPrisma.numeroSerie ?? undefined,
      ubicacion: activoPrisma.ubicacion,
      estado: activoPrisma.estado as unknown as EstadoActivo,
      fechaRegistro: activoPrisma.fechaRegistro,
    };

    const mantenimientosPrisma: any[] = Array.isArray(activoPrisma.mantenimientos)
      ? activoPrisma.mantenimientos
      : [];

    const todosLosEventos: EventoTrazabilidad[] = [];

    // Mapear mantenimientos reales persistidos en PostgreSQL
    for (const m of mantenimientosPrisma) {
      const idMant = String(m.id_mantenimiento || m.id || '');
      if (!idMant) continue;
      todosLosEventos.push({
        id: `MNT-${idMant.substring(0, 8)}`,
        fecha: new Date(m.fecha_programada).toISOString(),
        tipo: 'mantenimiento',
        tipoLabel: 'Mantenimiento Preventivo Programado',
        titulo: 'Mantenimiento Preventivo Programado',
        descripcion: `Mantenimiento preventivo programado en cronograma (Ref: ${idMant.substring(0, 8)}).`,
        estadoAnterior: EstadoActivo.EN_REVISION,
        estadoNuevo: EstadoActivo.EN_MANTENIMIENTO,
        responsable: {
          nombre: 'Área de Mantenimiento',
          rol: 'Técnico',
          avatar: 'MNT',
        },
        detalles: {
          id_mantenimiento: idMant,
          fecha_programada: new Date(m.fecha_programada).toISOString(),
          fecha_creacion: m.fecha_creacion
            ? new Date(m.fecha_creacion).toISOString()
            : undefined,
        },
      });
    }

    // Registrar hito de alta real del activo basado en su fechaRegistro persistida
    const fechaAlta = activoEncontrado.fechaRegistro
      ? new Date(activoEncontrado.fechaRegistro).toISOString()
      : new Date().toISOString();

    todosLosEventos.push({
      id: `TRZ-ALTA-${activoEncontrado.codigoQr}`,
      fecha: fechaAlta,
      tipo: 'adquisicion',
      tipoLabel: 'Alta de Activo',
      titulo: 'Registro e Incorporación al Inventario',
      descripcion: `Registro inicial de ${activoEncontrado.nombre} en ${activoEncontrado.ubicacion}.`,
      estadoAnterior: null,
      estadoNuevo: String(activoEncontrado.estado),
      responsable: {
        nombre: 'Administración de Inventario',
        rol: 'Operador',
        avatar: 'INV',
      },
      detalles: {
        id_activo: activoEncontrado.id,
        codigo_qr: activoEncontrado.codigoQr,
        categoria: String(activoEncontrado.categoria),
        ubicacion: activoEncontrado.ubicacion,
      },
    });

    // Ordenamiento cronológico estricto (más reciente primero)
    todosLosEventos.sort(
      (a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime(),
    );

    const totalFallos = todosLosEventos.filter((e) => e.tipo === 'fallo').length;
    const totalMantenimientos = todosLosEventos.filter(
      (e) => e.tipo === 'mantenimiento',
    ).length;
    const totalResoluciones = todosLosEventos.filter(
      (e) => e.tipo === 'resolucion',
    ).length;
    const totalHitos = todosLosEventos.length;

    let eventosFiltrados = todosLosEventos;
    if (tipoFiltro && tipoFiltro !== 'todos') {
      eventosFiltrados = todosLosEventos.filter((e) => e.tipo === tipoFiltro);
    }

    const total = eventosFiltrados.length;
    const inicio = (page - 1) * limit;
    const fin = inicio + limit;
    const eventosPaginados = eventosFiltrados.slice(inicio, fin);
    const totalPaginas = Math.ceil(total / limit) || 1;
    const tieneMas = fin < total;

    const fechaRegistroStr =
      activoEncontrado.fechaRegistro instanceof Date
        ? activoEncontrado.fechaRegistro.toISOString()
        : activoEncontrado.fechaRegistro || new Date().toISOString();

    return {
      activo: {
        id: activoEncontrado.id,
        codigoQr: activoEncontrado.codigoQr,
        nombre: activoEncontrado.nombre,
        modelo: activoEncontrado.modelo,
        numeroSerie: activoEncontrado.numeroSerie,
        categoria: String(activoEncontrado.categoria),
        ubicacion: activoEncontrado.ubicacion,
        estadoActual: String(activoEncontrado.estado),
        fechaRegistro: fechaRegistroStr,
      },
      paginacion: {
        total,
        pagina: page,
        limite: limit,
        totalPaginas,
        tieneMas,
      },
      trazabilidad: eventosPaginados,
      resumenEstadistico: {
        totalFallos,
        totalMantenimientos,
        totalResoluciones,
        totalHitos,
      },
    };
  }
}
