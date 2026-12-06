export interface ParsedApiResponse<T> {
  ok: boolean;
  statusCode: number;
  data: T | null;
  errorMessage: string | null;
}

function summarizeNonJsonBody(rawText: string, statusCode: number, fallback: string): string {
  const cleaned = rawText
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return `${fallback} (HTTP ${statusCode})`;
  }

  const snippet = cleaned.length > 220 ? `${cleaned.slice(0, 217)}...` : cleaned;
  return `Server returned non-JSON response (HTTP ${statusCode}): ${snippet}`;
}

export async function parseApiResponse<T>(
  res: Response,
  fallbackError = 'Server request failed.'
): Promise<ParsedApiResponse<T>> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    return {
      ok: false,
      statusCode: res.status,
      data: null,
      errorMessage: `${fallbackError} (HTTP ${res.status})`,
    };
  }

  const trimmed = rawText.trim();
  const looksLikeJson =
    contentType.includes('application/json') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[');

  if (looksLikeJson && trimmed.length > 0) {
    try {
      const parsed = JSON.parse(trimmed) as T & { error?: unknown; message?: unknown };
      const jsonErr =
        (typeof parsed?.error === 'string' && parsed.error) ||
        (typeof parsed?.message === 'string' && parsed.message) ||
        null;

      return {
        ok: res.ok,
        statusCode: res.status,
        data: parsed,
        errorMessage: res.ok ? null : jsonErr || `${fallbackError} (HTTP ${res.status})`,
      };
    } catch {
      return {
        ok: false,
        statusCode: res.status,
        data: null,
        errorMessage: summarizeNonJsonBody(rawText, res.status, fallbackError),
      };
    }
  }

  return {
    ok: false,
    statusCode: res.status,
    data: null,
    errorMessage: summarizeNonJsonBody(rawText, res.status, fallbackError),
  };
}

export async function readJsonOrThrow<T>(
  res: Response,
  fallbackError = 'Server request failed.'
): Promise<T> {
  const parsed = await parseApiResponse<T>(res, fallbackError);
  if (!parsed.ok || parsed.data === null) {
    throw new Error(parsed.errorMessage || fallbackError);
  }
  return parsed.data;
}
