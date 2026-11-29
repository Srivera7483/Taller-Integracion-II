import React from 'react';
import { FiAlertTriangle, FiRefreshCw, FiHome } from 'react-icons/fi';

const esErrorCargaModulo = (error) => {
  const nombre = String(error?.name || '');
  const mensaje = String(error?.message || '');
  return (
    nombre === 'ChunkLoadError' ||
    /ChunkLoadError/i.test(mensaje) ||
    /Failed to fetch dynamically imported module/i.test(mensaje) ||
    /Importing a module script failed/i.test(mensaje) ||
    /error loading dynamically imported module/i.test(mensaje)
  );
};

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      hasError: false,
      esErrorChunk: false,
      mensajeAmigable: '',
    };
  }

  static getDerivedStateFromError(error) {
    const falloChunk = esErrorCargaModulo(error);
    return {
      hasError: true,
      esErrorChunk: falloChunk,
      mensajeAmigable: falloChunk
        ? 'No fue posible descargar el módulo necesario. Verifica tu conexión de red o recarga para obtener la última versión.'
        : 'Se produjo un problema inesperado al mostrar esta sección.',
    };
  }

  componentDidCatch(error, errorInfo) {
    console.error('[ErrorBoundary] Error capturado en interfaz:', error, errorInfo);
  }

  handleReset = () => {
    if (typeof this.props.onReset === 'function') {
      this.props.onReset();
    }

    if (this.state.esErrorChunk && typeof window !== 'undefined' && !this.props.modoSilencioso) {
      window.location.reload();
      return;
    }

    this.setState({
      hasError: false,
      esErrorChunk: false,
      mensajeAmigable: '',
    });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.modoSilencioso) {
        return null;
      }

      if (this.props.modoCompacto) {
        return (
          <div
            role="alert"
            className="fixed bottom-24 right-6 z-50 max-w-xs bg-white rounded-xl shadow-lg border border-red-200 p-4 text-left space-y-2"
          >
            <p className="text-xs font-semibold text-gray-900">
              No se pudo abrir esta ventana
            </p>
            <p className="text-xs text-gray-600">
              {this.state.mensajeAmigable}
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleReset}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-primary text-white hover:bg-primary-hover transition-colors cursor-pointer"
              >
                <FiRefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reintentar</span>
              </button>
            </div>
          </div>
        );
      }

      return (
        <div
          role="alert"
          className="min-h-[60vh] flex items-center justify-center p-6"
        >
          <div className="max-w-md w-full bg-white rounded-2xl shadow-lg border border-red-200 p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto">
              <FiAlertTriangle className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-gray-900">
                No fue posible mostrar esta vista
              </h2>
              <p className="text-xs text-gray-600 break-words">
                {this.state.mensajeAmigable}
              </p>
            </div>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={this.handleReset}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-primary text-white hover:bg-primary-hover transition-colors cursor-pointer"
              >
                <FiRefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reintentar</span>
              </button>
              <a
                href="/dashboard"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200 transition-colors"
              >
                <FiHome className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Ir al Dashboard</span>
              </a>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
