import { expect, it } from 'vitest';
import { scrubEvent } from '../src/telemetry';

it('preserves diagnostics while scrubbing auth data across the event', () => {
  const url = 'https://web.test/reset-password?token=hidden-token';
  const frames = [{ filename: 'app.js', function: 'loadPage', lineno: 42 }];
  const event = scrubEvent({
    type: undefined,
    message: 'Load failed for alice@example.org',
    exception: {
      values: [
        {
          type: 'TypeError',
          value: 'Invalid OTP 123456',
          stacktrace: { frames },
        },
      ],
    },
    request: {
      url,
      query_string: [['access_token', 'pair-secret']],
      data: {
        password: 'hidden password',
        method: 'submit',
        emailVerified: true,
      },
    },
    breadcrumbs: [
      {
        message: 'Opening ' + url,
        data: { otp: '123456', status: 429, from: encodeURIComponent(url) },
      },
    ],
  });
  expect(event.exception?.values?.[0]).toMatchObject({
    type: 'TypeError',
    stacktrace: { frames },
  });
  expect(event.message).toContain('Load failed');
  expect(event.request?.data).toMatchObject({
    method: 'submit',
    emailVerified: true,
  });
  expect(JSON.stringify(event)).not.toMatch(
    /hidden-token|123456|alice@example.org|hidden password|pair-secret/,
  );
});

it('scrubs serialized request bodies without leaking escaped or encoded password fragments', () => {
  const event = scrubEvent({
    type: undefined,
    request: {
      data: JSON.stringify({
        newPassword: 'first"private-suffix',
        action: 'reset',
      }),
      url: 'https://web.test/?password=first%20private-suffix&tab=profile',
    },
  });
  expect(JSON.stringify(event)).not.toContain('private-suffix');
  expect(event.request?.url).toContain('tab=profile');
  expect(event.request?.data).toContain('reset');
});
