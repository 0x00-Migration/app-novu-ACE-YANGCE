/**
 * Dopame OS Agent Action handlers registered via `acde:actions`.
 * Loaded as a local static ESM module from `/.acde/web/_playground/acde-actions.js`
 * inside Dopame OS (`libacde` / `acdev dev`) across `/_setup`, `/`, and `/_playground`.
 */
import { actions } from 'acde:actions';

const JWT_STORAGE_KEY = 'self-hosted-jwt';

function getStoredJwt() {
  try {
    return window.localStorage.getItem(JWT_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

async function callActionBridge(actionName, args, call) {
  if (call?.signal?.aborted) {
    return { error: { code: 'cancelled', message: 'Action was cancelled before execution.' } };
  }

  const headers = { 'Content-Type': 'application/json' };
  const jwt = getStoredJwt();
  if (jwt) {
    headers.Authorization = `Bearer ${jwt}`;
  }

  try {
    const res = await fetch(`/api/actions/${encodeURIComponent(actionName)}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(args && typeof args === 'object' ? args : {}),
      signal: call?.signal,
    });
    const data = await res.json().catch(() => null);
    if (data && (data.ok === true || data.error)) {
      return data;
    }
    return {
      error: {
        code: `HTTP_${res.status}`,
        message: `Unexpected backend response (HTTP ${res.status})`,
      },
    };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { error: { code: 'cancelled', message: 'Action aborted by caller signal.' } };
    }
    return {
      error: {
        code: 'BRIDGE_ERROR',
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

if (actions && typeof actions.handle === 'function' && !window.__NOVU_ACDE_ACTIONS_REGISTERED__) {
  window.__NOVU_ACDE_ACTIONS_REGISTERED__ = true;

  actions.handle('create_inapp_workflow', async (args, call) => {
    if (!args || typeof args !== 'object') {
      return { error: { code: 'INVALID_ARGUMENT', message: 'Expected object arguments.' } };
    }
    call?.progress?.(0.25, 'Validating workflow parameters');
    return await callActionBridge('create_inapp_workflow', args, call);
  });

  actions.handle('trigger_notification', async (args, call) => {
    if (!args || typeof args !== 'object') {
      return { error: { code: 'INVALID_ARGUMENT', message: 'Expected object arguments.' } };
    }
    call?.progress?.(0.25, 'Dispatching workflow trigger');
    return await callActionBridge('trigger_notification', args, call);
  });

  actions.handle('list_inbox_notifications', async (args, call) => {
    if (!args || typeof args !== 'object') {
      return { error: { code: 'INVALID_ARGUMENT', message: 'Expected object arguments.' } };
    }
    return await callActionBridge('list_inbox_notifications', args, call);
  });

  actions.handle('update_subscriber_preference', async (args, call) => {
    if (!args || typeof args !== 'object') {
      return { error: { code: 'INVALID_ARGUMENT', message: 'Expected object arguments.' } };
    }
    return await callActionBridge('update_subscriber_preference', args, call);
  });

  actions.handle('get_service_health', async (args, call) => {
    return await callActionBridge('get_service_health', args || {}, call);
  });
}
