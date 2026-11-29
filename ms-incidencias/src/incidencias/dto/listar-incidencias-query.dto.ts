import { Transform, Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { PrioridadIncidencia } from '@prisma/client';

export class ListarIncidenciasQueryDto {
  @IsOptional()
  @IsUUID(undefined, { message: 'id_activo debe ser un UUID válido' })
  id_activo?: string;

  @IsOptional()
  @IsUUID()
  id_tecnico?: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string'
      ? value
          .trim()
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
      : value,
  )
  @IsEnum(PrioridadIncidencia, {
    message: 'prioridad debe ser una de: baja, media, alta o critica',
  })
  prioridad?: PrioridadIncidencia;

  @IsOptional()
  @IsUUID()
  id_reportante?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'id_estado debe ser un número entero' })
  @Min(1, { message: 'id_estado debe ser mayor o igual a 1' })
  id_estado?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limite debe ser un número entero' })
  @Min(1, { message: 'El límite mínimo permitido es 1' })
  @Max(50, { message: 'El límite máximo permitido es de 50 registros por petición' })
  limite?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit debe ser un número entero' })
  @Min(1, { message: 'El límite mínimo permitido es 1' })
  @Max(50, { message: 'El límite máximo permitido es de 50 registros por petición' })
  limit?: number;

  /**
   * Sin inicializador `= 1` en clase: con `ValidationPipe({ transform: true })`,
   * un valor por defecto en `pagina` sobrescribe `undefined` y oculta el alias `page`
   * cuando el cliente consulta `?page=2`. El respaldo `?? 1` vive en IncidenciasService.listar.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'pagina debe ser un número entero' })
  @Min(1, { message: 'pagina debe ser mayor o igual a 1' })
  pagina?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'page debe ser un número entero' })
  @Min(1, { message: 'page debe ser mayor o igual a 1' })
  page?: number;
}
