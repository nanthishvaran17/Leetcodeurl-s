/**
 * Defensive JSX render helpers that coerce arbitrary API values (scalars, nested
 * Department/User/Badge/Error objects, FastAPI validation error arrays, or nullish
 * values) into safe display strings so React Error #31 ("Objects are not valid as
 * a React child") cannot crash views or modals.
 */

export function safeDisplayText(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : fallback;
  if (typeof value === 'boolean') return String(value);

  if (Array.isArray(value)) {
    const joined = value
      .map((item) => safeDisplayText(item))
      .filter(Boolean)
      .join(', ');
    return joined || fallback;
  }

  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    // Format FastAPI / Pydantic validation error objects ({ type, loc, msg, input, ctx }) cleanly
    if ('msg' in obj && (Array.isArray(obj.loc) || 'type' in obj)) {
      const msgText = safeDisplayText(obj.msg);
      const locParts = Array.isArray(obj.loc)
        ? obj.loc
            .filter((p) => p !== 'body' && p !== 'query' && p !== 'path')
            .map((p) => safeDisplayText(p))
            .filter(Boolean)
        : [];
      const fieldLabel = locParts.join('.');
      if (fieldLabel && msgText) return `${fieldLabel}: ${msgText}`;
      if (msgText) return msgText;
    }

    const candidateKeys = [
      'message',
      'detail',
      'msg',
      'error',
      'displayName',
      'shortName',
      'full_name',
      'name',
      'title',
      'label',
      'department_name',
      'department_code',
      'code',
      'action',
      'status',
      'username',
      'email',
    ];
    for (const key of candidateKeys) {
      if (obj[key] !== undefined && obj[key] !== null && obj[key] !== value) {
        const text = safeDisplayText(obj[key]);
        if (text) return text;
      }
    }
    return fallback;
  }

  return fallback;
}

/**
 * Normalizes a FastAPI error payload (`detail`, `message`, or Pydantic validation error
 * list/object) into a plain human-readable string safe for React state and JSX.
 */
export function formatApiErrorDetail(raw: unknown, fallback = 'Request failed. Please try again.'): string {
  const formatted = safeDisplayText(raw, fallback);
  return formatted && formatted.trim() ? formatted : fallback;
}

export function safeDeptLabel(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') return value.trim() || fallback;
  if (typeof value === 'number') return String(value);

  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const text = safeDisplayText(
      obj.code ?? obj.department_code ?? obj.name ?? obj.department_name,
      fallback
    );
    return text.trim() || fallback;
  }

  return fallback;
}
