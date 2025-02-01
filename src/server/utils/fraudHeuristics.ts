/**
 * Review Fraud Heuristics Engine (01_ecommerce-marketplace-PRD.md §4 & 04_TRD.md §4.5)
 *
 * Three deterministic heuristics:
 * 1. NEW_ACCOUNT_5STAR: User account created < 24 hours ago AND rating === 5
 * 2. TOO_FAST_AFTER_DELIVERY: Review submitted < 60 seconds after the sub-order's deliveredAt timestamp
 * 3. DUPLICATE_TEXT: Review text has > 90% similarity to an existing review on the same product
 */

export type FraudReason =
  | 'NEW_ACCOUNT_5STAR'
  | 'TOO_FAST_AFTER_DELIVERY'
  | 'DUPLICATE_TEXT';

export interface FraudEvaluationInput {
  rating: number;
  text: string;
  userCreatedAt: Date | number | string;
  subOrderDeliveredAt?: Date | number | string | null;
  existingProductReviewTexts: string[];
  now?: Date | number;
}

export interface FraudEvaluationResult {
  flagged: boolean;
  flagReasons: FraudReason[];
  maxSimilarity: number;
}

/**
 * Normalizes text for similarity comparison (lowercased, trimmed, collapsed whitespace).
 */
export function normalizeReviewText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Computes Levenshtein distance-based normalized similarity in range [0, 1].
 */
export function computeTextSimilarity(a: string, b: string): number {
  const normA = normalizeReviewText(a);
  const normB = normalizeReviewText(b);
  if (!normA && !normB) return 1;
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const maxLen = Math.max(normA.length, normB.length);
  if (maxLen === 0) return 1;

  // Dynamic programming Levenshtein distance
  const lenA = normA.length;
  const lenB = normB.length;
  let prevRow = new Array<number>(lenB + 1);
  let currRow = new Array<number>(lenB + 1);

  for (let j = 0; j <= lenB; j++) {
    prevRow[j] = j;
  }

  for (let i = 1; i <= lenA; i++) {
    currRow[0] = i;
    for (let j = 1; j <= lenB; j++) {
      const cost = normA[i - 1] === normB[j - 1] ? 0 : 1;
      currRow[j] = Math.min(
        currRow[j - 1] + 1,      // insertion
        prevRow[j] + 1,          // deletion
        prevRow[j - 1] + cost    // substitution
      );
    }
    const temp = prevRow;
    prevRow = currRow;
    currRow = temp;
  }

  const distance = prevRow[lenB];
  return (maxLen - distance) / maxLen;
}

export function evaluateReviewFraud(input: FraudEvaluationInput): FraudEvaluationResult {
  const nowMs = input.now ? new Date(input.now).getTime() : Date.now();
  const flagReasons: FraudReason[] = [];

  // Rule 1: NEW_ACCOUNT_5STAR (< 24h account age AND rating === 5)
  const userCreatedMs = new Date(input.userCreatedAt).getTime();
  const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
  if (input.rating === 5 && nowMs - userCreatedMs < TWENTY_FOUR_HOURS_MS) {
    flagReasons.push('NEW_ACCOUNT_5STAR');
  }

  // Rule 2: TOO_FAST_AFTER_DELIVERY (< 60s after sub-order deliveredAt)
  if (input.subOrderDeliveredAt) {
    const deliveredMs = new Date(input.subOrderDeliveredAt).getTime();
    const SIXTY_SECONDS_MS = 60 * 1000;
    if (nowMs - deliveredMs >= 0 && nowMs - deliveredMs < SIXTY_SECONDS_MS) {
      flagReasons.push('TOO_FAST_AFTER_DELIVERY');
    }
  }

  // Rule 3: DUPLICATE_TEXT (> 90% text similarity to an existing review on the same product)
  let maxSimilarity = 0;
  for (const existingText of input.existingProductReviewTexts) {
    const sim = computeTextSimilarity(input.text, existingText);
    if (sim > maxSimilarity) {
      maxSimilarity = sim;
    }
  }
  if (maxSimilarity > 0.9) {
    flagReasons.push('DUPLICATE_TEXT');
  }

  return {
    flagged: flagReasons.length > 0,
    flagReasons,
    maxSimilarity,
  };
}
