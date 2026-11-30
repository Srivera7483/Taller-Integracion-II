import api from './api';

export const fetchUsuarios = async (params = {}) => {
  const cleanParams = {};
  if (params.page !== undefined) cleanParams.page = params.page;
  if (params.limit !== undefined) cleanParams.limit = params.limit;
  if (params.rol && params.rol !== 'Todos') cleanParams.rol = params.rol;
  if (params.estado && params.estado !== 'activo') cleanParams.estado = params.estado;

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

export const reactivarUsuario = async (idUsuario) => {
  const response = await api.patch(`/usuarios/${encodeURIComponent(idUsuario)}/reactivar`);
  return response.data;
};
