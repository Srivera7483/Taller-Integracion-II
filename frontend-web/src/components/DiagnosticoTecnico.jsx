import React, { useState, useEffect } from 'react';
import api from '../services/api';
import { useToast } from '../context/ToastContext';
import { FiSave, FiAlertCircle } from 'react-icons/fi';

const DiagnosticoTecnico = ({
  idOrden,
  diagnosticoInicial = '',
  onGuardado,
}) => {
  const [diagnostico, setDiagnostico] = useState(diagnosticoInicial);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { showToast } = useToast();

  useEffect(() => {
    setDiagnostico(diagnosticoInicial);
  }, [idOrden, diagnosticoInicial]);

  const handleGuardar = async () => {
    if (!diagnostico.trim()) {
      showToast('El diagnóstico no puede estar vacío', 'info');
      return;
    }

    setIsSubmitting(true);
    try {
      // Endpoint según openapi.yaml: PATCH /ordenes-trabajo/{id_orden}/diagnostico
      const response = await api.patch(`/ordenes-trabajo/${idOrden}/diagnostico`, {
        diagnostico_tecnico: diagnostico.trim(),
      });

      if (response.status === 200 || response.status === 201) {
        showToast('Diagnóstico guardado exitosamente', 'success');

        if (onGuardado) {
          await onGuardado();
        }
      }
    } catch {
      // Nota: El AxiosInterceptor global ya disparará un Toast de error si hay fallo 4xx/5xx
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 mt-6">
      <div className="flex items-center gap-2 mb-3">
        <FiAlertCircle className="w-5 h-5 text-primary" />
        <h3 className="font-semibold text-gray-900 text-lg">Información de Diagnóstico</h3>
      </div>
      
      <p className="text-sm text-gray-600 mb-4">
        Registra las causas de la falla, las observaciones técnicas y el diagnóstico antes de iniciar la reparación. El informe de resolución se registrará posteriormente.
      </p>
      
      <div className="relative">
        <textarea
          value={diagnostico}
          onChange={(e) => setDiagnostico(e.target.value)}
          placeholder="Describe la falla detectada, sus posibles causas y las observaciones técnicas..."          rows={6}
          disabled={isSubmitting}
          className="w-full p-3.5 bg-gray-50 border border-gray-200 rounded-lg focus:ring-2 focus:ring-primary/20 focus:border-primary focus:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring outline-none transition-all text-sm resize-y"
        />
      </div>

      <div className="mt-4 flex justify-end">
        <button
          onClick={handleGuardar}
          disabled={isSubmitting || !diagnostico.trim()}
          aria-label="Guardar diagnóstico"
          className="flex items-center justify-center gap-2 px-6 py-2.5 bg-primary text-white rounded-lg hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring transition-all font-bold text-sm shadow-md hover:shadow-lg hover:-translate-y-0.5 disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:translate-y-0"
        >
          <FiSave className="w-4 h-4" />
          {isSubmitting ? 'Guardando...' : 'Guardar Diagnóstico'}
        </button>
      </div>
    </div>
  );
};

export default DiagnosticoTecnico;
