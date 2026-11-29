export const CLAVE_ACTIVO_TRAZABILIDAD_SESION = 'inframanager_trazabilidad_activo_sesion';

const obtenerSessionStorageSeguro = () => {
  if (typeof sessionStorage === 'undefined') {
    return null;
  }
  return sessionStorage;
};

export const obtenerActivoTrazabilidadSesion = () => {
  const almacenamiento = obtenerSessionStorageSeguro();
  if (!almacenamiento) return '';

  try {
    return String(almacenamiento.getItem(CLAVE_ACTIVO_TRAZABILIDAD_SESION) || '').trim();
  } catch {
    return '';
  }
};

export const guardarActivoTrazabilidadSesion = (idActivo) => {
  const almacenamiento = obtenerSessionStorageSeguro();
  if (!almacenamiento) return;

  const valorNormalizado = String(idActivo || '').trim();
  try {
    if (!valorNormalizado) {
      almacenamiento.removeItem(CLAVE_ACTIVO_TRAZABILIDAD_SESION);
      return;
    }
    almacenamiento.setItem(CLAVE_ACTIVO_TRAZABILIDAD_SESION, valorNormalizado);
  } catch {
    // Ignorar errores de cuota o restricciones de almacenamiento del navegador.
  }
};

export const limpiarActivoTrazabilidadSesion = () => {
  const almacenamiento = obtenerSessionStorageSeguro();
  if (!almacenamiento) return;

  try {
    almacenamiento.removeItem(CLAVE_ACTIVO_TRAZABILIDAD_SESION);
  } catch {
    // Ignorar restricciones de almacenamiento del navegador.
  }
};
