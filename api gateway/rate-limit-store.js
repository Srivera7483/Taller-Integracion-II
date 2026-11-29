'use strict';

class RateLimitStore {
    constructor(options = {}) {
        this.continueExceeding = options.continueExceeding ?? false;
        this.exponentialBackoff = options.exponentialBackoff ?? false;
        const rawMaxKeys = Number(options.maxKeys ?? process.env.RATE_LIMIT_MAX_KEYS ?? 10_000);
        this.maxKeys = Number.isFinite(rawMaxKeys) && rawMaxKeys > 0 ? Math.floor(rawMaxKeys) : 10_000;
        this.counters = new Map();
        // Agrupa rutas con el mismo groupId para compartir una única cuota por IP (ej. login dual Web/Móvil).
        this.groupStores = new Map();
        this.cleanupTimer = setInterval(() => this.removeExpiredCounters(), 60_000);
        this.cleanupTimer.unref();
    }

    incr(key, callback, timeWindow, max) {
        const now = Date.now();
        let counter = this.counters.get(key);

        if (!counter || counter.expiresAt <= now) {
            if (!this.counters.has(key) && this.counters.size >= this.maxKeys) {
                this.removeExpiredCounters();
                if (this.counters.size >= this.maxKeys) {
                    const oldestKey = this.counters.keys().next().value;
                    if (oldestKey !== undefined) {
                        this.counters.delete(oldestKey);
                    }
                }
            }
            counter = { current: 1, expiresAt: now + timeWindow, iterationStartMs: now };
        } else {
            counter = { ...counter, current: counter.current + 1 };

            if (this.continueExceeding && counter.current > max) {
                counter.iterationStartMs = now;
                counter.expiresAt = now + timeWindow;
            } else if (this.exponentialBackoff && counter.current > max) {
                const backoffExponent = Math.min(20, counter.current - max - 1);
                const ttl = timeWindow * (2 ** backoffExponent);
                counter.iterationStartMs = now;
                counter.expiresAt = now + (Number.isSafeInteger(ttl) ? ttl : Number.MAX_SAFE_INTEGER);
            }
        }

        this.counters.set(key, counter);
        callback(null, { current: counter.current, ttl: counter.expiresAt - now });
    }

    read(key, callback, _timeWindow) {
        const counter = this.counters.get(key);
        const now = Date.now();
        if (!counter || counter.expiresAt <= now) {
            callback(null, { current: 0, ttl: 0 });
            return;
        }

        callback(null, { current: counter.current, ttl: counter.expiresAt - now });
    }

    child(options) {
        const groupId = typeof options?.groupId === 'string' && options.groupId.trim()
            ? options.groupId.trim()
            : null;
        if (groupId) {
            let groupedStore = this.groupStores.get(groupId);
            if (!groupedStore) {
                groupedStore = new RateLimitStore({
                    ...options,
                    maxKeys: options?.maxKeys ?? this.maxKeys,
                });
                this.groupStores.set(groupId, groupedStore);
            }
            return groupedStore;
        }
        return new RateLimitStore({
            ...options,
            maxKeys: options?.maxKeys ?? this.maxKeys,
        });
    }

    removeExpiredCounters() {
        const now = Date.now();
        for (const [key, counter] of this.counters) {
            if (counter.expiresAt <= now) {
                this.counters.delete(key);
            }
        }
    }
}

module.exports = RateLimitStore;
