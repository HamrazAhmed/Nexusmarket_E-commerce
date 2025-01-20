import axios, { type InternalAxiosRequestConfig } from 'axios';

/**
 * Axios API Client with In-Memory Access Token & Credentialed Cross-Origin Refresh Interceptor
 * (02_APP-FLOW.md §2, 03_SYSTEM-DESIGN.md §6.1, 04_TRD.md §4.1)
 *
 * SECURITY INVARIANT:
 * - Access tokens are kept strictly in JavaScript closure memory, never written to
 *   localStorage or sessionStorage (XSS exfiltration defense).
 * - Refresh tokens are never exposed in JSON responses or JS memory; they are managed
 *   exclusively as HttpOnly, Secure, SameSite=None cookies scoped to /api/auth and
 *   transmitted automatically via `withCredentials: true`.
 */

let inMemoryAccessToken: string | null = null;
let onAuthClearedCallback: (() => void) | null = null;

export function setAccessToken(accessToken: string | null): void {
  inMemoryAccessToken = accessToken;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function registerOnAuthCleared(cb: () => void): void {
  onAuthClearedCallback = cb;
}

export const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request Interceptor: Attach Bearer token from memory
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  if (inMemoryAccessToken && config.headers) {
    config.headers.Authorization = `Bearer ${inMemoryAccessToken}`;
  }
  return config;
});

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
}

// Response Interceptor: Silent Token Refresh on 401 via HttpOnly SameSite=None Cookie
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config as RetryableRequestConfig | undefined;
    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !originalRequest.url?.includes('/auth/login') &&
      !originalRequest.url?.includes('/auth/refresh')
    ) {
      originalRequest._retry = true;
      try {
        const { data } = await axios.post(
          '/api/auth/refresh',
          {},
          { withCredentials: true }
        );
        setAccessToken(data.accessToken);
        if (originalRequest.headers) {
          originalRequest.headers.Authorization = `Bearer ${data.accessToken}`;
        }
        return api(originalRequest);
      } catch (refreshError) {
        setAccessToken(null);
        if (onAuthClearedCallback) {
          onAuthClearedCallback();
        }
        return Promise.reject(refreshError);
      }
    }
    return Promise.reject(error);
  }
);
