import { useState, useEffect, useRef, useCallback } from 'react';

const fusionarElementosSinDuplicados = (
  elementosPrevios,
  elementosNuevos,
  obtenerClaveElemento,
) => {
  if (typeof obtenerClaveElemento !== 'function') {
    return {
      elementosFusionados: [...elementosPrevios, ...elementosNuevos],
      cantidadNuevos: elementosNuevos.length,
    };
  }

  const clavesRegistradas = new Set();
  for (const elemento of elementosPrevios) {
    const clave = obtenerClaveElemento(elemento);
    if (clave !== undefined && clave !== null) {
      clavesRegistradas.add(String(clave));
    }
  }

  const elementosUnicosNuevos = [];
  for (const elemento of elementosNuevos) {
    const clave = obtenerClaveElemento(elemento);
    if (clave !== undefined && clave !== null) {
      const claveNormalizada = String(clave);
      if (clavesRegistradas.has(claveNormalizada)) {
        continue;
      }
      clavesRegistradas.add(claveNormalizada);
    }
    elementosUnicosNuevos.push(elemento);
  }

  return {
    elementosFusionados: [...elementosPrevios, ...elementosUnicosNuevos],
    cantidadNuevos: elementosUnicosNuevos.length,
  };
};

export const useInfiniteScroll = ({
  fetchFunction,
  limit = 15,
  initialPage = 1,
  getItemKey,
}) => {
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(initialPage);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState(null);

  const containerRef = useRef(null);
  const sentinelRef = useRef(null);
  const observerRef = useRef(null);
  const cargaEnCursoRef = useRef(false);
  const solicitudActivaIdRef = useRef(0);
  const obtenerClaveElementoRef = useRef(getItemKey);
  const elementosActualesRef = useRef(items);

  useEffect(() => {
    obtenerClaveElementoRef.current = getItemKey;
  }, [getItemKey]);

  useEffect(() => {
    elementosActualesRef.current = items;
  }, [items]);

  const loadData = useCallback(async (pageNum, isInitial = false) => {
    solicitudActivaIdRef.current += 1;
    const solicitudActualId = solicitudActivaIdRef.current;
    cargaEnCursoRef.current = true;

    try {
      if (isInitial) {
        setLoading(true);
      } else {
        setLoadingMore(true);
      }
      setError(null);

      const newItems = await fetchFunction(pageNum, limit);
      if (solicitudActualId !== solicitudActivaIdRef.current) {
        return;
      }

      if (!newItems || newItems.length === 0) {
        setHasMore(false);
        if (isInitial) {
          setItems([]);
        }
      } else if (isInitial) {
        const { elementosFusionados } = fusionarElementosSinDuplicados(
          [],
          newItems,
          obtenerClaveElementoRef.current,
        );
        setItems(elementosFusionados);
        setHasMore(newItems.length >= limit);
        setPage(pageNum);
      } else {
        const extractorClave = obtenerClaveElementoRef.current;
        const { cantidadNuevos } = fusionarElementosSinDuplicados(
          elementosActualesRef.current,
          newItems,
          extractorClave,
        );
        // Si la página completa llegó sin registros inéditos, se detiene la paginación para evitar ciclos infinitos.
        if (newItems.length < limit || (typeof extractorClave === 'function' && cantidadNuevos === 0)) {
          setHasMore(false);
        }
        setItems((prev) =>
          fusionarElementosSinDuplicados(prev, newItems, extractorClave).elementosFusionados,
        );
        setPage(pageNum);
      }
    } catch (err) {
      if (solicitudActualId === solicitudActivaIdRef.current) {
        setError(err);
      }
    } finally {
      if (solicitudActualId === solicitudActivaIdRef.current) {
        cargaEnCursoRef.current = false;
        if (isInitial) {
          setLoading(false);
        } else {
          setLoadingMore(false);
        }
      }
    }
  }, [fetchFunction, limit]);

  useEffect(() => {
    loadData(initialPage, true);
  }, [loadData, initialPage]);

  const loadNextPage = useCallback(() => {
    // El ref síncrono impide disparos duplicados entre IntersectionObserver y onScroll dentro del mismo frame.
    if (!cargaEnCursoRef.current && !loading && !loadingMore && hasMore) {
      loadData(page + 1, false);
    }
  }, [loading, loadingMore, hasMore, loadData, page]);

  useEffect(() => {
    if (!hasMore || loading || loadingMore) return;

    if (observerRef.current) {
      observerRef.current.disconnect();
    }

    const options = {
      root: containerRef.current,
      rootMargin: '0px 0px 80px 0px',
      threshold: 0.1,
    };

    observerRef.current = new IntersectionObserver((entries) => {
      const target = entries[0];
      if (target && target.isIntersecting) {
        loadNextPage();
      }
    }, options);

    if (sentinelRef.current) {
      observerRef.current.observe(sentinelRef.current);
    }

    return () => {
      if (observerRef.current) {
        observerRef.current.disconnect();
      }
    };
  }, [hasMore, loading, loadingMore, loadNextPage, items]);

  const handleContainerScroll = useCallback((e) => {
    const el = e.target;
    if (!el || loading || loadingMore || !hasMore) return;
    const scrollPosition = el.scrollTop + el.clientHeight;
    const scrollThreshold = el.scrollHeight * 0.8;
    if (scrollPosition >= scrollThreshold) {
      loadNextPage();
    }
  }, [loading, loadingMore, hasMore, loadNextPage]);

  const reset = useCallback(() => {
    setItems([]);
    setPage(initialPage);
    setHasMore(true);
    loadData(initialPage, true);
  }, [initialPage, loadData]);

  const sentinelIndex = items.length > 0 ? Math.max(0, Math.floor(items.length * 0.8) - 1) : -1;

  return {
    items,
    setItems,
    page,
    loading,
    loadingMore,
    hasMore,
    error,
    containerRef,
    sentinelRef,
    sentinelIndex,
    loadNextPage,
    handleContainerScroll,
    reset,
  };
};
