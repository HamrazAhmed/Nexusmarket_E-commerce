/**
 * Input Sanitization Utilities (03_SYSTEM-DESIGN.md §6.3 & PRD §9)
 * 1. sanitizeMongoPayload: Strips any object keys starting with `$` or containing `.` (NoSQL operator injection defense)
 * 2. sanitizeText: Strips HTML tags (<script>, <img onerror=...>, etc.) from user-generated strings (stored XSS defense)
 */

export function sanitizeText(input: string): string {
  if (typeof input !== 'string') return '';
  return input
    // Remove script tags and their contents completely
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    // Remove style tags and their contents
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    // Remove all remaining HTML tags
    .replace(/<\/?[^>]+(>|$)/g, '')
    // Remove javascript: pseudo-protocol if embedded in plain text
    .replace(/javascript\s*:/gi, '')
    .trim();
}

export function sanitizeMongoPayload<T>(payload: T): T {
  if (payload === null || payload === undefined) {
    return payload;
  }
  if (Array.isArray(payload)) {
    return payload.map((item) => sanitizeMongoPayload(item)) as unknown as T;
  }
  if (typeof payload === 'object' && !(payload instanceof Date)) {
    const clean: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
      if (key.startsWith('$') || key.includes('.')) {
        continue; // Strip dangerous NoSQL operators
      }
      clean[key] = sanitizeMongoPayload(value);
    }
    return clean as T;
  }
  return payload;
}
