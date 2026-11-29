import api from './api';

export const fetchUsuarios = async (params = {}) => {
  const cleanParams = {};
  if (params.page !== undefined) cleanParams.page = params.page;
  if (params.limit !== undefined) cleanParams.limit = params.limit;
  if (params.rol && params.rol !== 'Todos') cleanParams.rol = params.rol;

  const response = await api.get('/usuarios', { params: cleanParams });
  return response.data.datos || response.data.data || response.data || [];
};

export const cambiarRolUsuario = async (idUsuario, nuevoRol) => {
  const response = await api.patch(`/usuarios/${encodeURIComponent(idUsuario)}/rol`, {
    rol: nuevoRol,
  });
  return response.data;
};

export const eliminarUsuario = async (idUsuario) => {
  const response = await api.delete(`/usuarios/${encodeURIComponent(idUsuario)}`);
  return response.data;
};

export const crearUsuarioAdmin = async ({
  rut_o_id,
  nombre,
  apellido,
  email,
  password,
  rol = 'REPORTANTE',
}) => {
  const emailNormalizado = email.trim().toLowerCase();
  const regResp = await api.post('/auth/register', {
    rut_o_id: rut_o_id.trim(),
    nombre: nombre.trim(),
    apellido: apellido.trim(),
    email: emailNormalizado,
    password,
  });
  const creado = regResp.data?.usuario || regResp.data;
  const idCreado = creado?.id_usuario || creado?.id;

  let rolFinal = 'REPORTANTE';
  let advertenciaRol = null;

  if (idCreado && rol && rol !== 'REPORTANTE') {
    try {
      await cambiarRolUsuario(idCreado, rol);
      rolFinal = rol;
    } catch (err) {
      const detalle =
        err?.response?.data?.message ||
        err?.response?.data?.mensaje ||
        'No se pudo asignar el rol seleccionado.';
      advertenciaRol = `El usuario fue creado con rol REPORTANTE, pero falló el cambio a ${rol}: ${detalle}`;
    }
  }

  return {
    ...creado,
    id_usuario: idCreado,
    correo: creado?.correo || emailNormalizado,
    email: creado?.email || creado?.correo || emailNormalizado,
    rol: rolFinal,
    rol_info: {
      ...(creado?.rol_info || {}),
      nombre_rol: rolFinal,
    },
    estado: 'activo',
    fecha_creacion: creado?.fecha_creacion || new Date().toISOString(),
    advertenciaRol,
  };
};
