import type { IncomingMessage } from 'node:http';

const WORKFLOW_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export interface ActionBridgeResult {
  statusCode: number;
  payload: { ok: true; output: unknown } | { error: { code: string; message: string } };
}

function actionErr(statusCode: number, code: string, message: string): ActionBridgeResult {
  return { statusCode, payload: { error: { code, message } } };
}

function actionOk(output: unknown): ActionBridgeResult {
  return { statusCode: 200, payload: { ok: true, output } };
}

function extractBearerJwt(req: IncomingMessage): string | null {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string') return null;
  const m = auth.match(/^Bearer\s+(.+)$/i);
  return m?.[1]?.trim() || null;
}

async function apiJsonFetch(
  apiPort: number,
  urlPath: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {}
): Promise<{ status: number; ok: boolean; json: any }> {
  const res = await fetch(`http://127.0.0.1:${apiPort}${urlPath}`, {
    method: options.method || 'GET',
    headers: {
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, json };
}

interface ResolvedDevEnv {
  envId: string;
  applicationIdentifier: string;
  apiKey: string;
}

async function resolveDevEnvironment(apiPort: number, jwt: string): Promise<ResolvedDevEnv | ActionBridgeResult> {
  const authHeaders = { Authorization: `Bearer ${jwt}` };
  const envRes = await apiJsonFetch(apiPort, '/v1/environments', { headers: authHeaders });
  if (envRes.status === 401 || envRes.status === 403) {
    return actionErr(401, 'NOT_AUTHENTICATED', 'Novu session expired or invalid. Please sign in to Novu Dashboard.');
  }
  if (!envRes.ok) {
    return actionErr(502, 'UPSTREAM_ERROR', `Failed to load Novu environments (HTTP ${envRes.status})`);
  }

  const list: any[] = Array.isArray(envRes.json?.data) ? envRes.json.data : [];
  const devEnv = list.find((e) => String(e?.name || '').toLowerCase() === 'development') || list[0];
  if (!devEnv?._id || !devEnv?.identifier) {
    return actionErr(404, 'ENVIRONMENT_NOT_FOUND', 'No initialized Novu Development environment found.');
  }

  let apiKey = devEnv.apiKeys?.[0]?.key || '';
  if (!apiKey) {
    const keyRes = await apiJsonFetch(apiPort, '/v1/environments/api-keys', {
      headers: { ...authHeaders, 'Novu-Environment-Id': devEnv._id },
    });
    if (keyRes.ok) {
      apiKey = keyRes.json?.data?.[0]?.key || '';
    }
  }

  return {
    envId: String(devEnv._id),
    applicationIdentifier: String(devEnv.identifier),
    apiKey: String(apiKey),
  };
}

async function initInboxSession(
  apiPort: number,
  applicationIdentifier: string,
  subscriberId: string
): Promise<{ token: string; totalUnreadCount: number } | ActionBridgeResult> {
  const res = await apiJsonFetch(apiPort, '/v1/inbox/session', {
    method: 'POST',
    body: {
      applicationIdentifier,
      subscriberId,
    },
  });
  if (!res.ok || !res.json?.data?.token) {
    return actionErr(
      res.status >= 400 ? res.status : 502,
      'INBOX_SESSION_FAILED',
      res.json?.message || `Failed to initialize Novu inbox session (HTTP ${res.status})`
    );
  }
  return {
    token: String(res.json.data.token),
    totalUnreadCount: Number(res.json.data.totalUnreadCount ?? 0),
  };
}

export async function handleActionBridge(
  actionName: string,
  req: IncomingMessage,
  body: Record<string, unknown>,
  deps: {
    getApiPort: () => number | undefined;
    isCoreReady: () => boolean;
    buildStatusPayload: (refreshMongo: boolean) => Promise<any>;
  }
): Promise<ActionBridgeResult> {
  // 5. get_service_health works even when MongoDB is disconnected or unauthenticated
  if (actionName === 'get_service_health') {
    const refreshMongo = body.refreshMongo === undefined ? true : Boolean(body.refreshMongo);
    const status = await deps.buildStatusPayload(refreshMongo);
    return actionOk({
      novuReady: Boolean(status.novuReady),
      origin: status.origin,
      configSource: status.mongo?.source || 'unknown',
      mongo: status.mongo,
      redis: status.redis,
      services: status.services,
      checkedAt: status.checkedAt,
    });
  }

  const apiPort = deps.getApiPort();
  if (!apiPort || !deps.isCoreReady()) {
    return actionErr(
      503,
      'SERVICE_NOT_READY',
      'Novu core services or external MongoDB are not ready yet. Open /_setup to inspect or configure MongoDB.'
    );
  }

  const jwt = extractBearerJwt(req);
  if (!jwt) {
    return actionErr(
      401,
      'NOT_AUTHENTICATED',
      'Not signed in to Novu Dashboard. Please register or sign in at /auth/sign-in first.'
    );
  }

  const resolved = await resolveDevEnvironment(apiPort, jwt);
  if ('statusCode' in resolved) return resolved;

  const envHeaders = {
    Authorization: `Bearer ${jwt}`,
    'Novu-Environment-Id': resolved.envId,
  };

  if (actionName === 'create_inapp_workflow') {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const workflowId = typeof body.workflowId === 'string' ? body.workflowId.trim() : '';
    const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
    const msgBody = typeof body.body === 'string' ? body.body.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';

    if (!name || name.length > 120) {
      return actionErr(400, 'INVALID_ARGUMENT', 'Field "name" must be a non-empty string (<= 120 chars).');
    }
    if (!WORKFLOW_ID_RE.test(workflowId)) {
      return actionErr(
        400,
        'INVALID_ARGUMENT',
        'Field "workflowId" must match ^[a-z0-9][a-z0-9_-]{0,63}$.'
      );
    }
    if (!subject && !msgBody) {
      return actionErr(400, 'INVALID_ARGUMENT', 'At least one of "subject" or "body" must be non-empty.');
    }

    const createRes = await apiJsonFetch(apiPort, '/v2/workflows', {
      method: 'POST',
      headers: envHeaders,
      body: {
        name,
        workflowId,
        description,
        __source: 'dashboard',
        active: true,
        steps: [
          {
            type: 'in_app',
            name: 'In-App Step',
            controlValues: {
              subject,
              body: msgBody,
            },
          },
        ],
      },
    });

    if (!createRes.ok) {
      const msg = Array.isArray(createRes.json?.message)
        ? createRes.json.message.join('; ')
        : createRes.json?.message || `Failed to create workflow (HTTP ${createRes.status})`;
      return actionErr(
        createRes.status === 409 ? 409 : 400,
        createRes.status === 409 ? 'WORKFLOW_EXISTS' : 'CREATE_WORKFLOW_FAILED',
        String(msg)
      );
    }

    const wf = createRes.json?.data || {};
    return actionOk({
      id: String(wf._id || ''),
      workflowId: String(wf.workflowId || workflowId),
      name: String(wf.name || name),
      active: Boolean(wf.active ?? true),
      status: String(wf.status || 'ACTIVE'),
      stepsCount: Array.isArray(wf.steps) ? wf.steps.length : 1,
    });
  }

  if (actionName === 'trigger_notification') {
    const workflowId = typeof body.workflowId === 'string' ? body.workflowId.trim() : '';
    const subscriberId = typeof body.subscriberId === 'string' ? body.subscriberId.trim() : '';
    const payload =
      body.payload !== undefined && typeof body.payload === 'object' && body.payload !== null && !Array.isArray(body.payload)
        ? (body.payload as Record<string, unknown>)
        : {};

    if (!workflowId) {
      return actionErr(400, 'INVALID_ARGUMENT', 'Field "workflowId" must be a non-empty string.');
    }
    if (!subscriberId) {
      return actionErr(400, 'INVALID_ARGUMENT', 'Field "subscriberId" must be a non-empty string.');
    }
    if (!resolved.apiKey) {
      return actionErr(500, 'API_KEY_MISSING', 'Could not resolve Development environment API Key.');
    }

    const trigRes = await apiJsonFetch(apiPort, '/v1/events/trigger', {
      method: 'POST',
      headers: { Authorization: `ApiKey ${resolved.apiKey}` },
      body: {
        name: workflowId,
        to: { subscriberId },
        payload,
      },
    });

    if (!trigRes.ok) {
      return actionErr(
        trigRes.status >= 400 ? trigRes.status : 502,
        'TRIGGER_FAILED',
        String(trigRes.json?.message || `Trigger failed (HTTP ${trigRes.status})`)
      );
    }

    const data = trigRes.json?.data || {};
    return actionOk({
      acknowledged: Boolean(data.acknowledged ?? true),
      transactionId: String(data.transactionId || ''),
      status: String(data.status || 'processed'),
      workflowId,
      subscriberId,
    });
  }

  if (actionName === 'list_inbox_notifications') {
    const subscriberId = typeof body.subscriberId === 'string' ? body.subscriberId.trim() : '';
    if (!subscriberId) {
      return actionErr(400, 'INVALID_ARGUMENT', 'Field "subscriberId" must be a non-empty string.');
    }
    const rawLimit = body.limit === undefined ? 20 : Number(body.limit);
    const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.floor(rawLimit))) : 20;

    const session = await initInboxSession(apiPort, resolved.applicationIdentifier, subscriberId);
    if ('statusCode' in session) return session;

    const inboxHeaders = { Authorization: `Bearer ${session.token}` };
    let query = `/v1/inbox/notifications?limit=${limit}&offset=0`;
    if (typeof body.read === 'boolean') {
      query += `&read=${body.read}`;
    }

    const [listRes, countRes] = await Promise.all([
      apiJsonFetch(apiPort, query, { headers: inboxHeaders }),
      apiJsonFetch(apiPort, `/v1/inbox/notifications/count?filters=${encodeURIComponent(JSON.stringify([{ read: false }]))}`, {
        headers: inboxHeaders,
      }),
    ]);

    if (!listRes.ok) {
      return actionErr(
        listRes.status >= 400 ? listRes.status : 502,
        'INBOX_LIST_FAILED',
        String(listRes.json?.message || `Failed to list inbox notifications (HTTP ${listRes.status})`)
      );
    }

    const rawItems: any[] = Array.isArray(listRes.json?.data) ? listRes.json.data : [];
    const notifications = rawItems.map((n) => ({
      id: String(n.id || n._id || ''),
      subject: n.subject || '',
      body: n.body || '',
      isRead: Boolean(n.isRead),
      createdAt: n.createdAt || '',
    }));

    const unreadCount = Number(
      countRes.json?.data?.[0]?.count ?? session.totalUnreadCount ?? notifications.filter((n) => !n.isRead).length
    );

    return actionOk({
      subscriberId,
      unreadCount,
      totalCount: notifications.length,
      notifications,
    });
  }

  if (actionName === 'update_subscriber_preference') {
    const subscriberId = typeof body.subscriberId === 'string' ? body.subscriberId.trim() : '';
    const workflowId = typeof body.workflowId === 'string' ? body.workflowId.trim() : '';
    if (!subscriberId) {
      return actionErr(400, 'INVALID_ARGUMENT', 'Field "subscriberId" must be a non-empty string.');
    }
    if (!workflowId) {
      return actionErr(400, 'INVALID_ARGUMENT', 'Field "workflowId" must be a non-empty string.');
    }
    if (typeof body.enabled !== 'boolean') {
      return actionErr(400, 'INVALID_ARGUMENT', 'Field "enabled" must be a boolean.');
    }

    const session = await initInboxSession(apiPort, resolved.applicationIdentifier, subscriberId);
    if ('statusCode' in session) return session;

    const patchRes = await apiJsonFetch(
      apiPort,
      `/v1/inbox/preferences/${encodeURIComponent(workflowId)}`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${session.token}` },
        body: { in_app: body.enabled },
      }
    );

    if (!patchRes.ok) {
      return actionErr(
        patchRes.status >= 400 ? patchRes.status : 502,
        'PREFERENCE_UPDATE_FAILED',
        String(patchRes.json?.message || `Failed to update subscriber preference (HTTP ${patchRes.status})`)
      );
    }

    const pref = patchRes.json?.data || patchRes.json || {};
    return actionOk({
      subscriberId,
      workflowId,
      enabled: Boolean(pref.channels?.in_app ?? body.enabled),
      channels: pref.channels || { in_app: body.enabled },
    });
  }

  return actionErr(404, 'UNKNOWN_ACTION', `Unknown action: ${actionName}`);
}
