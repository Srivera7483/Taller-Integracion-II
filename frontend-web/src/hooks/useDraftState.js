import { useEffect, useRef, useState } from 'react';

/**
 * TAL-188: Borradores locales de formularios aislados por usuario autenticado.
 * Persisten los campos en localStorage para que no se pierdan cuando el interceptor
 * redirige temporalmente a la pantalla de mantenimiento (Kill Switch activo),
 * pero se limpian al cerrar sesión, expirar la sesión o cambiar de usuario.
 */
export const DRAFT_PREFIX = 'draft:';

/**
 * Extrae un identificador estable del usuario autenticado actual para aislar sus borradores.
 * Devuelve null si no hay una sesión de usuario válida en almacenamiento.
 */
export const getDraftOwnerId = (
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
) => {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    const rawUser = storage.getItem('usuario');
    if (!rawUser) return null;
    const usuario = JSON.parse(rawUser);
    if (!usuario || typeof usuario !== 'object') return null;
    const rawId =
      usuario.id_usuario ??
      usuario.id ??
      usuario.sub ??
      usuario.userId ??
      usuario.correo ??
      usuario.email ??
      null;
    if (rawId === null || rawId === undefined) return null;
    const normalized = String(rawId).trim().toLowerCase();
    return normalized || null;
  } catch {
    return null;
  }
};

export const getDraftKey = (formId, field, ownerId = getDraftOwnerId()) => {
  if (!ownerId) return null;
  return `${DRAFT_PREFIX}${ownerId}:${formId}:${field}`;
};

const listStorageKeys = (storage) => {
  if (!storage) return [];
  if (typeof storage.length === 'number' && typeof storage.key === 'function') {
    const keys = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (typeof k === 'string') keys.push(k);
    }
    return keys;
  }
  return Object.keys(storage);
};

export const readDraftValue = (
  formId,
  field,
  { ownerId = getDraftOwnerId(), storage = typeof localStorage !== 'undefined' ? localStorage : null } = {},
) => {
  if (!storage || typeof storage.getItem !== 'function' || !ownerId) {
    return undefined;
  }
  const key = getDraftKey(formId, field, ownerId);
  if (!key) return undefined;
  try {
    const raw = storage.getItem(key);
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
};

export const writeDraftValue = (
  formId,
  field,
  value,
  { ownerId = getDraftOwnerId(), storage } = {},
) => {
  const targetStorage = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!targetStorage || typeof targetStorage.setItem !== 'function' || !ownerId) {
    return false;
  }
  const key = getDraftKey(formId, field, ownerId);
  if (!key) return false;
  try {
    if (!storage && typeof localStorage !== 'undefined') {
      localStorage.setItem(key, JSON.stringify(value));
    } else {
      targetStorage.setItem(key, JSON.stringify(value));
    }
    return true;
  } catch {
    return false;
  }
};

/**
 * Elimina todos los borradores de un formulario (tanto los asociados al usuario actual
 * como posibles claves heredadas sin espacio de usuario).
 */
export const clearDrafts = (
  formId,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
) => {
  if (!storage || typeof storage.removeItem !== 'function' || !formId) return;
  try {
    const ownerId = getDraftOwnerId(storage);
    const scopedPrefix = ownerId ? `${DRAFT_PREFIX}${ownerId}:${formId}:` : null;
    const legacyPrefix = `${DRAFT_PREFIX}${formId}:`;
    listStorageKeys(storage)
      .filter(
        (k) =>
          (scopedPrefix && k.startsWith(scopedPrefix)) ||
          k.startsWith(legacyPrefix),
      )
      .forEach((k) => storage.removeItem(k));
  } catch {
    // almacenamiento no disponible
  }
};

/**
 * Elimina TODOS los borradores locales de cualquier formulario o usuario.
 * Debe ejecutarse al cerrar sesión, expirar el token o cambiar de usuario.
 */
export const clearAllDrafts = (
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
) => {
  if (!storage || typeof storage.removeItem !== 'function') return;
  try {
    listStorageKeys(storage)
      .filter((k) => k.startsWith(DRAFT_PREFIX))
      .forEach((k) => storage.removeItem(k));
  } catch {
    // almacenamiento no disponible
  }
};

/**
 * Igual que useState, pero restaura y guarda el valor en localStorage aislado por usuario.
 * Si preferInitial es true y initial tiene valor (p. ej. viene de la URL), prevalece initial.
 * Al cerrar sesión o cambiar de usuario, restablece el estado en memoria y evita filtrar borradores.
 */
export const useDraftState = (formId, field, initial, { preferInitial = false } = {}) => {
  const [ownerId, setOwnerId] = useState(() => getDraftOwnerId());
  const prevOwnerRef = useRef(ownerId);
  const initialRef = useRef(initial);
  initialRef.current = initial;

  const [value, setValue] = useState(() => {
    if (preferInitial && initial) return initial;
    if (!ownerId) return initial;
    const stored = readDraftValue(formId, field, { ownerId });
    return stored === undefined ? initial : stored;
  });

  // Escuchar cierres de sesión o cambios de usuario en la misma pestaña o entre pestañas
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return undefined;
    }

    const syncOwner = () => {
      const nextOwner = getDraftOwnerId();
      setOwnerId((current) => (current === nextOwner ? current : nextOwner));
    };

    window.addEventListener('tecnico-cambiado', syncOwner);
    window.addEventListener('storage', syncOwner);
    return () => {
      window.removeEventListener('tecnico-cambiado', syncOwner);
      window.removeEventListener('storage', syncOwner);
    };
  }, []);

  // Cuando cambia el propietario de sesión (logout o cambio de usuario), resetear sin sobreescribir el borrador del nuevo usuario
  useEffect(() => {
    if (prevOwnerRef.current === ownerId) return;
    prevOwnerRef.current = ownerId;

    const currentInitial = initialRef.current;
    if (!ownerId) {
      setValue(currentInitial);
      return;
    }
    if (preferInitial && currentInitial) {
      setValue(currentInitial);
      return;
    }
    const stored = readDraftValue(formId, field, { ownerId });
    setValue(stored === undefined ? currentInitial : stored);
  }, [ownerId, formId, field, preferInitial]);

  // Persistir solo mientras el propietario en memoria coincida con la sesión activa actual
  useEffect(() => {
    if (!ownerId || prevOwnerRef.current !== ownerId) return;
    const activeOwner = getDraftOwnerId();
    if (!activeOwner || activeOwner !== ownerId) return;
    writeDraftValue(formId, field, value, { ownerId });
  }, [ownerId, formId, field, value]);

  return [value, setValue];
};
