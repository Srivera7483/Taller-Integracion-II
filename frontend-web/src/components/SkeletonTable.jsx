import React from 'react';
import SkeletonCard from './SkeletonCard';

/**
 * Componente SkeletonTable: Representación estructural de tablas con brillo pulsante
 * en Tailwind CSS. Permite conservar la cuadrícula, espaciado de celdas y alineación
 * visual exacta de los datos definitivos, evitando el Cumulative Layout Shift (CLS).
 *
 * @param {Object} propiedades
 * @param {number} [propiedades.filas=5] - Cantidad de filas esqueleto a renderizar.
 * @param {number|string[]} [propiedades.columnas=5] - Cantidad de columnas o arreglo de clases/anchos (ej. ['w-40', 'w-28'] o ['180px', '120px']).
 * @param {boolean} [propiedades.soloFilas=false] - Si es true, retorna únicamente elementos <tr> para incrustar dentro de un <tbody> preexistente.
 * @param {'tabla'|'tarjetas'} [propiedades.modo='tabla'] - Modalidad de despliegue (tabla o tarjetas móviles).
 * @param {boolean} [propiedades.mostrarCabecera=true] - Determina si se renderiza el encabezado <thead> en modo contenedor completo.
 * @param {string[]} [propiedades.cabeceras=[]] - Etiquetas o títulos de columnas opcionales para el encabezado.
 * @param {string} [propiedades.claseContenedor=''] - Clases Tailwind adicionales aplicadas al contenedor.
 */
const SkeletonTable = ({
  filas = 5,
  columnas = 5,
  soloFilas = false,
  modo = 'tabla',
  mostrarCabecera = true,
  cabeceras = [],
  claseContenedor = '',
}) => {
  const totalFilas = Math.max(1, Math.floor(Number(filas) || 5));
  const listaFilas = Array.from({ length: totalFilas }, (_, indiceFila) => indiceFila);
  const anchosColumnas = Array.isArray(columnas) ? columnas : null;
  const cantidadColumnas = anchosColumnas
    ? Math.max(1, anchosColumnas.length)
    : Math.max(1, Math.floor(Number(columnas) || 5));
  const listaColumnas = Array.from({ length: cantidadColumnas }, (_, indiceColumna) => indiceColumna);

  // Renderizado para vista responsiva móvil en formato de tarjetas apiladas
  if (modo === 'tarjetas') {
    return (
      <div className={`space-y-3 ${claseContenedor}`}>
        <SkeletonCard cantidad={totalFilas} tipo="item-movil" />
      </div>
    );
  }

  const resolverPropiedadesAncho = (indiceColumna, clasePorDefecto) => {
    const anchoPersonalizado = anchosColumnas?.[indiceColumna];
    if (typeof anchoPersonalizado !== 'string' || !anchoPersonalizado.trim()) {
      return { claseAncho: clasePorDefecto, estiloAncho: undefined };
    }
    const valor = anchoPersonalizado.trim();
    if (valor.startsWith('w-') || valor.startsWith('max-w-') || valor.startsWith('min-w-')) {
      return { claseAncho: valor, estiloAncho: undefined };
    }
    return { claseAncho: '', estiloAncho: { width: valor } };
  };

  // Generador de contenido representativo por celda para imitar la variedad visual de datos reales
  const renderizarCeldaEsqueleto = (indiceColumna) => {
    if (indiceColumna === 0) {
      const { claseAncho, estiloAncho } = resolverPropiedadesAncho(indiceColumna, 'w-40');
      return (
        <div aria-hidden="true" className="space-y-1.5 py-1">
          <div
            style={estiloAncho}
            className={`h-4 ${claseAncho} rounded bg-gray-200 skeleton-shimmer animate-pulse`}
          />
          <div className="h-3 w-24 rounded bg-gray-200/70 skeleton-shimmer animate-pulse" />
        </div>
      );
    }

    if (cantidadColumnas >= 3 && indiceColumna === cantidadColumnas - 1) {
      const { claseAncho, estiloAncho } = resolverPropiedadesAncho(indiceColumna, 'w-24');
      return (
        <div aria-hidden="true" className="flex justify-end gap-2">
          <div
            style={estiloAncho}
            className={`h-8 ${claseAncho} rounded-lg bg-gray-200 skeleton-shimmer animate-pulse`}
          />
        </div>
      );
    }

    if (cantidadColumnas >= 4 && indiceColumna === cantidadColumnas - 2) {
      const { claseAncho, estiloAncho } = resolverPropiedadesAncho(indiceColumna, 'w-24');
      return (
        <div
          aria-hidden="true"
          style={estiloAncho}
          className={`h-6 ${claseAncho} rounded-full bg-gray-200 skeleton-shimmer animate-pulse`}
        />
      );
    }

    if (indiceColumna === 1) {
      const { claseAncho, estiloAncho } = resolverPropiedadesAncho(indiceColumna, 'w-28');
      return (
        <div aria-hidden="true" className="space-y-1.5 py-1">
          <div
            style={estiloAncho}
            className={`h-3.5 ${claseAncho} rounded bg-gray-200 skeleton-shimmer animate-pulse`}
          />
          <div className="h-3 w-20 rounded bg-gray-200/70 skeleton-shimmer animate-pulse" />
        </div>
      );
    }

    const { claseAncho, estiloAncho } = resolverPropiedadesAncho(indiceColumna, 'w-28');
    return (
      <div
        aria-hidden="true"
        style={estiloAncho}
        className={`h-3.5 ${claseAncho} rounded bg-gray-200 skeleton-shimmer animate-pulse`}
      />
    );
  };

  const elementosFilas = (
    <>
      {listaFilas.map((indiceFila) => (
        <tr
          key={indiceFila}
          aria-busy="true"
          className="border-b border-gray-100 last:border-b-0 pointer-events-none select-none"
        >
          {listaColumnas.map((indiceColumna) => (
            <td
              key={indiceColumna}
              className="px-6 py-4 whitespace-nowrap text-sm text-gray-700"
            >
              {soloFilas && indiceFila === 0 && indiceColumna === 0 && (
                <span role="status" aria-live="polite" className="sr-only">
                  Cargando filas de la tabla...
                </span>
              )}
              {renderizarCeldaEsqueleto(indiceColumna)}
            </td>
          ))}
        </tr>
      ))}
    </>
  );

  if (soloFilas) {
    return elementosFilas;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Cargando tabla de datos..."
      className={`w-full bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden pointer-events-none ${claseContenedor}`}
    >
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm text-gray-600">
          {mostrarCabecera && (
            <thead className="bg-gray-50/80 text-gray-600 uppercase text-xs border-b border-gray-200">
              <tr>
                {listaColumnas.map((indiceColumna) => {
                  const textoCabecera = cabeceras[indiceColumna];
                  return (
                    <th
                      key={indiceColumna}
                      scope="col"
                      className={`px-6 py-3.5 font-semibold ${
                        cantidadColumnas >= 3 && indiceColumna === cantidadColumnas - 1
                          ? 'text-right'
                          : ''
                      }`}
                    >
                      {textoCabecera ? (
                        <span>{textoCabecera}</span>
                      ) : (
                        <div
                          aria-hidden="true"
                          className="h-3.5 w-20 rounded bg-gray-200/80 skeleton-shimmer animate-pulse"
                        />
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
          )}
          <tbody className="divide-y divide-gray-200 bg-white">
            {elementosFilas}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default SkeletonTable;
