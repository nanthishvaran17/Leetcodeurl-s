/**
 * Unified Contest Rating utilities.
 * Never artificially suppresses ~1500 ratings when a user has a genuine rating.
 * Only unrated (null/NaN/<=0 or attendedContests === 0) values fall back to unrated.
 */

export function getValidContestRating(
  rating: unknown,
  attendedContests?: number | null,
): number | null {
  if (attendedContests !== undefined && attendedContests !== null && attendedContests === 0) {
    return null;
  }
  if (rating === null || rating === undefined || rating === '' || rating === '—' || rating === 'N/A') {
    return null;
  }
  const num = Number(rating);
  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }
  return num;
}

export function formatContestRating(
  rating: unknown,
  fallback = '—',
  attendedContests?: number | null,
): string {
  const num = getValidContestRating(rating, attendedContests);
  if (num === null) return fallback;
  return Math.round(num).toLocaleString('en-US');
}

export function formatExactContestRating(
  rating: unknown,
  attendedContests?: number | null,
): string | undefined {
  const num = getValidContestRating(rating, attendedContests);
  if (num === null) return undefined;
  return `Exact Rating: ${num.toFixed(3)}`;
}

