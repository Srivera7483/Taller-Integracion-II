import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
// Se deja por consideración, pero está definido Global
import { PrismaModule } from '../prisma/prisma.module.js';
import { UserRepository } from './user.repository.js';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PermissionsGuard } from './permissions.guard.js';

@Module({
  imports: [
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: async (configService: ConfigService) => {
        const secret = configService.get<string>('JWT_SECRET')?.trim();
        if (configService.get<string>('NODE_ENV') === 'production' && !secret) {
          throw new Error('JWT_SECRET es obligatorio en producción');
        }

        return {
          secret: secret || 'super_secret_key_change_me',
          signOptions: {
            expiresIn: (configService.get<string>('JWT_EXPIRATION') ?? '15m') as any,
          },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtAuthGuard, PermissionsGuard, UserRepository],
})
export class AuthModule {}
