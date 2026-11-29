import React from 'react';

/**
 * Componente SkeletonCard: Marcador de posición visual con silueta predecible
 * y animación de brillo pulsante en Tailwind CSS para tarjetas de métricas,
 * tarjetas móviles y vistas de detalle.
 *
 * @param {Object} propiedades
 * @param {number} [propiedades.cantidad=1] - Cantidad de tarjetas esqueleto a renderizar.
 * @param {'metrica'|'item-movil'|'detalle'} [propiedades.tipo='metrica'] - Tipo visual de tarjeta.
 * @param {string} [propiedades.claseAdicional=''] - Clases Tailwind opcionales para el contenedor.
 * @param {string} [propiedades.etiquetaCarga] - Etiqueta accesible opcional para lectores de pantalla.
 */
const SkeletonCard = ({
  cantidad = 1,
  tipo = 'metrica',
  claseAdicional = '',
  etiquetaCarga,
}) => {
  const totalSeguro = Math.max(1, Math.floor(Number(cantidad) || 1));
  const elementos = Array.from({ length: totalSeguro }, (_, indice) => indice);

  if (tipo === 'detalle') {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        aria-label={etiquetaCarga || 'Cargando detalles del registro...'}
        className={`max-w-4xl mx-auto space-y-6 pointer-events-none ${claseAdicional}`}
      >
        <div aria-hidden="true" className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6 space-y-4">
          <div className="flex justify-between items-start gap-4">
            <div className="space-y-2 flex-1">
              <div className="h-6 w-2/5 rounded bg-gray-200 skeleton-shimmer animate-pulse" />
              <div className="h-4 w-1/4 rounded bg-gray-200/80 skeleton-shimmer animate-pulse" />
            </div>
            <div className="h-7 w-28 rounded-full bg-gray-200 skeleton-shimmer animate-pulse" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-gray-100">
            <div className="h-16 rounded-lg bg-gray-50 skeleton-shimmer animate-pulse" />
            <div className="h-16 rounded-lg bg-gray-50 skeleton-shimmer animate-pulse" />
            <div className="h-16 rounded-lg bg-gray-50 skeleton-shimmer animate-pulse" />
          </div>
        </div>
        <div aria-hidden="true" className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6 space-y-3">
          <div className="h-5 w-1/3 rounded bg-gray-200 skeleton-shimmer animate-pulse" />
          <div className="h-24 w-full rounded-xl bg-gray-50 skeleton-shimmer animate-pulse" />
          <div className="h-20 w-full rounded-xl bg-gray-50 skeleton-shimmer animate-pulse" />
        </div>
      </div>
    );
  }

  if (tipo === 'item-movil') {
    return (
      <>
        {elementos.map((indice) => (
          <div
            key={indice}
            {...(indice === 0
              ? {
                  role: 'status',
                  'aria-live': 'polite',
                  'aria-busy': 'true',
                  'aria-label': etiquetaCarga || 'Cargando listado de elementos...',
                }
              : { 'aria-hidden': 'true' })}
            className={`bg-white rounded-xl p-4 border border-gray-200 shadow-2xs space-y-3 pointer-events-none ${claseAdicional}`}
          >
            <div aria-hidden="true" className="flex items-start justify-between gap-3">
              <div className="space-y-1.5 flex-1">
                <div className="h-4 w-3/5 rounded bg-gray-200 skeleton-shimmer animate-pulse" />
                <div className="h-3 w-1/3 rounded bg-gray-200/80 skeleton-shimmer animate-pulse" />
              </div>
              <div className="h-6 w-20 rounded-full bg-gray-200 skeleton-shimmer animate-pulse flex-shrink-0" />
            </div>

            <div aria-hidden="true" className="grid grid-cols-2 gap-2 bg-gray-50/80 p-2.5 rounded-lg border border-gray-100">
              <div className="space-y-1">
                <div className="h-2.5 w-12 rounded bg-gray-200 skeleton-shimmer animate-pulse" />
                <div className="h-3.5 w-24 rounded bg-gray-200 skeleton-shimmer animate-pulse" />
              </div>
              <div className="space-y-1">
                <div className="h-2.5 w-12 rounded bg-gray-200 skeleton-shimmer animate-pulse" />
                <div className="h-3.5 w-24 rounded bg-gray-200 skeleton-shimmer animate-pulse" />
              </div>
            </div>

            <div aria-hidden="true" className="pt-1 flex gap-2">
              <div className="h-8 flex-1 rounded-lg bg-gray-200 skeleton-shimmer animate-pulse" />
              <div className="h-8 flex-1 rounded-lg bg-gray-200 skeleton-shimmer animate-pulse" />
            </div>
          </div>
        ))}
      </>
    );
  }

  // Tipo predeterminado: 'metrica' (Indicadores del Dashboard y Mantenimientos)
  return (
    <>
      {elementos.map((indice) => (
        <div
          key={indice}
          {...(indice === 0
            ? {
                role: 'status',
                'aria-live': 'polite',
                'aria-busy': 'true',
                'aria-label': etiquetaCarga || 'Cargando indicadores...',
              }
            : { 'aria-hidden': 'true' })}
          className={`bg-white rounded-xl shadow-sm border border-gray-200 p-5 flex items-center justify-between pointer-events-none ${claseAdicional}`}
        >
          <div aria-hidden="true" className="space-y-2 flex-1">
            <div className="h-3.5 w-32 rounded bg-gray-200 skeleton-shimmer animate-pulse" />
            <div className="h-8 w-20 rounded bg-gray-200 skeleton-shimmer animate-pulse" />
          </div>

          <div aria-hidden="true" className="w-11 h-11 rounded-lg bg-gray-100 skeleton-shimmer animate-pulse flex-shrink-0 ml-4" />
        </div>
      ))}
    </>
  );
};

export default SkeletonCard;
