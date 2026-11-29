import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const readSrc = (rel) => fs.readFileSync(path.resolve(__dirname, rel), 'utf8');

test('TAL-205: index.css detiene animate-pulse/animate-spin y los hover con transform bajo prefers-reduced-motion', () => {
  const css = readSrc('../index.css');
  const bloque = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(bloque, /\.animate-pulse/, 'Debe cubrir .animate-pulse');
  assert.match(bloque, /\.animate-spin/, 'Debe cubrir .animate-spin');
  assert.match(bloque, /\.skeleton-shimmer::after/, 'Debe cubrir el shimmer');
  assert.match(bloque, /\.btn-hover-primary:hover:not\(:disabled\)[\s\S]*transform:\s*none/, 'Debe anular transform de .btn-hover-*');
});

test('TAL-205: SkeletonTable/SkeletonCard son defensivos, accesibles y honran el JSDoc de columnas', () => {
  const tabla = readSrc('./SkeletonTable.jsx');
  const tarjeta = readSrc('./SkeletonCard.jsx');

  assert.match(tabla, /Math\.max\(1,/, 'Debe acotar filas/columnas a >= 1');
  assert.match(tabla, /anchosColumnas/, 'Debe usar los anchos entregados en el arreglo de columnas');
  assert.doesNotMatch(tabla, /hover:bg-gray-50\/40/, 'Las filas esqueleto no deben aparentar interactividad');
  assert.match(tabla, /pointer-events-none/, 'Las filas esqueleto no deben capturar eventos');
  assert.match(tabla, /sr-only/, 'El modo soloFilas debe anunciar la carga a lectores de pantalla');
  assert.match(tabla, /aria-busy/, 'Debe exponer aria-busy');

  assert.match(tarjeta, /indice === 0/, 'Solo la primera tarjeta debe declarar role="status" (sin spam de anuncios)');
  assert.match(tarjeta, /tipo === 'detalle'/, 'Debe ofrecer variante de detalle reutilizable');
  assert.match(tarjeta, /aria-hidden/, 'Las siluetas deben ocultarse a tecnologías de asistencia');
});

test('TAL-205: DataTable integra SkeletonTable y las vistas no borran datos existentes al recargar', () => {
  const dataTable = readSrc('./DataTable.jsx');
  assert.match(dataTable, /import SkeletonTable/, 'DataTable debe importar SkeletonTable');
  assert.match(dataTable, /loading\s*&&\s*data\.length === 0/, 'DataTable debe mostrar esqueleto solo sin datos previos');

  assert.match(readSrc('../views/Incidencias.jsx'), /loading && incidencias\.length === 0/);
  assert.match(readSrc('../views/Mantenimientos.jsx'), /cargando && mantenimientos\.length === 0/);
  assert.doesNotMatch(readSrc('../views/AsignarTecnico.jsx'), /animate-spin rounded-full h-8 w-8/, 'AsignarTecnico no debe usar spinner de bloque completo');
});

test('TAL-205: las clases .btn-hover-* se aplican en las vistas principales', () => {
  const vistas = {
    '../views/Dashboard.jsx': 'btn-hover-subtle',
    '../views/Incidencias.jsx': 'btn-hover-primary',
    '../views/Inventario.jsx': 'btn-hover-emerald',
    '../views/Mantenimientos.jsx': 'btn-hover-primary',
    '../views/Usuarios.jsx': 'btn-hover-primary',
    '../views/DetalleIncidencia.jsx': 'btn-hover-emerald',
    '../views/DetalleOrden.jsx': 'btn-hover-emerald',
  };
  for (const [rel, clase] of Object.entries(vistas)) {
    assert.ok(readSrc(rel).includes(clase), `${rel} debe aplicar ${clase}`);
  }
});

test('TAL-204: OfflineActionModal integra useFocusTrap, role="img" y contraste AA; useFocusTrap reubica el foco', () => {
  const modal = readSrc('./OfflineActionModal.jsx');
  assert.match(modal, /useFocusTrap/);
  assert.match(modal, /role="img"/);

  const hook = readSrc('../hooks/useFocusTrap.js');
  assert.match(hook, /getElementById\('contenido-principal'\)/, 'Debe reubicar el foco si el disparador fue removido');

  const archivos = [
    '../components/BotonExportarExcel.jsx',
    '../components/OfflineActionModal.jsx',
    '../components/ModalNuevaIncidenciaMobile.jsx',
    '../components/EvidenciaUploader.jsx',
    '../components/ImageUploader.jsx',
    '../views/NotFound.jsx',
    '../views/ServerError.jsx',
    '../views/ModoMantenimiento.jsx',
  ];
  for (const rel of archivos) {
    assert.doesNotMatch(readSrc(rel), /(?<![:\w-])text-gray-400/, `${rel} no debe usar text-gray-400 (< 4.5:1)`);
  }
});
