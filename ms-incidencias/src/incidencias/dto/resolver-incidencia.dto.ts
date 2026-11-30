import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { SanitizeXss } from '../../validators/sanitize-xss.pipe';

export class ResolverIncidenciaDto {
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
}
