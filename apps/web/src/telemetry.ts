import type { ErrorEvent } from '@sentry/react';

const REDACTED = '[Filtered]';
const sensitiveKey =
  /(?:token|password|authorization|cookies?|secret|otp|email|reset.?url|reset.?link)$/i;

function redactText(text: string) {
  return text
    .replace(
      /(?:https?:\/\/[^\s"'<>]*?)?\/reset-password(?:[/?#][^\s"'<>]*)?/gi,
      REDACTED,
    )
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, REDACTED)
    .replace(/\bBearer\s+[^\s,"';]+/gi, 'Bearer ' + REDACTED)
    .replace(
      /(["']?[\w-]*(?:token|password|otp|email|secret)["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&}"']+)/gi,
      '$1' + REDACTED,
    )
    .replace(/[\w.+%-]+(?:@|%40)[\w.-]+\.[a-z]{2,}/gi, REDACTED)
    .replace(/\b\d{6}\b/g, REDACTED);
}

function scrubText(text: string) {
  const redacted = redactText(text);
  // Breadcrumbs may contain a percent-encoded redirect URL.
  if (/%[0-9a-f]{2}/i.test(text)) {
    try {
      const decoded = decodeURIComponent(redacted);
      const safe = redactText(decoded);
      if (safe !== decoded) return safe;
    } catch {
      /* Still scrub the unencoded portions of malformed URLs. */
    }
  }
  return redacted;
}

function scrub(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return scrubText(value);
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  const result = Array.isArray(value)
    ? value.length === 2 &&
      typeof value[0] === 'string' &&
      sensitiveKey.test(value[0])
      ? [value[0], REDACTED] // Sentry also accepts query parameters as key/value pairs.
      : value.map((entry) => scrub(entry, seen))
    : Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [
          key,
          sensitiveKey.test(key) ? REDACTED : scrub(entry, seen),
        ]),
      );
  seen.delete(value);
  return result;
}

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  // Some integrations serialize the request before beforeSend runs. Redact JSON
  // structurally so quotes or spaces inside a credential cannot expose its tail.
  const body = event.request?.data;
  if (typeof body === 'string' && /^\s*(?:\{|\[)/.test(body)) {
    try {
      const data: unknown = JSON.parse(body);
      const safe = scrub(
        { ...event, request: { ...event.request, data } },
        new WeakSet(),
      ) as ErrorEvent;
      safe.request!.data = JSON.stringify(safe.request!.data);
      return safe;
    } catch {
      // Unparseable structured bodies are not safe to report as plain text.
      event = { ...event, request: { ...event.request, data: REDACTED } };
    }
  }
  return scrub(event, new WeakSet()) as ErrorEvent;
}

let ready: Promise<typeof import('@sentry/react') | undefined> | undefined;

export function startTelemetry(dsn?: string) {
  if (!dsn) return;
  ready = import('@sentry/react')
    .then((sdk) => {
      sdk.init({ dsn, beforeSend: scrubEvent });
      return sdk;
    })
    .catch(() => undefined); // Optional chunks may be stale or blocked.
}

export function reportError(error: unknown) {
  void ready
    ?.then((sdk) => sdk?.captureException(error))
    .catch(() => undefined);
}
