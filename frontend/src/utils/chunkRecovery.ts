const CHUNK_RELOAD_KEY = "ruitong:chunk-reload-url";
const CHUNK_ERROR_PATTERNS = [
    /ChunkLoadError/i,
    /Loading (?:CSS )?chunk [^ ]+ failed/i,
    /Failed to fetch dynamically imported module/i,
    /Importing a module script failed/i,
    /error loading dynamically imported module/i,
    /Unable to preload CSS/i,
];

const getErrorMessage = (error: unknown): string => {
    if (error instanceof Error) {
        return `${error.name}: ${error.message}`;
    }
    return typeof error === "string" ? error : "";
};

export const isChunkLoadError = (error: unknown): boolean => {
    const message = getErrorMessage(error);
    return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(message));
};

export const recoverFromChunkLoadError = (
    error: unknown,
    targetUrl = window.location.href
): boolean => {
    if (!isChunkLoadError(error)) {
        return false;
    }

    try {
        const normalizedTarget = new URL(targetUrl, window.location.href).href;
        if (sessionStorage.getItem(CHUNK_RELOAD_KEY) === normalizedTarget) {
            return false;
        }

        sessionStorage.setItem(CHUNK_RELOAD_KEY, normalizedTarget);
        if (normalizedTarget === window.location.href) {
            window.location.reload();
        } else {
            window.location.replace(normalizedTarget);
        }
        return true;
    } catch {
        return false;
    }
};

export const clearChunkReloadMarker = (): void => {
    try {
        sessionStorage.removeItem(CHUNK_RELOAD_KEY);
    } catch {
        // Storage can be unavailable in restricted browser contexts.
    }
};
