import React from 'react';
import { Link } from 'react-router-dom';
import {
  FiChevronRight,
  FiHelpCircle,
  FiAlertTriangle
} from 'react-icons/fi';
import FormularioReporteIncidencia from '../components/FormularioReporteIncidencia';

const ReporteIncidencia = () => {
  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Breadcrumb Navigation */}
      <nav aria-label="Ruta de navegación" className="flex items-center gap-2 text-sm text-gray-600">
        <Link to="/dashboard" className="hover:text-primary transition-colors rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          Inicio
        </Link>
        <FiChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        <Link to="/incidencias" className="hover:text-primary transition-colors rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          Incidencias
        </Link>
        <FiChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        <span className="font-semibold text-gray-900" aria-current="page">Nueva Incidencia</span>
      </nav>

      {/* Header Banner */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
        <h2 className="text-2xl font-bold text-gray-900 tracking-tight">
          Reportar Nueva Incidencia
        </h2>
        <p className="text-gray-600 text-sm mt-1">
          Completa el formulario a continuación para notificar al equipo de infraestructura sobre una falla o anomalía operativa.
        </p>
      </div>

      {/* Main Grid: Formulario + Panel Lateral Informativo */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Columna Principal: Formulario */}
        <div className="lg:col-span-2">
          <FormularioReporteIncidencia />
        </div>

        {/* Columna Lateral: Tarjetas de Asistencia y Protocolos */}
        <div className="space-y-6">
          {/* Tarjeta: Recomendaciones para el reporte */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 space-y-4">
            <h3 className="font-semibold text-gray-800 text-sm flex items-center gap-2">
              <FiHelpCircle className="text-primary w-4 h-4" />
              Buenas Prácticas para el Reporte
            </h3>
            <ul className="text-xs text-gray-600 space-y-3">
              <li className="flex items-start gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
                <span>
                  <strong>Identifica con precisión el activo:</strong> Puedes usar el número de serie (SN) o etiqueta de activo fijada en el chasis.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
                <span>
                  <strong>Describe síntomas, no solo conclusiones:</strong> Por ejemplo, menciona luces LED parpadeando, códigos HTTP 500 o caídas súbitas.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-primary mt-1.5 flex-shrink-0" />
                <span>
                  <strong>Adjunta capturas de pantalla o logs:</strong> Acelera en más de un 60% la resolución en el primer contacto.
                </span>
              </li>
            </ul>
          </div>

          {/* Tarjeta: Criterios de Severidad */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 space-y-3">
            <h3 className="font-semibold text-gray-800 text-sm flex items-center gap-2">
              <FiAlertTriangle className="text-amber-500 w-4 h-4" aria-hidden="true" />
              Niveles de Prioridad
            </h3>
            <div className="space-y-2 text-xs">
              <div className="p-2.5 rounded-lg bg-purple-50 text-purple-900 border border-purple-200">
                <span className="font-bold">Crítica:</span> Detención total o riesgo crítico inmediato en servicios centrales, salas o infraestructura clave.
              </div>
              <div className="p-2.5 rounded-lg bg-red-50 text-red-800 border border-red-200">
                <span className="font-bold">Alta:</span> Afectación relevante en la operación de equipos o servicios clave sin respaldo inmediato.
              </div>
              <div className="p-2.5 rounded-lg bg-amber-50 text-amber-900 border border-amber-200">
                <span className="font-bold">Media:</span> Afectación moderada que cuenta con alternativa temporal de operación.
              </div>
              <div className="p-2.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
                <span className="font-bold">Baja:</span> Incidencias menores en terminales individuales o anomalías sin interrupción operativa.
              </div>
              <p className="text-[11px] text-gray-600 pt-1 italic">
                * La prioridad operativa es evaluada y clasificada por el Supervisor durante la revisión de la incidencia y puede escalarse automáticamente según SLA.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ReporteIncidencia;
