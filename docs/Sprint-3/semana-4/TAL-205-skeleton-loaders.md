# TAL-205: Sustitución de Spinners Genéricos por Animaciones de Esqueleto (Skeleton Loaders)

## Contexto y Objetivo
Sustituir los indicadores de carga genéricos por pantallas de esqueleto (`SkeletonTable.jsx` y `SkeletonCard.jsx`) con brillo pulsante en Tailwind CSS y microinteracciones sutiles, preservando el `Cumulative Layout Shift (CLS = 0)` certificado en `TAL-203` y la matriz de permisos `PBAC` de `TAL-222`.

## Criterios de Aceptación Cubiertos
1. **Reemplazo de spinners en vistas principales:** Integrado en `Dashboard.jsx`, `Incidencias.jsx`, `Inventario.jsx`, `Mantenimientos.jsx`, `Usuarios.jsx`, `DetalleIncidencia.jsx` y `DetalleOrden.jsx`.
2. **Transición suave sin saltos de maquetación:** Animación `.animate-fade-in` y respeto a `prefers-reduced-motion`.
3. **Microinteracciones enriquecidas:** Clases `.btn-hover-primary`, `.btn-hover-emerald` y `.btn-hover-subtle` en controles de acción principales.

## Saneamiento posterior (auditoría evaluacion-tals.md)
- **prefers-reduced-motion:** ahora se desactivan también `.animate-pulse`, `.animate-spin` y el `transform` de `.btn-hover-*` (antes solo el shimmer).
- **DataTable.jsx:** integra `SkeletonTable` mediante la prop `loading` (solo si no hay datos previos).
- **Sin parpadeo destructivo:** `Incidencias.jsx` y `Mantenimientos.jsx` solo muestran esqueleto cuando la lista está vacía; `Mantenimientos.jsx` usa tarjetas en `< md` para evitar el salto de layout; `AsignarTecnico.jsx` reemplaza el spinner de bloque por `SkeletonCard`.
- **Detalles:** `DetalleIncidencia.jsx` y `DetalleOrden.jsx` reutilizan `SkeletonCard tipo=\"detalle\"`.
- **Accesibilidad:** una única región `role=\"status\"` por grupo de tarjetas, siluetas `aria-hidden`, texto `sr-only` en `soloFilas` y filas esqueleto sin hover engañoso.
- **Robustez:** `filas`/`columnas` se acotan a >= 1 y `columnas` acepta un arreglo de anchos (clases `w-*` o valores CSS) según el JSDoc.
- **Microinteracciones:** `.btn-hover-primary|emerald|subtle` aplicadas en Dashboard, Incidencias, Inventario, Mantenimientos, Usuarios, DetalleIncidencia y DetalleOrden.
- **Pruebas:** `src/components/Skeleton.test.mjs` (registrada en `test:unit`).
