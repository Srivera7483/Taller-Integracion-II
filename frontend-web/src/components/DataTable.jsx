import React, { useState } from 'react';
import { FiSearch, FiChevronLeft, FiChevronRight } from 'react-icons/fi';
import SkeletonTable from './SkeletonTable';

const DataTable = ({ columns = [], data = [], title, description, loading = false, skeletonRows = 5 }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 5;

  const filteredData = data.filter(item => 
    Object.values(item).some(val => 
      String(val).toLowerCase().includes(searchTerm.toLowerCase())
    )
  );

  const totalPages = Math.ceil(filteredData.length / itemsPerPage);
  const currentData = filteredData.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  return (
    <div className="w-full bg-white/80 backdrop-blur-md shadow-lg shadow-primary/5 rounded-xl border border-gray-100 overflow-hidden transition-all duration-300">
      {/* Header section */}
      <div className="p-6 border-b border-gray-100 bg-white/50 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-xl font-bold text-gray-800 tracking-tight">{title}</h2>
          {description && <p className="text-sm text-gray-500 mt-1">{description}</p>}
        </div>
        
        {/* Search Input */}
        <div className="relative w-full md:w-64">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <FiSearch className="text-gray-500" aria-hidden="true" />
          </div>
          <input
            type="text"
            aria-label={`Buscar en ${title || 'tabla'}`}
            className="block w-full pl-10 pr-3 py-2 border border-gray-200 rounded-lg leading-5 bg-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:text-sm transition-all duration-200 shadow-sm"
            placeholder="Buscar..."
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setCurrentPage(1);
            }}
          />
        </div>
      </div>

      {/* Vista Móvil / Tablet Estrecha (< md): Tarjetas Apiladas */}
      <div className="md:hidden divide-y divide-gray-100 p-4 space-y-3">
        {loading && data.length === 0 ? (
          <SkeletonTable modo="tarjetas" filas={skeletonRows} />
        ) : currentData.length > 0 ? (
          currentData.map((row, rowIndex) => (
            <div
              key={rowIndex}
              className="bg-white rounded-xl p-4 border border-gray-200 shadow-2xs space-y-2.5 hover:border-gray-300 transition-all"
            >
              {columns.map((col, colIndex) => (
                <div key={colIndex} className="flex justify-between items-center text-xs py-1 border-b border-gray-50 last:border-0 gap-2">
                  <span className="font-semibold text-gray-500 uppercase tracking-wider text-[10px] flex-shrink-0">
                    {col.header}
                  </span>
                  <span className="font-medium text-gray-800 text-right truncate">
                    {col.cell ? col.cell(row) : row[col.accessorKey]}
                  </span>
                </div>
              ))}
            </div>
          ))
        ) : (
          <div className="px-6 py-12 text-center text-sm text-gray-500 bg-gray-50/30 rounded-xl">
            No se encontraron resultados para "{searchTerm}"
          </div>
        )}
      </div>

      {/* Vista Escritorio / Tablet Landscape (>= md): Tabla con Scroll Horizontal */}
      <div className="hidden md:block overflow-x-auto">

        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50/80 backdrop-blur-sm">
            <tr>
              {columns.map((col, idx) => (
                <th
                  key={idx}
                  scope="col"
                  className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider"
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-100">
            {loading && data.length === 0 ? (
              <SkeletonTable soloFilas columnas={Math.max(1, columns.length)} filas={skeletonRows} />
            ) : currentData.length > 0 ? (
              currentData.map((row, rowIndex) => (
                <tr 
                  key={rowIndex} 
                  className="hover:bg-primary-50/40 transition-colors duration-200 group"
                >
                  {columns.map((col, colIndex) => (
                    <td 
                      key={colIndex} 
                      className="px-6 py-4 whitespace-nowrap text-sm text-gray-700"
                    >
                      {col.cell ? col.cell(row) : row[col.accessorKey]}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td 
                  colSpan={columns.length} 
                  className="px-6 py-12 text-center text-sm text-gray-500 bg-gray-50/30"
                >
                  No se encontraron resultados para "{searchTerm}"
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="bg-gray-50/80 px-6 py-4 border-t border-gray-100 flex items-center justify-between backdrop-blur-sm">
        <div className="flex-1 flex justify-between sm:hidden">
          <button
            onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
            disabled={currentPage === 1}
            aria-label="Página anterior"
            className="relative inline-flex items-center px-4 py-2 border border-gray-300 text-sm font-medium rounded-lg text-gray-700 bg-white hover:bg-gray-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring"
          >
            Anterior
          </button>
          <button
            onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
            disabled={currentPage === totalPages || totalPages === 0}
            aria-label="Página siguiente"
            className="ml-3 relative inline-flex items-center px-4 py-2 border border-gray-300 text-sm font-medium rounded-lg text-gray-700 bg-white hover:bg-gray-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring"
          >
            Siguiente
          </button>
        </div>
        <div className="hidden sm:flex-1 sm:flex sm:items-center sm:justify-between">
          <div>
            <p className="text-sm text-gray-700">
              Mostrando <span className="font-semibold text-gray-900">{(currentPage - 1) * itemsPerPage + 1}</span> a <span className="font-semibold text-gray-900">{Math.min(currentPage * itemsPerPage, filteredData.length)}</span> de <span className="font-semibold text-gray-900">{filteredData.length}</span> resultados
            </p>
          </div>
          <div>
            <nav className="relative z-0 inline-flex rounded-lg shadow-sm -space-x-px" aria-label="Pagination">
              <button
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                aria-label="Página anterior"
                className="relative inline-flex items-center px-2 py-2 rounded-l-lg border border-gray-300 bg-white text-sm font-medium text-gray-500 hover:bg-gray-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring transition-colors"
              >
                <span className="sr-only">Anterior</span>
                <FiChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              
              <span className="relative inline-flex items-center px-4 py-2 border border-gray-300 bg-white text-sm font-medium text-gray-700">
                {currentPage} / {Math.max(1, totalPages)}
              </span>

              <button
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages || totalPages === 0}
                aria-label="Página siguiente"
                className="relative inline-flex items-center px-2 py-2 rounded-r-lg border border-gray-300 bg-white text-sm font-medium text-gray-500 hover:bg-gray-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring transition-colors"
              >
                <span className="sr-only">Siguiente</span>
                <FiChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            </nav>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DataTable;
