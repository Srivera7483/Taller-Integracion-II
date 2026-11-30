import React from 'react';
import { normalizarTextoEstado } from '../constants/estadosIncidencia.js';

const StatusBadge = ({ status }) => {
  const obtenerTextoEstado = (valor) => {
    if (typeof valor === 'string') return valor;

    if (valor && typeof valor === 'object') {
      return (
        valor.nombre_estado ||
        valor.estado ||
        valor.nombre ||
        'Pendiente de revisión'
      );
    }

    return 'Pendiente de revisión';
  };

  const estado = obtenerTextoEstado(status);
  const estadoNormalizado = normalizarTextoEstado(estado);

  const getBadgeStyle = () => {
    switch (estadoNormalizado) {
      case 'alta':
      case 'error':
      case 'critica':
      case 'rechazado':
      case 'rechazada':
      case 'dado de baja':
      case 'dado_de_baja':
        return 'bg-red-100 text-red-800 border border-red-200';

      case 'pendiente de revision':
      case 'reportada':
      case 'pendiente':
      case 'en revision':
      case 'en_revision':
        return 'bg-amber-100 text-amber-900 border border-amber-200';

      case 'clasificada':
        return 'bg-purple-100 text-purple-900 border border-purple-200';

      case 'asignada':
      case 'mantenimiento':
      case 'en mantenimiento':
      case 'en_mantenimiento':
        return 'bg-blue-100 text-blue-900 border border-blue-200';

      case 'en diagnostico':
        return 'bg-indigo-100 text-indigo-900 border border-indigo-200';

      case 'en reparacion':
      case 'en progreso':
      case 'en proceso':
        return 'bg-orange-100 text-orange-900 border border-orange-200';

      case 'resuelta':
      case 'operativo':
      case 'activo':
      case 'completado':
      case 'completada':
        return 'bg-emerald-100 text-emerald-900 border border-emerald-200';

      case 'verificada':
        return 'bg-teal-100 text-teal-900 border border-teal-200';

      case 'cerrada':
        return 'bg-slate-200 text-slate-900 border border-slate-300';

      default:
        return 'bg-gray-100 text-gray-800 border border-gray-200';
    }
  };

  const formatearTexto = () => {
    switch (estadoNormalizado) {
      case 'pendiente de revision':
      case 'reportada':
      case 'pendiente':
        return 'Pendiente de revisión';
      case 'clasificada':
        return 'Clasificada';
      case 'asignada':
        return 'Asignada';
      case 'en diagnostico':
        return 'En diagnóstico';
      case 'en reparacion':
      case 'en progreso':
      case 'en proceso':
        return 'En reparación';
      case 'resuelta':
      case 'completada':
      case 'completado':
        return 'Resuelta';
      case 'verificada':
        return 'Verificada';
      case 'cerrada':
        return 'Cerrada';
      case 'rechazada':
      case 'rechazado':
        return 'Rechazada';
      case 'operativo':
        return 'Operativo';
      case 'en_mantenimiento':
      case 'en mantenimiento':
        return 'En Mantenimiento';
      case 'en_revision':
      case 'en revision':
        return 'En Revisión';
      case 'dado_de_baja':
      case 'dado de baja':
        return 'Dado de Baja';
      default:
        return estado;
    }
  };

  return (
    <span
      className={`inline-flex items-center whitespace-nowrap shrink-0 px-2.5 py-0.5 rounded-full text-xs font-medium ${getBadgeStyle()}`}
    >
      {formatearTexto()}
    </span>
  );
};

export default StatusBadge;
