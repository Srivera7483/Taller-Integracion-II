import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { verify } from 'argon2';
import { AuthService } from './auth.service.js';
import { UserRepository } from './user.repository.js';
import { RoleEnum } from './dto/update-role.dto.js';

vi.mock('argon2', () => ({
  verify: vi.fn(),
}));

describe('AuthService', () => {
  let service: AuthService;
  let userRepositoryMock: any;
  let jwtMock: any;

  beforeEach(async () => {
    userRepositoryMock = {
      findByEmail: vi.fn(),
      findByRut: vi.fn(),
      findById: vi.fn(),
      findMany: vi.fn(),
      findBasicDirectory: vi.fn(),
      createUser: vi.fn(),
      updateRole: vi.fn(),
      softDelete: vi.fn(),
      reactivate: vi.fn(),
    };

    jwtMock = {
      sign: vi.fn().mockReturnValue('signed-token'),
      verify: vi.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UserRepository, useValue: userRepositoryMock },
        { provide: JwtService, useValue: jwtMock },
      ],
    }).compile();

    service = moduleRef.get(AuthService);
  });

  describe('login', () => {
    it('debe retornar un JWT token cuando las credenciales son válidas', async () => {
      vi.mocked(verify).mockResolvedValue(true);
      userRepositoryMock.findByEmail.mockResolvedValue({
        id: 'user-123',
        email: 'admin@test.com',
        passwordHash: '$argon2id$v=19$m=65536,t=3,p=4$test-hash',
        fechaCreacion: new Date(),
        fechaEliminacion: null,
        rut_o_id: '123',
        nombre: 'Admin',
        apellido: 'Test',
        role: { id: 1, nombreRol: 'ADMINISTRADOR', name: 'ADMINISTRADOR' },
      });

      const result = await service.login({ email: 'ADMIN@test.com ', password: 'pass123' });

      expect(userRepositoryMock.findByEmail).toHaveBeenCalledWith('admin@test.com');
      expect(verify).toHaveBeenCalledWith(
        '$argon2id$v=19$m=65536,t=3,p=4$test-hash',
        'pass123',
      );
      expect(jwtMock.sign).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-123',
          role: 'ADMINISTRADOR',
          email: 'admin@test.com',
          tokenUse: 'access',
        }),
      );
      expect(jwtMock.sign).toHaveBeenCalledWith(
        { sub: 'user-123', tokenUse: 'refresh' },
        { secret: expect.any(String), expiresIn: '7d' },
      );
      expect(result).toEqual(expect.objectContaining({ token: 'signed-token', accessToken: 'signed-token' }));
      expect(result.refreshToken).toBe('signed-token');
    });

    it('debe lanzar UnauthorizedException si el correo no existe', async () => {
      userRepositoryMock.findByEmail.mockResolvedValue(null);

      await expect(
        service.login({ email: 'noexiste@test.com', password: 'pass123' }),
      ).rejects.toThrow(UnauthorizedException);
      expect(jwtMock.sign).not.toHaveBeenCalled();
    });

    it('debe lanzar UnauthorizedException si la contraseña no coincide', async () => {
      vi.mocked(verify).mockResolvedValue(false);
      userRepositoryMock.findByEmail.mockResolvedValue({
        id: 'user-123',
        password: 'hash',
        role: { name: 'TECNICO' },
      });

      await expect(
        service.login({ email: 'tecnico@test.com', password: 'wrong-password' }),
      ).rejects.toThrow(UnauthorizedException);
      expect(jwtMock.sign).not.toHaveBeenCalled();
    });

    it('debe rechazar usuarios eliminados', async () => {
      userRepositoryMock.findByEmail.mockResolvedValue({
        id: 'user-123',
        fechaEliminacion: new Date(),
      });

      await expect(
        service.login({ email: 'deleted@test.com', password: 'pass123' }),
      ).rejects.toThrow(UnauthorizedException);
      expect(jwtMock.sign).not.toHaveBeenCalled();
    });
  });

  describe('refresh', () => {
    it('debe emitir un access token al validar un refresh token de un usuario activo', async () => {
      jwtMock.verify.mockReturnValue({
        sub: 'user-123',
        tokenUse: 'refresh',
      });
      userRepositoryMock.findById.mockResolvedValue({
        id: 'user-123',
        email: 'admin@test.com',
        fechaEliminacion: null,
        role: { nombreRol: 'ADMINISTRADOR' },
      });

      const result = await service.refresh('valid-refresh-token');

      expect(jwtMock.verify).toHaveBeenCalledWith(
        'valid-refresh-token',
        { secret: expect.any(String) },
      );
      expect(userRepositoryMock.findById).toHaveBeenCalledWith('user-123');
      expect(jwtMock.sign).toHaveBeenCalledWith(
        expect.objectContaining({ sub: 'user-123', tokenUse: 'access' }),
      );
      expect(result).toEqual({accessToken: 'signed-token', permissions: []});
    });

    it.each(['JsonWebTokenError', 'TokenExpiredError'])(
      'debe rechazar un refresh token inválido o expirado (%s)',
      async (name) => {
        jwtMock.verify.mockImplementation(() => {
          const error = new Error('invalid token');
          error.name = name;
          throw error;
        });

        await expect(service.refresh('invalid-refresh-token')).rejects.toThrow(
          UnauthorizedException,
        );
        expect(userRepositoryMock.findById).not.toHaveBeenCalled();
      },
    );

    it('debe rechazar un usuario eliminado o inexistente', async () => {
      jwtMock.verify.mockReturnValue({
        sub: 'deleted-user',
        tokenUse: 'refresh',
      });
      userRepositoryMock.findById.mockResolvedValue({
        id: 'deleted-user',
        fechaEliminacion: new Date(),
      });

      await expect(service.refresh('valid-refresh-token')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(jwtMock.sign).not.toHaveBeenCalled();
    });

    it('debe rechazar un JWT que no esté marcado como refresh token', async () => {
      jwtMock.verify.mockReturnValue({
        sub: 'user-123',
        tokenUse: 'access',
      });

      await expect(service.refresh('access-token')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(userRepositoryMock.findById).not.toHaveBeenCalled();
    });
  });

  describe('updateUserRole', () => {
    it('debe actualizar el rol del usuario si este existe', async () => {
      const mockUser = { id: 'uuid-123', email: 'user@test.com' };
      const mockUpdated = { id: 'uuid-123', role: { name: RoleEnum.SUPERVISOR } };

      userRepositoryMock.findById.mockResolvedValue(mockUser);
      userRepositoryMock.updateRole.mockResolvedValue(mockUpdated);

      const result = await service.updateUserRole('uuid-123', { rol: RoleEnum.SUPERVISOR });

      expect(userRepositoryMock.findById).toHaveBeenCalledWith('uuid-123');
      expect(userRepositoryMock.updateRole).toHaveBeenCalledWith('uuid-123', RoleEnum.SUPERVISOR);
      expect(result).toEqual(mockUpdated);
    });

    it('debe lanzar NotFoundException si el usuario no existe', async () => {
      userRepositoryMock.findById.mockResolvedValue(null);

      await expect(
        service.updateUserRole('uuid-inexistente', { rol: RoleEnum.SUPERVISOR }),
      ).rejects.toThrow(NotFoundException);

      expect(userRepositoryMock.updateRole).not.toHaveBeenCalled();
    });
  });

  describe('TAL-139: listUsers con paginación forzada', () => {
    it('debe paginar y retornar metadatos de paginación limitando a máximo 50 registros', async () => {
      userRepositoryMock.findMany.mockResolvedValue({
        usuarios: [{
          id: 'u-1',
          rut_o_id: '12345678-9',
          nombre: 'Juan',
          apellido: 'Perez',
          email: 'juan@test.com',
          role: { id: 1, nombreRol: 'REPORTANTE' },
          fechaCreacion: new Date('2026-01-01T00:00:00Z'),
          fechaEliminacion: null,
        }],
        total: 100,
        totalPages: 2,
      });

      const res = await service.listUsers(1, 100);

      expect(userRepositoryMock.findMany).toHaveBeenCalledWith(1, 50, undefined);
      expect(res.totalItems).toBe(100);
      expect(res.limit).toBe(50);
      expect(res.currentPage).toBe(1);
      expect(res.totalPages).toBe(2);
      expect(res.datos).toHaveLength(1);
    });

    it('debe aplicar el filtro por rol junto con la paginación', async () => {
      userRepositoryMock.findMany.mockResolvedValue({
        usuarios: [],
        total: 0,
        totalPages: 0,
      });

      await service.listUsers(2, 15, 'REPORTANTE');

      expect(userRepositoryMock.findMany).toHaveBeenCalledWith(2, 15, 'REPORTANTE');
    });

    it('debe reenviar el filtro de estado (inactivo / todos) al repositorio', async () => {
      userRepositoryMock.findMany.mockResolvedValue({
        usuarios: [],
        total: 0,
        totalPages: 0,
      });

      await service.listUsers(1, 15, undefined, 'inactivo');
      expect(userRepositoryMock.findMany).toHaveBeenCalledWith(1, 15, undefined, 'inactivo');

      await service.listUsers(1, 15, 'TECNICO', 'todos');
      expect(userRepositoryMock.findMany).toHaveBeenCalledWith(1, 15, 'TECNICO', 'todos');
    });
  });

  describe('deleteUser (Caso de Uso Eliminar Usuario - Soft Delete MER)', () => {
    it('marca fechaEliminacion mediante softDelete cuando el usuario existe', async () => {
      userRepositoryMock.findById.mockResolvedValue({
        id: 'u-target',
        email: 'target@uct.cl',
        fechaEliminacion: null,
      });
      userRepositoryMock.softDelete.mockResolvedValue({ id: 'u-target' });

      const res = await service.deleteUser('u-target', 'u-admin');
      expect(userRepositoryMock.softDelete).toHaveBeenCalledWith('u-target');
      expect(res.id_usuario).toBe('u-target');
    });
  });

  describe('reactivateUser (Reincorporación controlada por Administrador)', () => {
    it('reactiva un usuario dado de baja limpiando fechaEliminacion y asignando rol base REPORTANTE', async () => {
      userRepositoryMock.findById.mockResolvedValue({
        id: 'u-baja',
        email: 'baja@alu.uct.cl',
        fechaEliminacion: new Date('2026-11-01T00:00:00Z'),
      });
      userRepositoryMock.reactivate.mockResolvedValue({
        id: 'u-baja',
        rut_o_id: '20.123.456-7',
        nombre: 'Benjamín',
        apellido: 'Soto',
        email: 'baja@alu.uct.cl',
        role: { id: 1, nombreRol: 'REPORTANTE' },
        fechaCreacion: new Date('2026-01-01T00:00:00Z'),
        fechaEliminacion: null,
      });

      const res = await service.reactivateUser('u-baja');
      expect(userRepositoryMock.reactivate).toHaveBeenCalledWith('u-baja');
      expect(res.id_usuario).toBe('u-baja');
      expect(res.usuario.estado).toBe('activo');
      expect(res.usuario.rol).toBe('REPORTANTE');
      expect(res.usuario.fecha_eliminacion).toBeNull();
    });

    it('lanza NotFoundException si el usuario no existe y BadRequestException si ya está activo', async () => {
      userRepositoryMock.findById.mockResolvedValueOnce(null);
      await expect(service.reactivateUser('u-no-existe')).rejects.toThrow(NotFoundException);

      userRepositoryMock.findById.mockResolvedValueOnce({
        id: 'u-activo',
        fechaEliminacion: null,
      });
      await expect(service.reactivateUser('u-activo')).rejects.toThrow(BadRequestException);
    });
  });

  describe('Gestión de Usuarios: seguridad y validaciones', () => {
    it('updateUserRole omite passwordHash en la respuesta y bloquea auto-modificación o usuarios inactivos', async () => {
      await expect(
        service.updateUserRole('u-admin', { rol: RoleEnum.TECNICO }, 'u-admin'),
      ).rejects.toThrow(BadRequestException);

      userRepositoryMock.findById.mockResolvedValue({
        id: 'u-baja',
        fechaEliminacion: new Date(),
      });
      await expect(
        service.updateUserRole('u-baja', { rol: RoleEnum.TECNICO }, 'u-admin'),
      ).rejects.toThrow(NotFoundException);

      userRepositoryMock.findById.mockResolvedValue({
        id: 'u-activo',
        fechaEliminacion: null,
      });
      userRepositoryMock.updateRole.mockResolvedValue({
        id: 'u-activo',
        passwordHash: '$argon2id$secret',
        role: { nombreRol: RoleEnum.TECNICO },
      });

      const res = await service.updateUserRole('u-activo', { rol: RoleEnum.TECNICO }, 'u-admin');
      expect(res).not.toHaveProperty('passwordHash');
      expect(res.id).toBe('u-activo');
    });

    it('register devuelve ConflictException (409) si el RUT ya está registrado', async () => {
      userRepositoryMock.findByEmail.mockResolvedValue(null);
      userRepositoryMock.findByRut.mockResolvedValue({
        id: 'u-existente',
        rut_o_id: '19876543-2',
        fechaEliminacion: null,
      });

      await expect(
        service.register({
          rut_o_id: '19876543-2',
          nombre: 'Camila',
          apellido: 'Muñoz',
          email: 'camila@uct.cl',
          password: 'password123',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('register indica reactivación administrativa si el correo o RUT pertenece a una cuenta eliminada', async () => {
      userRepositoryMock.findByEmail.mockResolvedValue(null);
      userRepositoryMock.findByRut.mockResolvedValue({
        id: 'u-eliminado',
        rut_o_id: '19876543-2',
        fechaEliminacion: new Date('2026-11-01T00:00:00Z'),
      });

      await expect(
        service.register({
          rut_o_id: '19876543-2',
          nombre: 'Camila',
          apellido: 'Muñoz',
          email: 'camila@alu.uct.cl',
          password: 'password123',
        }),
      ).rejects.toThrow(/reactivación a un administrador/i);
    });

    it('listUsersSummary retorna solo identidad básica sin correo ni RUT', async () => {
      userRepositoryMock.findBasicDirectory.mockResolvedValue([
        {
          id: 'u-1',
          nombre: 'Camila',
          apellido: 'Muñoz',
          role: { nombreRol: 'REPORTANTE' },
        },
      ]);

      const res = await service.listUsersSummary(['u-1']);
      expect(res.datos).toEqual([
        { id_usuario: 'u-1', nombre: 'Camila', apellido: 'Muñoz', rol: 'REPORTANTE' },
      ]);
    });
  });
});
