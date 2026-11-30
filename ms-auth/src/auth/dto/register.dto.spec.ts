import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegisterDto } from './register.dto';

describe('RegisterDto (validación de correos institucionales)', () => {
  const basePayload = {
    rut_o_id: '20.123.456-7',
    nombre: 'Benjamín',
    apellido: 'Soto',
    password: 'Password1!',
  };

  it.each([
    'bsoto2026@alu.uct.cl',
    'BSOTO2026@ALU.UCT.CL',
    'administrador@uct.cl',
    'Docente.Prueba@UCT.CL',
  ])('acepta el correo institucional válido: %s', async (email) => {
    const dto = plainToInstance(RegisterDto, { ...basePayload, email });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it.each([
    'pepe@gmail.com',
    'usuario@empresa.com',
    'usuario@falso.uct.cl',
    'usuario@alu.uct.cl.evil.com',
    '@alu.uct.cl',
  ])('rechaza el correo no institucional o inválido: %s', async (email) => {
    const dto = plainToInstance(RegisterDto, { ...basePayload, email });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((e) => e.property === 'email')).toBe(true);
  });
});
