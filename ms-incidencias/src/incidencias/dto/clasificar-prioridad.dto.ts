import {
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { SanitizeXss } from '../../validators/sanitize-xss.pipe';

export class ClasificarPrioridadDto {
  @IsString({ message: 'La prioridad debe ser un texto válido' })
  @IsNotEmpty({ message: 'La prioridad no puede estar vacía' })
  prioridad!: string;

  @IsOptional()
  @IsString({ message: 'El comentario debe ser una cadena de texto' })
  @Matches(/\S/, {
    message: 'El comentario no puede contener únicamente espacios en blanco',
  })
  @MaxLength(500, {
    message: 'El comentario no puede exceder 500 caracteres',
  })
  @SanitizeXss()
  comentario?: string;

  @IsOptional()
  @IsISO8601()
  fecha_referencia?: string;
}
