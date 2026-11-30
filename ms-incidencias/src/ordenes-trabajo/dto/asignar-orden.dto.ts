import { IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { SanitizeXss } from '../../validators/sanitize-xss.pipe';

export class AsignarOrdenDto {
  @IsUUID(undefined, { message: 'id_incidencia debe ser un UUID válido' })
  @IsNotEmpty({ message: 'id_incidencia no puede estar vacío' })
  id_incidencia!: string;

  @IsUUID(undefined, { message: 'id_tecnico debe ser un UUID válido' })
  @IsNotEmpty({ message: 'id_tecnico no puede estar vacío' })
  id_tecnico!: string;

  @IsString({ message: 'diagnostico_tecnico debe ser una cadena de texto' })
  @IsOptional()
  @MaxLength(1000, { message: 'diagnostico_tecnico no puede exceder 1000 caracteres' })
  @SanitizeXss()
  diagnostico_tecnico?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instrucciones?: string;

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

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  diagnostico_esperado?: string;
}