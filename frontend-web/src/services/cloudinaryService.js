import axios from 'axios';

/**
 * Servicio de Integración para Cloudinary
 *
 * Realiza la subida real de evidencias fotográficas a la API de Cloudinary
 * únicamente cuando existen credenciales activas configuradas en el entorno.
 */

const CLOUDINARY_CLOUD_NAME = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || import.meta.env.CLOUDINARY_CLOUD_NAME || '';
const CLOUDINARY_UPLOAD_PRESET = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET || import.meta.env.CLOUDINARY_UPLOAD_PRESET || '';

/**
 * Indica si Cloudinary cuenta con credenciales activas configuradas.
 */
export const isCloudinaryConfigured = () => {
  return Boolean(
    CLOUDINARY_CLOUD_NAME &&
    CLOUDINARY_UPLOAD_PRESET &&
    CLOUDINARY_CLOUD_NAME !== 'tu_cloud_name' &&
    CLOUDINARY_UPLOAD_PRESET !== 'tu_preset'
  );
};

/**
 * Sube una imagen a Cloudinary mediante petición real.
 * Si no existen credenciales válidas configuradas, lanza error sin simular subida.
 *
 * @param {File} file Archivo binario de la imagen.
 * @param {Object} options Opciones de subida y callbacks.
 * @param {Function} [options.onProgress] Callback de progreso (0 a 100).
 * @returns {Promise<{ url: string, public_id?: string, format?: string, width?: number, height?: number }>}
 */
export const uploadImageToCloudinary = async (file, { onProgress } = {}) => {
  if (!file) {
    throw new Error('No se ha proporcionado ningún archivo para subir.');
  }

  if (!isCloudinaryConfigured()) {
    throw new Error(
      'Servicio externo de almacenamiento de evidencias (Cloudinary) no configurado en el entorno.'
    );
  }

  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);

  const uploadUrl = `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`;

  const response = await axios.post(uploadUrl, formData, {
    headers: {
      'Content-Type': 'multipart/form-data',
    },
    onUploadProgress: (progressEvent) => {
      if (onProgress && progressEvent.total) {
        const percent = Math.round((progressEvent.loaded * 100) / progressEvent.total);
        onProgress(percent);
      }
    },
  });

  const url = response.data?.secure_url || response.data?.url;
  if (!url) {
    throw new Error('Cloudinary no devolvió una URL válida para la imagen subida.');
  }

  return {
    url,
    public_id: response.data.public_id,
    format: response.data.format,
    width: response.data.width,
    height: response.data.height,
  };
};
