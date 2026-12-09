// Error log for the business registration flow.
// Sends only a stage, a fixed error code, a fixed field name and opaque IDs.
// Field values, phone numbers, verification codes and tokens are never sent.
(function (root) {
  const fields = new Set(['owner', 'business', 'address', 'phone', 'email', 'instagram', 'category', 'services', 'code']);
  const attemptKey = 'ping_business_registration_attempt';
  const attemptDays = 7;

  // Browser validation (shown before the form is sent) → error code.
  function validityCode(validity) {
    if (!validity) return 'invalid_value';
    if (validity.valueMissing) return 'missing_field';
    if (validity.typeMismatch || validity.patternMismatch || validity.badInput) return 'invalid_format';
    if (validity.tooShort) return 'too_short';
    if (validity.tooLong) return 'too_long';
    return 'invalid_value';
  }

  // Field name for an input, or null when it is not one of the known fields.
  function fieldName(element) {
    if (!element) return null;
    if (element.id === 'code') return 'code';
    if (element.id === 'business-address') return 'address';
    if (element.closest && element.closest('.services')) return 'services';
    return fields.has(element.name) ? element.name : null;
  }

  function smsRequestCode(error) {
    if (!error || error.status === undefined) return 'network_error';
    return error.status === 429 ? 'rate_limited' : 'send_failed';
  }

  // Supabase answers a wrong and an expired code with the same error code.
  // The page knows when the last code was sent; codes are valid for 5 minutes.
  function verifyCode(error, codeSentAt, now) {
    if (!error || (error.status === undefined && error.message !== 'missing_session')) return 'network_error';
    if (error.status === 429) return 'rate_limited';
    if (error.code === 'otp_expired' || error.code === 'invalid_otp' || error.status === 403) {
      return codeSentAt && now - codeSentAt > 5 * 60 * 1000 ? 'code_expired' : 'invalid_code';
    }
    return 'verify_failed';
  }

  function createCode(error) {
    if (!error) return 'server_error';
    if (error.message === 'missing_business') return 'save_failed';
    if (error.status === undefined) return 'network_error';
    if (error.status === 400) return 'invalid_registration';
    if (error.status === 401 || error.status === 403) return 'unauthorized';
    return 'server_error';
  }

  // One attempt ID per registration, kept across reloads for up to 7 days so
  // a later success is linked to earlier errors, also without a campaign.
  function loadAttempt(storage, newId, now) {
    try {
      const saved = JSON.parse(storage.getItem(attemptKey) || 'null');
      if (saved && /^[0-9a-f-]{36}$/i.test(saved.id) && saved.expires > now) return saved.id;
    } catch { /* Storage may be unavailable. */ }
    const id = newId();
    try {
      storage.setItem(attemptKey, JSON.stringify({id, expires: now + attemptDays * 86400000}));
    } catch { /* Storage may be unavailable. */ }
    return id;
  }

  function create({send, storage, newId, getVisit, now = () => Date.now(),
    sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), retries = 3}) {
    let attempt = loadAttempt(storage, newId, now());

    // Limited retry on network failures, rate limits and server errors. The
    // event ID stays the same, so the server stores each event once.
    async function deliver(body) {
      for (let round = 0; round < retries; round++) {
        try {
          await send(body);
          return true;
        } catch (error) {
          const retryable = error?.status === undefined || error.status === 429 || error.status >= 500;
          if (!retryable || round === retries - 1) return false;
          await sleep(1000 * 3 ** round);
        }
      }
      return false;
    }

    function report(stage, code, field = null) {
      const body = {
        action: 'error', event_id: newId(), attempt_id: attempt,
        visit_id: getVisit() || null, stage, code,
        ...(fields.has(field) ? {field} : {}),
      };
      return deliver(body);
    }

    return {
      get attemptId() { return attempt; },
      report,
      // Browser validation for one form: one event per invalid field.
      watchValidation(form, stage) {
        form.addEventListener('invalid', event => {
          void report(stage, stage === 'form' ? validityCode(event.target.validity) : 'invalid_format',
            fieldName(event.target));
        }, true);
      },
      finished() {
        try { storage.removeItem(attemptKey); } catch { /* Storage may be unavailable. */ }
        attempt = loadAttempt(storage, newId, now());
      },
    };
  }

  const api = {create, validityCode, fieldName, smsRequestCode, verifyCode, createCode, loadAttempt};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PingRegistrationErrors = api;
})(typeof window === 'undefined' ? globalThis : window);
