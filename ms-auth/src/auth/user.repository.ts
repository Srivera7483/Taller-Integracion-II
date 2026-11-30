import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class UserRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string) {
    return await this.prisma.user.findUnique({
      where: { id },
      include: { role: { include: { permisos: { include: { permiso: true } } } } },
    });
  }

  async findByEmail(email: string) {
    return await this.prisma.user.findUnique({
      where: { email },
      include: { role: { include: { permisos: { include: { permiso: true } } } } },
    });
  }

  async findByRut(rut_o_id: string) {
    return await this.prisma.user.findUnique({
      where: { rut_o_id },
      include: { role: true },
    });
  }

  async updateRole(id: string, roleName: string) {
    return await this.prisma.user.update({
      where: { id },
      data: {
        role: {
          connect: { nombreRol: roleName },
        },
      },
      include: { role: true },
    });
  }

  async createUser(data: any) {
    return await this.prisma.user.create({
      data,
      include: { role: true },
    });
  }

  async softDelete(id: string) {
    return await this.prisma.user.update({
      where: { id },
      data: { fechaEliminacion: new Date() },
      include: { role: true },
    });
  }

  async reactivate(id: string) {
    return await this.prisma.user.update({
      where: { id },
      data: {
        fechaEliminacion: null,
        role: {
          connect: { nombreRol: 'REPORTANTE' },
        },
      },
      include: { role: true },
    });
  }

  async findMany(page: number = 1, limit: number = 15, rol?: string, estado?: string) {
    const take = Math.max(1, Math.min(50, limit));
    const skip = (Math.max(1, page) - 1) * take;
    const estadoNormalizado = (estado ?? 'activo').trim().toLowerCase();
    const where: any = {};
    if (estadoNormalizado === 'inactivo') {
      where.fechaEliminacion = { not: null };
    } else if (estadoNormalizado !== 'todos') {
      where.fechaEliminacion = null;
    }
    const rolNormalizado =
      typeof rol === 'string'
        ? rol
            .trim()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
        : '';
    if (rolNormalizado) {
      where.role = {
        is: {
          nombreRol: {
            equals: rolNormalizado,
            mode: 'insensitive',
          },
        },
      };
    }
    const [usuarios, total] = await Promise.all([
      this.prisma.user.findMany({
        skip,
        take,
        where,
        include: { role: true },
        orderBy: { fechaCreacion: 'desc' },
      }),
      this.prisma.user.count({ where }),
    ]);
    return {
      usuarios,
      total,
      totalPages: Math.ceil(total / take) || (total === 0 ? 0 : 1),
    };
  }

  async findBasicDirectory(ids?: string[]) {
    const cleanIds = Array.isArray(ids)
      ? Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean))).slice(0, 200)
      : [];

    return await this.prisma.user.findMany({
      where: cleanIds.length > 0 ? { id: { in: cleanIds } } : undefined,
      select: {
        id: true,
        nombre: true,
        apellido: true,
        role: {
          select: {
            nombreRol: true,
          },
        },
      },
      orderBy: { fechaCreacion: 'desc' },
      take: 200,
    });
  }
}
