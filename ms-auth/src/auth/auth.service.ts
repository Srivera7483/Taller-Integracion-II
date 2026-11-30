import {
  Injectable,
  UnauthorizedException,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { verify } from 'argon2';
import { UserRepository } from './user.repository.js';
import { LoginDto } from './dto/login.dto.js';
import { UpdateRoleDto } from './dto/update-role.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import * as argon2 from 'argon2';

interface RefreshTokenPayload {
  sub: string;
  tokenUse: 'refresh';
}

function getRolePermissions(user: any): string[] {
  const permissions = (user?.role?.permisos ?? [])
    .map((rolePermission: any) => rolePermission?.permiso?.nombrePermiso)
    .filter((permission: unknown): permission is string => typeof permission === 'string');
  return Array.from(new Set<string>(permissions));
}

function getRefreshTokenSecret(): string {
  const refreshSecret = process.env.JWT_REFRESH_SECRET?.trim();

  if (!refreshSecret && process.env.NODE_ENV === 'production') {
    throw new Error('JWT_REFRESH_SECRET must be configured in production');
  }

  return refreshSecret || process.env.JWT_SECRET?.trim() || 'dev-secret-change-me';
}

@Injectable()
export class AuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly userRepository: UserRepository,
  ) {}

  async register(registerDto: RegisterDto): Promise<any> {
    const email = (registerDto.email ?? '').trim().toLowerCase();
    const rut = (registerDto.rut_o_id ?? '').trim();
    const nombre = (registerDto.nombre ?? '').trim();
    const apellido = (registerDto.apellido ?? '').trim();

    const existingUser = await this.userRepository.findByEmail(email);
    if (existingUser) {
      if (existingUser.fechaEliminacion) {
        throw new ConflictException(
          'Esta cuenta se encuentra desactivada. Solicita su reactivación a un administrador.',
        );
      }
      throw new ConflictException('El correo ya está registrado');
    }

    if (typeof this.userRepository.findByRut === 'function') {
      const existingRut = await this.userRepository.findByRut(rut);
      if (existingRut) {
        if (existingRut.fechaEliminacion) {
          throw new ConflictException(
            'Esta cuenta se encuentra desactivada. Solicita su reactivación a un administrador.',
          );
        }
        throw new ConflictException('El RUT o identificador ya está registrado');
      }
    }

    const passwordHash = await argon2.hash(registerDto.password);

    let newUser: any;
    try {
      newUser = await this.userRepository.createUser({
        rut_o_id: rut,
        nombre,
        apellido,
        email,
        passwordHash,
        role: {
          connect: { nombreRol: 'REPORTANTE' },
        },
      });
    } catch (error: any) {
      if (error?.code === 'P2002') {
        const campos = Array.isArray(error?.meta?.target) ? error.meta.target.join(', ') : '';
        if (campos.includes('rut')) {
          throw new ConflictException('El RUT o identificador ya está registrado');
        }
        throw new ConflictException('El correo o RUT ya está registrado');
      }
      throw error;
    }

    return {
      message: 'Usuario registrado exitosamente',
      usuario: {
        id_usuario: newUser.id,
        rut_o_id: newUser.rut_o_id,
        nombre: newUser.nombre,
        apellido: newUser.apellido,
        correo: newUser.email,
        rol: newUser.role.nombreRol,
      },
    };
  }

  async login(loginDto: LoginDto): Promise<any> {
    const email = (loginDto.email ?? loginDto.correo ?? '').trim().toLowerCase();
    const password = loginDto.password ?? loginDto.contrasena ?? '';

    const user = await this.userRepository.findByEmail(email);

    if (!user || user.fechaEliminacion) {
      throw new UnauthorizedException('Credenciales inválidas');
    }

    const passwordMatches = await verify(user.passwordHash, password);

    if (!passwordMatches) {
      throw new UnauthorizedException('Credenciales inválidas');
    }

    const payload = {
      sub: user.id,
      rol: user.role.nombreRol,
      userId: user.id,
      role: user.role.nombreRol,
      email: user.email,
      permissions: getRolePermissions(user),
    };

    const token = this.jwtService.sign({ ...payload, tokenUse: 'access' });
    const refreshToken = this.jwtService.sign(
      { sub: user.id, tokenUse: 'refresh' },
      { secret: getRefreshTokenSecret(), expiresIn: '7d' },
    );

    return {
      token,
      accessToken: token,
      refreshToken,
      usuario: {
        id_usuario: user.id,
        rut_o_id: user.rut_o_id,
        nombre: user.nombre,
        apellido: user.apellido,
        correo: user.email,
        rol: {
          id_rol: user.role.id,
          nombre_rol: user.role.nombreRol
        },
        permissions: getRolePermissions(user),
        created_at: user.fechaCreacion.toISOString()
      }
    };
  }

  async refresh(refreshToken: string): Promise<{ accessToken: string; permissions: string[] }> {
    let payload: RefreshTokenPayload;

    try {
      payload = this.jwtService.verify<RefreshTokenPayload>(refreshToken, {
        secret: getRefreshTokenSecret(),
      });
    } catch (error) {
      if (
        error instanceof Error &&
        ['JsonWebTokenError', 'NotBeforeError', 'TokenExpiredError'].includes(
          error.name,
        )
      ) {
        throw new UnauthorizedException('Refresh token inválido o expirado');
      }

      throw error;
    }

    if (
      payload.tokenUse !== 'refresh' ||
      typeof payload.sub !== 'string' ||
      payload.sub.length === 0
    ) {
      throw new UnauthorizedException('Refresh token inválido o expirado');
    }

    const user = await this.userRepository.findById(payload.sub);

    if (!user || user.fechaEliminacion) {
      throw new UnauthorizedException('Usuario no válido');
    }

    const accessToken = this.jwtService.sign({
      sub: user.id,
      rol: user.role.nombreRol,
      userId: user.id,
      role: user.role.nombreRol,
      email: user.email,
      permissions: getRolePermissions(user),
      tokenUse: 'access',
    });

    return { accessToken, permissions: getRolePermissions(user) };
  }

  // Alias por compatibilidad si alguna ruta o prueba llama a refreshToken
  async refreshToken(refreshTokenStr: string): Promise<{ accessToken: string }> {
    return this.refresh(refreshTokenStr);
  }

  async updateUserRole(id: string, updateRoleDto: UpdateRoleDto, requesterId?: string) {
    if (requesterId && id === requesterId) {
      throw new BadRequestException('No puedes modificar el rol de tu propia cuenta activa');
    }

    const user = await this.userRepository.findById(id);

    if (!user || user.fechaEliminacion) {
      throw new NotFoundException(`Usuario con ID '${id}' no fue encontrado`);
    }

    const updated = await this.userRepository.updateRole(id, updateRoleDto.rol);
    if (updated && typeof updated === 'object' && 'passwordHash' in updated) {
      const { passwordHash: _passwordHash, ...safeUser } = updated as any;
      return safeUser;
    }
    return updated;
  }

  async deleteUser(id: string, requesterId?: string) {
    if (requesterId && id === requesterId) {
      throw new BadRequestException('No puedes eliminar tu propia cuenta activa');
    }

    const user = await this.userRepository.findById(id);
    if (!user || user.fechaEliminacion) {
      throw new NotFoundException(`Usuario con ID '${id}' no fue encontrado`);
    }

    await this.userRepository.softDelete(id);
    return {
      message: 'Usuario eliminado exitosamente',
      id_usuario: id,
    };
  }

  async reactivateUser(id: string) {
    const user = await this.userRepository.findById(id);
    if (!user) {
      throw new NotFoundException(`Usuario con ID '${id}' no fue encontrado`);
    }
    if (!user.fechaEliminacion) {
      throw new BadRequestException('El usuario ya se encuentra activo');
    }

    const reactivated = await this.userRepository.reactivate(id);
    return {
      message: 'Usuario reactivado exitosamente',
      id_usuario: reactivated.id,
      usuario: {
        id_usuario: reactivated.id,
        rut_o_id: reactivated.rut_o_id,
        nombre: reactivated.nombre,
        apellido: reactivated.apellido,
        correo: reactivated.email,
        email: reactivated.email,
        rol: reactivated.role.nombreRol,
        rol_info: {
          id_rol: reactivated.role.id,
          nombre_rol: reactivated.role.nombreRol,
        },
        fecha_creacion: reactivated.fechaCreacion.toISOString(),
        fecha_eliminacion: null,
        estado: 'activo',
      },
    };
  }

  async getAuthenticatedUser(userId: string) {
    const user = await this.userRepository.findById(userId);
    
    if (!user || user.fechaEliminacion) {
      throw new UnauthorizedException('Usuario no válido');
    }
    
    return {
      id_usuario: user.id,
      rut_o_id: user.rut_o_id,
      nombre: user.nombre,
      apellido: user.apellido,
      correo: user.email,
      rol: {
        id_rol: user.role.id,
        nombre_rol: user.role.nombreRol
      },
      permissions: getRolePermissions(user),
      created_at: user.fechaCreacion.toISOString()
    };
  }

  async listUsers(page: number = 1, limit: number = 15, rol?: string, estado?: string) {
    const clampedLimit = Math.max(1, Math.min(50, limit));
    const clampedPage = Math.max(1, page);
    const rolNormalizado =
      typeof rol === 'string' && rol.trim()
        ? rol
            .trim()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
        : undefined;
    const estadoNormalizado =
      typeof estado === 'string' &&
      ['activo', 'inactivo', 'todos'].includes(estado.trim().toLowerCase())
        ? estado.trim().toLowerCase()
        : undefined;
    const { usuarios, total, totalPages } = estadoNormalizado
      ? await this.userRepository.findMany(clampedPage, clampedLimit, rolNormalizado, estadoNormalizado)
      : await this.userRepository.findMany(clampedPage, clampedLimit, rolNormalizado);
    return {
      datos: usuarios.map((user: any) => ({
        id_usuario: user.id,
        rut_o_id: user.rut_o_id,
        nombre: user.nombre,
        apellido: user.apellido,
        correo: user.email,
        email: user.email,
        rol: user.role.nombreRol,
        rol_info: {
          id_rol: user.role.id,
          nombre_rol: user.role.nombreRol,
        },
        fecha_creacion: user.fechaCreacion.toISOString(),
        fecha_eliminacion: user.fechaEliminacion ? user.fechaEliminacion.toISOString() : null,
        estado: user.fechaEliminacion ? 'inactivo' : 'activo',
      })),
      total,
      totalItems: total,
      pagina: clampedPage,
      currentPage: clampedPage,
      page: clampedPage,
      limite: clampedLimit,
      limit: clampedLimit,
      totalPaginas: totalPages,
      totalPages: totalPages,
    };
  }

  async listUsersSummary(ids?: string[]) {
    const usuarios = await this.userRepository.findBasicDirectory(ids);
    return {
      datos: usuarios.map((user: any) => ({
        id_usuario: user.id,
        nombre: user.nombre,
        apellido: user.apellido,
        rol: user.role?.nombreRol ?? null,
      })),
    };
  }
}