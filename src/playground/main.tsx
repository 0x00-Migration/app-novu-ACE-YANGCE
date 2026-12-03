import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Bell,
  Inbox,
  InboxContent,
  NovuProvider,
  useCounts,
  useNotifications,
  useNovu,
  usePreferences,
} from '@novu/react';
import {
  DEFAULT_BODY,
  DEFAULT_SUBJECT,
  DEFAULT_SUBSCRIBER_ID,
  getPresetSubscribers,
  getPresetWorkflowTemplates,
  LANG_STORAGE_KEY,
  PLAYGROUND_I18N,
  resolveInitialPlaygroundLang,
  type PlaygroundLang,
  type SubscriberRole,
  type WorkflowTemplateDef,
} from './i18n';

const JWT_STORAGE_KEY = 'self-hosted-jwt';
const CUSTOM_SUBS_STORAGE_KEY = 'dopame-novu-custom-subscribers';
const LATENCY_STORAGE_KEY = 'dopame-novu-latency-samples';

interface NovuEnvironment {
  _id: string;
  name: string;
  identifier: string;
  apiKeys?: Array<{ key: string }>;
}

interface NovuWorkflowSummary {
  _id: string;
  workflowId: string;
  name: string;
  description?: string;
  status?: string;
  active?: boolean;
  stepTypeOverviews?: string[];
  steps?: Array<{
    type?: string;
    name?: string;
    controls?: { values?: { subject?: string; body?: string } };
  }>;
}

interface TriggerLogEntry {
  id: string;
  workflowId: string;
  subscriberId: string;
  transactionId?: string;
  triggeredAt: number;
  triggeredAtText: string;
  status: 'ok' | 'error';
  message: string;
  deliveredLatencyMs?: number;
}

interface BroadcastResultRow {
  subscriberId: string;
  transactionId: string;
  triggerStatus: 'ok' | 'error';
  deliveryState: 'delivered' | 'filtered' | 'failed' | 'pending';
  detailText: string;
  triggerLatencyMs: number;
}

interface AnalyticsNotificationItem {
  id: string;
  transactionId: string;
  workflowName: string;
  workflowId: string;
  subscriberId: string;
  createdAt: string;
  outcome: 'delivered' | 'filtered' | 'failed' | 'pending';
  jobStatus: string;
  details: string[];
}

function getStoredJwt(): string | null {
  try {
    return window.localStorage.getItem(JWT_STORAGE_KEY);
  } catch {
    return null;
  }
}

function loadCustomSubscribers(): SubscriberRole[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_SUBS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s) => s && typeof s.id === 'string' && s.id.trim())
      .map((s) => ({
        id: s.id.trim(),
        label: String(s.label || s.id).trim(),
        role: 'Custom',
        isCustom: true,
      }));
  } catch {
    return [];
  }
}

function loadLatencySamples(): number[] {
  try {
    const raw = window.localStorage.getItem(LATENCY_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((n) => typeof n === 'number' && Number.isFinite(n)) : [];
  } catch {
    return [];
  }
}

function classifyNotificationOutcome(item: any): {
  outcome: 'delivered' | 'filtered' | 'failed' | 'pending';
  jobStatus: string;
  details: string[];
} {
  const jobs: any[] = Array.isArray(item?.jobs) ? item.jobs : [];
  const inAppJob = jobs.find((j) => j.type === 'in_app') || jobs[0];
  if (!inAppJob) {
    return { outcome: 'pending', jobStatus: 'queued', details: [] };
  }
  const details: string[] = (inAppJob.executionDetails || [])
    .map((d: any) => String(d?.detail || ''))
    .filter(Boolean);
  const status = String(inAppJob.status || 'pending').toLowerCase();
  const detailJoined = details.join(' | ').toLowerCase();

  if (
    detailJoined.includes('preference') ||
    detailJoined.includes('filtered') ||
    detailJoined.includes('skipped') ||
    status === 'canceled'
  ) {
    return { outcome: 'filtered', jobStatus: status, details };
  }
  if (status === 'completed' || detailJoined.includes('message sent') || detailJoined.includes('message created')) {
    return { outcome: 'delivered', jobStatus: status, details };
  }
  if (status === 'failed') {
    return { outcome: 'failed', jobStatus: status, details };
  }
  return { outcome: 'pending', jobStatus: status, details };
}

interface LiveInboxPanelProps {
  lang: PlaygroundLang;
  applicationIdentifier: string;
  subscriberId: string;
  subscriberLabel: string;
  onNotificationReceived: (notification: any) => void;
  onSocketStatusChange: (status: 'connecting' | 'connected' | 'disconnected') => void;
  latestArrivalLatencyMs: number | null;
}

function LiveInboxInner({
  lang,
  applicationIdentifier,
  subscriberId,
  subscriberLabel,
  onNotificationReceived,
  onSocketStatusChange,
  latestArrivalLatencyMs,
}: LiveInboxPanelProps) {
  const t = PLAYGROUND_I18N[lang].inbox;
  const novu = useNovu();
  const { counts, refetch: refetchCounts } = useCounts({ filters: [{ read: false }] });
  const { notifications, refetch: refetchNotifications } = useNotifications();
  const { preferences, refetch: refetchPreferences } = usePreferences();

  const [socketState, setSocketState] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [recentBanner, setRecentBanner] = useState<string>('');
  const [togglingWorkflowId, setTogglingWorkflowId] = useState<string | null>(null);
  const inboxMountRef = useRef<HTMLDivElement | null>(null);
  const langRef = useRef<PlaygroundLang>(lang);
  langRef.current = lang;

  const unreadCount = counts?.[0]?.count ?? 0;

  // Ensure any icon-only buttons rendered by @novu/js/ui inside Inbox have localized accessible names
  useEffect(() => {
    const patchInboxA11y = () => {
      const tr = PLAYGROUND_I18N[lang].inbox;
      const roots: Array<ParentNode> = [];
      if (inboxMountRef.current) roots.push(inboxMountRef.current);
      const bellWrap = document.getElementById('pg-bell-wrapper');
      if (bellWrap) roots.push(bellWrap);

      const walk = (root: ParentNode) => {
        const btns = root.querySelectorAll('button');
        btns.forEach((b, idx) => {
          const patched = b.getAttribute('data-dopame-a11y') === '1';
          if (patched || (!b.getAttribute('aria-label') && !b.getAttribute('aria-labelledby') && !(b.textContent || '').trim())) {
            const cls = String(b.className || '');
            let label: string;
            if (cls.includes('bell') || b.closest('#pg-bell-wrapper')) {
              label = tr.bellAria(unreadCount);
            } else if (cls.includes('preferences') || cls.includes('gear') || cls.includes('settings')) {
              label = tr.prefsIconAria;
            } else if (cls.includes('more') || cls.includes('dots')) {
              label = tr.moreIconAria;
            } else {
              label = tr.actionIconAria(idx + 1);
            }
            b.setAttribute('aria-label', label);
            b.setAttribute('data-dopame-a11y', '1');
          }
        });
        root.querySelectorAll('*').forEach((el) => {
          if ((el as HTMLElement).shadowRoot) {
            walk((el as HTMLElement).shadowRoot!);
          }
        });
      };
      roots.forEach(walk);
    };

    patchInboxA11y();
    const timer = window.setInterval(patchInboxA11y, 1000);
    return () => window.clearInterval(timer);
  }, [lang, unreadCount, subscriberId]);

  useEffect(() => {
    setSocketState('connecting');
    setRecentBanner('');
    onSocketStatusChange('connecting');

    const offConnect = novu.on('socket.connect.resolved', ({ error }: any) => {
      if (error) {
        setSocketState('disconnected');
        onSocketStatusChange('disconnected');
      } else {
        setSocketState('connected');
        onSocketStatusChange('connected');
      }
    });

    const offDisconnect = novu.on('socket.disconnect.resolved', () => {
      setSocketState('disconnected');
      onSocketStatusChange('disconnected');
    });

    const offReceived = novu.on('notifications.notification_received', ({ result }: any) => {
      setSocketState('connected');
      onSocketStatusChange('connected');
      const subject = result?.subject || result?.body || PLAYGROUND_I18N[langRef.current].inbox.newNotifFallback;
      const body = result?.body && result?.subject ? ` — ${result.body}` : '';
      setRecentBanner(`${subject}${body}`);
      onNotificationReceived(result);
      void refetchCounts();
      void refetchNotifications();
    });

    const offUnread = novu.on('notifications.unread_count_changed', () => {
      void refetchCounts();
    });

    const poll = window.setInterval(() => {
      const sock = (novu as any)?.socket;
      if (sock?.connected || sock?.isConnected) {
        setSocketState('connected');
        onSocketStatusChange('connected');
      }
    }, 800);

    return () => {
      window.clearInterval(poll);
      offConnect?.();
      offDisconnect?.();
      offReceived?.();
      offUnread?.();
    };
  }, [novu, subscriberId, applicationIdentifier, onNotificationReceived, onSocketStatusChange, refetchCounts, refetchNotifications]);

  const workflowPrefs = useMemo(
    () => (preferences || []).filter((p: any) => p.level === 'template' && p.workflow),
    [preferences]
  );

  const handleTogglePreference = async (pref: any) => {
    const wfId = pref.workflow?.identifier || pref.workflow?.id;
    if (!wfId) return;
    setTogglingWorkflowId(wfId);
    try {
      const nextInApp = !Boolean(pref.channels?.in_app);
      await pref.update({ channels: { in_app: nextInApp } });
      await refetchPreferences();
    } catch (err) {
      console.error('Failed to update subscriber preference:', err);
    } finally {
      setTogglingWorkflowId(null);
    }
  };

  const latestNotif = notifications?.[0];

  return (
    <section className="pg-card" aria-labelledby="inbox-panel-title">
      <div className="pg-card-head">
        <div>
          <h2 id="inbox-panel-title">{t.title}</h2>
          <p className="pg-card-sub">
            {t.subtitlePrefix}
            <strong>{subscriberLabel}</strong> (<code>{subscriberId}</code>) {t.subtitleSuffix}
          </p>
        </div>
        <div id="pg-bell-wrapper" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Inbox
            applicationIdentifier={applicationIdentifier}
            subscriberId={subscriberId}
            backendUrl={window.location.origin}
            socketUrl={window.location.origin}
          >
            <Bell />
          </Inbox>
        </div>
      </div>

      <div className="pg-inbox-toolbar" role="status" aria-live="polite">
        <div className="pg-inbox-stats">
          <span
            id="pg-ws-status"
            className={`pg-pill ${
              socketState === 'connected'
                ? 'pg-pill-ok'
                : socketState === 'connecting'
                  ? 'pg-pill-info'
                  : 'pg-pill-warn'
            }`}
          >
            {socketState === 'connected'
              ? t.wsConnected
              : socketState === 'connecting'
                ? t.wsConnecting
                : t.wsDisconnected}
          </span>
          <span id="pg-unread-count" className="pg-pill pg-pill-info">
            {t.unreadLabel(unreadCount)}
          </span>
          <span id="pg-total-count" className="pg-pill pg-pill-info">
            {t.totalLabel(notifications?.length ?? 0)}
          </span>
          {latestArrivalLatencyMs !== null && (
            <span id="pg-latency-badge" className="pg-pill pg-pill-ok">
              {t.latencyLabel(latestArrivalLatencyMs)}
            </span>
          )}
        </div>
        <button
          id="btn-refresh-inbox"
          type="button"
          className="pg-btn pg-btn-secondary pg-btn-sm"
          aria-label={t.syncBtnAria}
          onClick={() => {
            void refetchCounts();
            void refetchNotifications();
            void refetchPreferences();
          }}
        >
          {t.syncBtn}
        </button>
      </div>

      {recentBanner && (
        <div
          id="pg-realtime-toast"
          className="pg-feedback pg-feedback-ok"
          style={{ marginBottom: '10px' }}
          role="status"
          aria-live="assertive"
        >
          {t.realtimeReceivedPrefix}
          {recentBanner}
        </div>
      )}

      <div
        ref={inboxMountRef}
        className="pg-inbox-mount"
        id="pg-novu-inbox-container"
        aria-label={t.inboxContainerAria(subscriberId)}
      >
        <Inbox
          applicationIdentifier={applicationIdentifier}
          subscriberId={subscriberId}
          backendUrl={window.location.origin}
          socketUrl={window.location.origin}
        >
          <InboxContent />
        </Inbox>
      </div>

      <div className="pg-semantic-box" aria-labelledby="pg-semantic-title">
        <h3 id="pg-semantic-title">
          {t.semanticTitlePrefix}
          <code>{subscriberId}</code>
          {t.semanticTitleSuffix}
        </h3>
        <div id="pg-latest-notification" role="status" aria-live="polite">
          {t.latestNotifLabel}
          {latestNotif ? (
            <strong>
              {latestNotif.subject || t.untitled} — {latestNotif.body || ''}
            </strong>
          ) : (
            <span>{t.noNotifsYet}</span>
          )}
        </div>

        <div style={{ marginTop: '8px' }}>
          <span>{t.prefHeading}</span>
          {workflowPrefs.length === 0 ? (
            <p style={{ margin: '6px 0 0', color: 'var(--text-muted)', fontSize: '12px' }}>{t.prefEmpty}</p>
          ) : (
            <ul className="pg-pref-list" id="pg-pref-list">
              {workflowPrefs.map((pref: any) => {
                const wf = pref.workflow;
                const wfIdentifier = wf.identifier || wf.id;
                const enabled = Boolean(pref.channels?.in_app);
                return (
                  <li key={wf.id} className="pg-pref-item" data-workflow-id={wfIdentifier}>
                    <div>
                      <strong>{wf.name}</strong>{' '}
                      <code style={{ fontSize: '11px' }}>{wfIdentifier}</code>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span
                        className={`pg-pill ${enabled ? 'pg-pill-ok' : 'pg-pill-warn'}`}
                        data-pref-status={enabled ? 'enabled' : 'disabled'}
                      >
                        {enabled ? t.prefStatusOn : t.prefStatusOff}
                      </span>
                      <button
                        type="button"
                        className="pg-btn pg-btn-secondary pg-btn-sm"
                        disabled={togglingWorkflowId === wfIdentifier}
                        aria-label={t.prefToggleAria(subscriberId, wf.name, wfIdentifier, enabled)}
                        onClick={() => void handleTogglePreference(pref)}
                      >
                        {togglingWorkflowId === wfIdentifier
                          ? t.prefUpdating
                          : enabled
                            ? t.prefDisable
                            : t.prefEnable}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

type PlaygroundTab = 'sandbox' | 'templates' | 'analytics';

function PlaygroundApp() {
  const [lang, setLang] = useState<PlaygroundLang>(() => resolveInitialPlaygroundLang());
  const i18n = PLAYGROUND_I18N[lang];

  const [activeTab, setActiveTab] = useState<PlaygroundTab>('sandbox');
  const [jwt, setJwt] = useState<string | null>(() => getStoredJwt());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [environments, setEnvironments] = useState<NovuEnvironment[]>([]);
  const [selectedEnvId, setSelectedEnvId] = useState<string>('');
  const [apiKey, setApiKey] = useState<string>('');
  const [workflows, setWorkflows] = useState<NovuWorkflowSummary[]>([]);

  // Feature 1: Multi-subscriber state + Broadcast
  const [customSubscribers, setCustomSubscribers] = useState<SubscriberRole[]>(() => loadCustomSubscribers());
  const presetSubscribers = useMemo(() => getPresetSubscribers(lang), [lang]);
  const presetTemplates = useMemo(() => getPresetWorkflowTemplates(lang), [lang]);
  const allSubscribers = useMemo(
    () => [...presetSubscribers, ...customSubscribers],
    [presetSubscribers, customSubscribers]
  );
  const [newSubId, setNewSubId] = useState('');
  const [newSubLabel, setNewSubLabel] = useState('');
  const [subscriberInput, setSubscriberInput] = useState(DEFAULT_SUBSCRIBER_ID);
  const [activeSubscriberId, setActiveSubscriberId] = useState(DEFAULT_SUBSCRIBER_ID);
  const [broadcastTargets, setBroadcastTargets] = useState<string[]>(['alice-ops', 'bob-pm', 'carol-dev']);
  const [broadcasting, setBroadcasting] = useState(false);
  const [broadcastResults, setBroadcastResults] = useState<BroadcastResultRow[]>([]);

  // Trigger panel state
  const [selectedWorkflowId, setSelectedWorkflowId] = useState('');
  const [subject, setSubject] = useState(() => DEFAULT_SUBJECT[resolveInitialPlaygroundLang()]);
  const [body, setBody] = useState(() => DEFAULT_BODY[resolveInitialPlaygroundLang()]);
  const [extraPayload, setExtraPayload] = useState('{}');
  const [triggering, setTriggering] = useState(false);
  const [triggerFeedback, setTriggerFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [triggerHistory, setTriggerHistory] = useState<TriggerLogEntry[]>([]);
  const [activityText, setActivityText] = useState<string>('');
  const [socketStatus, setSocketStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [latestArrivalLatencyMs, setLatestArrivalLatencyMs] = useState<number | null>(null);
  const [latencySamples, setLatencySamples] = useState<number[]>(() => loadLatencySamples());

  // Feature 3: Templates & JSON Import/Export state
  const [creatingTemplateId, setCreatingTemplateId] = useState<string | null>(null);
  const [templateFeedback, setTemplateFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [exportJsonText, setExportJsonText] = useState('');
  const [importJsonText, setImportJsonText] = useState('');
  const [importing, setImporting] = useState(false);
  const [ioFeedback, setIoFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Feature 4: Analytics state
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsItems, setAnalyticsItems] = useState<AnalyticsNotificationItem[]>([]);
  const [analyticsFilter, setAnalyticsFilter] = useState<'all' | 'delivered' | 'filtered' | 'failed'>('all');
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  const lastTriggerTimeRef = useRef<number | null>(null);
  const langRef = useRef<PlaygroundLang>(lang);
  langRef.current = lang;

  useEffect(() => {
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
    document.title = PLAYGROUND_I18N[lang].pageTitle;
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {}
  }, [lang]);

  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === LANG_STORAGE_KEY && (ev.newValue === 'en' || ev.newValue === 'zh')) {
        setLang(ev.newValue);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const handleToggleLang = () => {
    const next: PlaygroundLang = lang === 'en' ? 'zh' : 'en';
    setSubject((prev) => (prev === DEFAULT_SUBJECT[lang] ? DEFAULT_SUBJECT[next] : prev));
    setBody((prev) => (prev === DEFAULT_BODY[lang] ? DEFAULT_BODY[next] : prev));
    setLang(next);
  };

  const selectedEnv = useMemo(
    () => environments.find((e) => e._id === selectedEnvId) || environments[0] || null,
    [environments, selectedEnvId]
  );

  const activeSubObj = useMemo(
    () => allSubscribers.find((s) => s.id === activeSubscriberId) || { id: activeSubscriberId, label: activeSubscriberId, role: 'Custom' },
    [allSubscribers, activeSubscriberId]
  );

  const loadWorkspaceData = useCallback(async () => {
    const tr = PLAYGROUND_I18N[langRef.current].states;
    const token = getStoredJwt();
    setJwt(token);
    if (!token) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const envRes = await fetch('/v1/environments', { headers, cache: 'no-store' });
      if (envRes.status === 401) {
        setJwt(null);
        setLoading(false);
        return;
      }
      if (!envRes.ok) {
        throw new Error(tr.envFetchErr(envRes.status));
      }
      const envJson = await envRes.json();
      const envList: NovuEnvironment[] = Array.isArray(envJson?.data) ? envJson.data : [];
      setEnvironments(envList);

      const devEnv = envList.find((e) => e.name?.toLowerCase() === 'development') || envList[0] || null;
      if (!devEnv) {
        throw new Error(tr.noDevEnv);
      }
      setSelectedEnvId((prev) => prev || devEnv._id);

      const envHeaders = {
        Authorization: `Bearer ${token}`,
        'Novu-Environment-Id': devEnv._id,
      };

      let resolvedKey = devEnv.apiKeys?.[0]?.key || '';
      if (!resolvedKey) {
        const keyRes = await fetch('/v1/environments/api-keys', { headers: envHeaders, cache: 'no-store' });
        if (keyRes.ok) {
          const keyJson = await keyRes.json();
          resolvedKey = keyJson?.data?.[0]?.key || '';
        }
      }
      setApiKey(resolvedKey);

      const wfRes = await fetch('/v2/workflows?limit=50&offset=0', { headers: envHeaders, cache: 'no-store' });
      if (wfRes.ok) {
        const wfJson = await wfRes.json();
        const list: NovuWorkflowSummary[] = wfJson?.data?.workflows || wfJson?.data || [];
        setWorkflows(list);
        if (list.length > 0) {
          setSelectedWorkflowId((prev) => {
            if (prev && list.some((w) => w.workflowId === prev)) return prev;
            const inAppWf = list.find(
              (w) =>
                (w.stepTypeOverviews || []).includes('in_app') ||
                (w.steps || []).some((s) => s.type === 'in_app')
            );
            return (inAppWf || list[0])!.workflowId;
          });
        }
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  const handleNotificationReceived = useCallback((notification: any) => {
    const now = Date.now();
    const sentAt = lastTriggerTimeRef.current;
    if (sentAt) {
      const latency = Math.max(1, now - sentAt);
      setLatestArrivalLatencyMs(latency);
      setLatencySamples((prev) => {
        const next = [...prev, latency].slice(-50);
        try {
          window.localStorage.setItem(LATENCY_STORAGE_KEY, JSON.stringify(next));
        } catch {}
        return next;
      });
      setTriggerHistory((prev) =>
        prev.map((item, idx) =>
          idx === 0 && item.deliveredLatencyMs === undefined
            ? { ...item, deliveredLatencyMs: latency }
            : item
        )
      );
      lastTriggerTimeRef.current = null;
    }
    console.log('[novu-playground] notification received:', notification);
  }, []);

  const selectActiveSubscriber = (subId: string) => {
    const clean = subId.trim() || DEFAULT_SUBSCRIBER_ID;
    setSubscriberInput(clean);
    setActiveSubscriberId(clean);
    setLatestArrivalLatencyMs(null);
  };

  const handleAddCustomSubscriber = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = newSubId.trim().replace(/\s+/g, '-');
    if (!cleanId) return;
    if (allSubscribers.some((s) => s.id === cleanId)) {
      selectActiveSubscriber(cleanId);
      setNewSubId('');
      setNewSubLabel('');
      return;
    }
    const nextEntry: SubscriberRole = {
      id: cleanId,
      label: newSubLabel.trim() || cleanId,
      role: 'Custom',
      isCustom: true,
    };
    const nextCustom = [...customSubscribers, nextEntry];
    setCustomSubscribers(nextCustom);
    try {
      window.localStorage.setItem(CUSTOM_SUBS_STORAGE_KEY, JSON.stringify(nextCustom));
    } catch {}
    setBroadcastTargets((prev) => (prev.includes(cleanId) ? prev : [...prev, cleanId]));
    selectActiveSubscriber(cleanId);
    setNewSubId('');
    setNewSubLabel('');
  };

  const toggleBroadcastTarget = (subId: string) => {
    setBroadcastTargets((prev) =>
      prev.includes(subId) ? prev.filter((id) => id !== subId) : [...prev, subId]
    );
  };

  const parseExtraPayloadJson = (): Record<string, unknown> | null => {
    try {
      const trimmed = extraPayload.trim();
      if (!trimmed) return {};
      const parsed = JSON.parse(trimmed);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return null;
      }
      return parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  };

  const handleTrigger = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = i18n.sandbox;
    if (!selectedWorkflowId) {
      setTriggerFeedback({ kind: 'err', text: t.errSelectWorkflow });
      return;
    }
    if (!apiKey) {
      setTriggerFeedback({ kind: 'err', text: t.errNoApiKey });
      return;
    }

    const parsedExtra = parseExtraPayloadJson();
    if (parsedExtra === null) {
      setTriggerFeedback({ kind: 'err', text: t.errBadJson });
      return;
    }

    setTriggering(true);
    setTriggerFeedback(null);
    const triggeredAt = Date.now();
    lastTriggerTimeRef.current = triggeredAt;

    try {
      const res = await fetch('/v1/events/trigger', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `ApiKey ${apiKey}`,
        },
        body: JSON.stringify({
          name: selectedWorkflowId,
          to: { subscriberId: activeSubscriberId },
          payload: { subject, body, ...parsedExtra },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.message || `HTTP ${res.status}`);
      }
      const txId = json?.data?.transactionId || 'unknown';
      const entry: TriggerLogEntry = {
        id: `${triggeredAt}-${txId}`,
        workflowId: selectedWorkflowId,
        subscriberId: activeSubscriberId,
        transactionId: txId,
        triggeredAt,
        triggeredAtText: new Date(triggeredAt).toLocaleTimeString(),
        status: 'ok',
        message: t.queuedMsg(Boolean(json?.data?.acknowledged ?? true)),
      };
      setTriggerHistory((prev) => [entry, ...prev].slice(0, 15));
      setTriggerFeedback({
        kind: 'ok',
        text: t.triggerOk(txId),
      });
    } catch (err) {
      lastTriggerTimeRef.current = null;
      const msg = err instanceof Error ? err.message : String(err);
      setTriggerHistory((prev) =>
        [
          {
            id: String(triggeredAt),
            workflowId: selectedWorkflowId,
            subscriberId: activeSubscriberId,
            triggeredAt,
            triggeredAtText: new Date(triggeredAt).toLocaleTimeString(),
            status: 'error' as const,
            message: msg,
          },
          ...prev,
        ].slice(0, 15)
      );
      setTriggerFeedback({ kind: 'err', text: t.triggerFail(msg) });
    } finally {
      setTriggering(false);
    }
  };

  // Feature 1: Multi-subscriber batch broadcast with live per-subscriber delivery/filter comparison
  const handleBatchBroadcast = async () => {
    const t = i18n.sandbox;
    if (!selectedWorkflowId || !apiKey) {
      setTriggerFeedback({ kind: 'err', text: t.errBroadcastReady });
      return;
    }
    if (broadcastTargets.length === 0) {
      setTriggerFeedback({ kind: 'err', text: t.errBroadcastEmpty });
      return;
    }
    const parsedExtra = parseExtraPayloadJson();
    if (parsedExtra === null) {
      setTriggerFeedback({ kind: 'err', text: t.errBadJson });
      return;
    }

    setBroadcasting(true);
    setTriggerFeedback(null);
    const initialRows: BroadcastResultRow[] = [];

    try {
      const triggered = await Promise.all(
        broadcastTargets.map(async (subId) => {
          const t0 = Date.now();
          try {
            const res = await fetch('/v1/events/trigger', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `ApiKey ${apiKey}`,
              },
              body: JSON.stringify({
                name: selectedWorkflowId,
                to: { subscriberId: subId },
                payload: { subject, body, ...parsedExtra },
              }),
            });
            const json = await res.json().catch(() => ({}));
            const elapsed = Date.now() - t0;
            if (!res.ok) {
              return {
                subscriberId: subId,
                transactionId: '—',
                triggerStatus: 'error' as const,
                deliveryState: 'failed' as const,
                detailText: json?.message || `HTTP ${res.status}`,
                triggerLatencyMs: elapsed,
              };
            }
            return {
              subscriberId: subId,
              transactionId: String(json?.data?.transactionId || ''),
              triggerStatus: 'ok' as const,
              deliveryState: 'pending' as const,
              detailText: t.broadcastQueued,
              triggerLatencyMs: elapsed,
            };
          } catch (err) {
            return {
              subscriberId: subId,
              transactionId: '—',
              triggerStatus: 'error' as const,
              deliveryState: 'failed' as const,
              detailText: err instanceof Error ? err.message : String(err),
              triggerLatencyMs: Date.now() - t0,
            };
          }
        })
      );

      initialRows.push(...triggered);
      setBroadcastResults(initialRows);

      // Wait briefly for Worker to process jobs, then query /v1/notifications to classify delivered vs filtered
      await new Promise((r) => setTimeout(r, 1800));
      const notifRes = await fetch('/v1/notifications?limit=50&page=0', {
        headers: { Authorization: `ApiKey ${apiKey}` },
        cache: 'no-store',
      });
      if (notifRes.ok) {
        const notifJson = await notifRes.json();
        const allNotifs: any[] = Array.isArray(notifJson?.data) ? notifJson.data : [];
        const updated = initialRows.map((row) => {
          if (row.triggerStatus === 'error' || !row.transactionId) return row;
          const match = allNotifs.find((n) => n.transactionId === row.transactionId);
          if (!match) return row;
          const cls = classifyNotificationOutcome(match);
          return {
            ...row,
            deliveryState: cls.outcome,
            detailText: cls.details.length > 0 ? cls.details[cls.details.length - 1]! : cls.jobStatus,
          };
        });
        setBroadcastResults(updated);
        const deliveredCount = updated.filter((r) => r.deliveryState === 'delivered').length;
        const filteredCount = updated.filter((r) => r.deliveryState === 'filtered').length;
        setTriggerFeedback({
          kind: 'ok',
          text: t.broadcastDone(updated.length, deliveredCount, filteredCount),
        });
      }
    } finally {
      setBroadcasting(false);
    }
  };

  const handleLoadActivity = async () => {
    if (!apiKey) return;
    try {
      const res = await fetch(
        `/v1/notifications?subscriberIds[]=${encodeURIComponent(activeSubscriberId)}&page=0`,
        {
          headers: { Authorization: `ApiKey ${apiKey}` },
          cache: 'no-store',
        }
      );
      const json = await res.json();
      const items = (json?.data || []).slice(0, 5).map((n: any) => ({
        transactionId: n.transactionId,
        template: n.template?.name || n.template?.triggers?.[0]?.identifier,
        createdAt: n.createdAt,
        jobs: (n.jobs || []).map((j: any) => ({
          type: j.type,
          status: j.status,
          details: (j.executionDetails || []).map((d: any) => d.detail),
        })),
      }));
      setActivityText(JSON.stringify(items, null, 2));
    } catch (err) {
      setActivityText(i18n.sandbox.activityFail(err instanceof Error ? err.message : String(err)));
    }
  };

  // Feature 3: One-click template creation + JSON Export/Import
  const createOrUpdateWorkflowViaApi = async (wf: {
    name: string;
    workflowId: string;
    description?: string;
    subject: string;
    body: string;
    active?: boolean;
  }): Promise<'created' | 'updated'> => {
    const tr = PLAYGROUND_I18N[langRef.current].templates;
    if (!jwt || !selectedEnv?._id) {
      throw new Error(tr.errNoSession);
    }
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${jwt}`,
      'Novu-Environment-Id': selectedEnv._id,
    };
    const payload = {
      name: wf.name,
      workflowId: wf.workflowId,
      description: wf.description || '',
      __source: 'dashboard',
      active: wf.active ?? true,
      steps: [
        {
          type: 'in_app',
          name: 'In-App Step',
          controlValues: {
            subject: wf.subject,
            body: wf.body,
          },
        },
      ],
    };

    const createRes = await fetch('/v2/workflows', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (createRes.ok) {
      return 'created';
    }
    if (createRes.status === 409) {
      const updateRes = await fetch(`/v2/workflows/${encodeURIComponent(wf.workflowId)}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          name: wf.name,
          workflowId: wf.workflowId,
          description: wf.description || '',
          active: wf.active ?? true,
          origin: 'novu-cloud',
          steps: [
            {
              type: 'in_app',
              name: 'In-App Step',
              controlValues: {
                subject: wf.subject,
                body: wf.body,
              },
            },
          ],
        }),
      });
      if (updateRes.ok) {
        return 'updated';
      }
      const errJson = await updateRes.json().catch(() => ({}));
      throw new Error(errJson?.message || tr.errUpdateWf(updateRes.status));
    }
    const errJson = await createRes.json().catch(() => ({}));
    throw new Error(
      Array.isArray(errJson?.message)
        ? errJson.message.join('; ')
        : errJson?.message || tr.errCreateWf(createRes.status)
    );
  };

  const handleCreateTemplate = async (tpl: WorkflowTemplateDef) => {
    const t = i18n.templates;
    setCreatingTemplateId(tpl.workflowId);
    setTemplateFeedback(null);
    try {
      const action = await createOrUpdateWorkflowViaApi({
        name: tpl.name,
        workflowId: tpl.workflowId,
        description: tpl.description,
        subject: tpl.subject,
        body: tpl.body,
        active: true,
      });
      await loadWorkspaceData();
      setSelectedWorkflowId(tpl.workflowId);
      setTemplateFeedback({
        kind: 'ok',
        text: t.templateSuccess(tpl.name, tpl.workflowId, action),
      });
    } catch (err) {
      setTemplateFeedback({
        kind: 'err',
        text: t.templateFail(err instanceof Error ? err.message : String(err)),
      });
    } finally {
      setCreatingTemplateId(null);
    }
  };

  const handleUseTemplateInSandbox = (tpl: WorkflowTemplateDef) => {
    setSelectedWorkflowId(tpl.workflowId);
    setExtraPayload(JSON.stringify(tpl.samplePayload, null, 2));
    setActiveTab('sandbox');
  };

  const handleExportWorkflowsJson = async () => {
    const t = i18n.templates;
    if (!jwt || !selectedEnv?._id) return;
    setIoFeedback(null);
    try {
      const headers = {
        Authorization: `Bearer ${jwt}`,
        'Novu-Environment-Id': selectedEnv._id,
      };
      const detailed = await Promise.all(
        workflows.map(async (wf) => {
          const res = await fetch(`/v2/workflows/${encodeURIComponent(wf.workflowId)}`, {
            headers,
            cache: 'no-store',
          });
          if (!res.ok) return null;
          const json = await res.json();
          const data = json?.data || {};
          const inAppStep = (data.steps || []).find((s: any) => s.type === 'in_app');
          return {
            workflowId: data.workflowId || wf.workflowId,
            name: data.name || wf.name,
            description: data.description || '',
            active: data.active ?? true,
            inApp: {
              subject: inAppStep?.controls?.values?.subject || '{{payload.subject}}',
              body: inAppStep?.controls?.values?.body || '{{payload.body}}',
            },
          };
        })
      );
      const bundle = {
        schema: 'dopame-novu-workflows/v1',
        exportedAt: new Date().toISOString(),
        environment: selectedEnv.name,
        workflows: detailed.filter(Boolean),
      };
      const text = JSON.stringify(bundle, null, 2);
      setExportJsonText(text);
      setIoFeedback({
        kind: 'ok',
        text: t.exportOk(bundle.workflows.length),
      });
    } catch (err) {
      setIoFeedback({
        kind: 'err',
        text: t.exportFail(err instanceof Error ? err.message : String(err)),
      });
    }
  };

  const handleDownloadExportJson = () => {
    if (!exportJsonText) return;
    const blob = new Blob([exportJsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `novu-workflows-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportWorkflowsJson = async () => {
    const t = i18n.templates;
    setIoFeedback(null);
    const raw = importJsonText.trim();
    if (!raw) {
      setIoFeedback({ kind: 'err', text: t.errImportEmpty });
      return;
    }

    let parsed: any;
    try {
      parsed = JSON.parse(raw);
    } catch {
      setIoFeedback({ kind: 'err', text: t.errImportSyntax });
      return;
    }

    const list: any[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.workflows)
        ? parsed.workflows
        : [];
    if (list.length === 0) {
      setIoFeedback({ kind: 'err', text: t.errImportNoArray });
      return;
    }

    setImporting(true);
    let created = 0;
    let updated = 0;
    const errors: string[] = [];

    try {
      for (const item of list) {
        const wfId = String(item?.workflowId || '').trim();
        const name = String(item?.name || '').trim();
        const subj = String(item?.inApp?.subject ?? item?.subject ?? '{{payload.subject}}').trim();
        const bdy = String(item?.inApp?.body ?? item?.body ?? '{{payload.body}}').trim();
        if (!wfId || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(wfId) || !name) {
          errors.push(t.errSkipInvalid(wfId));
          continue;
        }
        try {
          const op = await createOrUpdateWorkflowViaApi({
            workflowId: wfId,
            name,
            description: String(item?.description || ''),
            subject: subj || '{{payload.subject}}',
            body: bdy || '{{payload.body}}',
            active: item?.active !== false,
          });
          if (op === 'created') created++;
          else updated++;
        } catch (err) {
          errors.push(`${wfId}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      await loadWorkspaceData();
      setIoFeedback({
        kind: errors.length > 0 && created + updated === 0 ? 'err' : 'ok',
        text: t.importDone(created, updated, errors.length, errors),
      });
    } finally {
      setImporting(false);
    }
  };

  // Feature 4: Load Delivery & Preference-Filter Analytics
  const loadAnalytics = useCallback(async () => {
    if (!apiKey) return;
    const tr = PLAYGROUND_I18N[langRef.current].analytics;
    setAnalyticsLoading(true);
    setAnalyticsError(null);
    try {
      const res = await fetch('/v1/notifications?limit=50&page=0', {
        headers: { Authorization: `ApiKey ${apiKey}` },
        cache: 'no-store',
      });
      if (!res.ok) {
        throw new Error(tr.loadErr(res.status));
      }
      const json = await res.json();
      const raw: any[] = Array.isArray(json?.data) ? json.data : [];
      const mapped: AnalyticsNotificationItem[] = raw.map((item) => {
        const cls = classifyNotificationOutcome(item);
        return {
          id: String(item._id || item.id || item.transactionId || Math.random()),
          transactionId: String(item.transactionId || '—'),
          workflowName: String(item.template?.name || tr.unnamedWf),
          workflowId: String(item.template?.triggers?.[0]?.identifier || item.template?._id || '—'),
          subscriberId: String(item.subscriber?.subscriberId || item.to?.subscriberId || '—'),
          createdAt: String(item.createdAt || ''),
          outcome: cls.outcome,
          jobStatus: cls.jobStatus,
          details: cls.details,
        };
      });
      setAnalyticsItems(mapped);
    } catch (err) {
      setAnalyticsError(err instanceof Error ? err.message : String(err));
    } finally {
      setAnalyticsLoading(false);
    }
  }, [apiKey]);

  useEffect(() => {
    if (activeTab === 'analytics' && apiKey) {
      void loadAnalytics();
    }
  }, [activeTab, apiKey, loadAnalytics]);

  const analyticsMetrics = useMemo(() => {
    const total = analyticsItems.length;
    const delivered = analyticsItems.filter((i) => i.outcome === 'delivered').length;
    const filtered = analyticsItems.filter((i) => i.outcome === 'filtered').length;
    const failed = analyticsItems.filter((i) => i.outcome === 'failed').length;
    const rate = total > 0 ? Math.round((delivered / total) * 100) : 0;
    const avgLatencyMs =
      latencySamples.length > 0
        ? Math.round(latencySamples.reduce((a, b) => a + b, 0) / latencySamples.length)
        : null;

    const byWorkflow = new Map<
      string,
      { workflowId: string; workflowName: string; total: number; delivered: number; filtered: number; failed: number }
    >();
    for (const item of analyticsItems) {
      const key = item.workflowId;
      const cur = byWorkflow.get(key) || {
        workflowId: item.workflowId,
        workflowName: item.workflowName,
        total: 0,
        delivered: 0,
        filtered: 0,
        failed: 0,
      };
      cur.total++;
      if (item.outcome === 'delivered') cur.delivered++;
      else if (item.outcome === 'filtered') cur.filtered++;
      else if (item.outcome === 'failed') cur.failed++;
      byWorkflow.set(key, cur);
    }

    return {
      total,
      delivered,
      filtered,
      failed,
      rate,
      avgLatencyMs,
      workflowBreakdown: Array.from(byWorkflow.values()),
    };
  }, [analyticsItems, latencySamples]);

  const filteredAnalyticsItems = useMemo(() => {
    if (analyticsFilter === 'all') return analyticsItems;
    return analyticsItems.filter((i) => i.outcome === analyticsFilter);
  }, [analyticsItems, analyticsFilter]);

  const ts = i18n.sandbox;
  const tt = i18n.templates;
  const ta = i18n.analytics;

  return (
    <div className="pg-shell">
      <header className="pg-topbar" role="banner">
        <div className="pg-brand">
          <span className="pg-mark" aria-hidden="true">N</span>
          <div>
            <h1>{i18n.topbar.title}</h1>
            <p className="pg-subtitle">{i18n.topbar.subtitle}</p>
          </div>
        </div>
        <nav className="pg-nav-actions" aria-label={i18n.topbar.navAria}>
          <span
            className={`pg-pill ${
              socketStatus === 'connected'
                ? 'pg-pill-ok'
                : socketStatus === 'connecting'
                  ? 'pg-pill-info'
                  : 'pg-pill-warn'
            }`}
            role="status"
            aria-live="polite"
          >
            {socketStatus === 'connected' ? i18n.topbar.channelReady : i18n.topbar.channelChecking}
          </span>
          <a href="/" className="pg-btn pg-btn-secondary" aria-label={i18n.topbar.backDashboardAria}>
            {i18n.topbar.backDashboard}
          </a>
          <a href="/_setup" className="pg-btn pg-btn-secondary" aria-label={i18n.topbar.setupLinkAria}>
            {i18n.topbar.setupLink}
          </a>
          <button
            id="btn-lang-toggle"
            type="button"
            className="pg-lang-toggle"
            data-lang={lang}
            aria-label={i18n.langToggleAria}
            onClick={handleToggleLang}
          >
            <span className={`pg-lang-opt ${lang === 'zh' ? 'is-active' : ''}`}>中文</span>
            <span aria-hidden="true">/</span>
            <span className={`pg-lang-opt ${lang === 'en' ? 'is-active' : ''}`}>EN</span>
          </button>
        </nav>
      </header>

      {loading ? (
        <section className="pg-card pg-empty-auth" role="status" aria-live="polite">
          <h2>{i18n.states.loadingTitle}</h2>
          <p>{i18n.states.loadingDesc}</p>
        </section>
      ) : !jwt ? (
        <section className="pg-card pg-empty-auth" role="alert">
          <h2>{i18n.states.noAuthTitle}</h2>
          <p>{i18n.states.noAuthDesc}</p>
          <a href="/auth/sign-in" className="pg-btn pg-btn-primary" aria-label={i18n.states.goSignInAria}>
            {i18n.states.goSignIn}
          </a>
        </section>
      ) : loadError ? (
        <section className="pg-card pg-empty-auth" role="alert">
          <h2>{i18n.states.errorTitle}</h2>
          <p>{loadError}</p>
          <button
            type="button"
            className="pg-btn pg-btn-primary"
            aria-label={i18n.states.retryAria}
            onClick={() => void loadWorkspaceData()}
          >
            {i18n.states.retry}
          </button>
        </section>
      ) : (
        <>
          {/* Feature Tabs */}
          <div className="pg-tabs-bar" role="tablist" aria-label={i18n.tabs.listAria}>
            <button
              id="tab-sandbox"
              type="button"
              role="tab"
              aria-selected={activeTab === 'sandbox'}
              aria-controls="panel-sandbox"
              className="pg-tab-btn"
              onClick={() => setActiveTab('sandbox')}
            >
              {i18n.tabs.sandbox}
            </button>
            <button
              id="tab-templates"
              type="button"
              role="tab"
              aria-selected={activeTab === 'templates'}
              aria-controls="panel-templates"
              className="pg-tab-btn"
              onClick={() => setActiveTab('templates')}
            >
              {i18n.tabs.templates}
            </button>
            <button
              id="tab-analytics"
              type="button"
              role="tab"
              aria-selected={activeTab === 'analytics'}
              aria-controls="panel-analytics"
              className="pg-tab-btn"
              onClick={() => setActiveTab('analytics')}
            >
              {i18n.tabs.analytics}
            </button>
          </div>

          {/* TAB 1: Multi-Subscriber Real-Time Sandbox */}
          {activeTab === 'sandbox' && (
            <main id="panel-sandbox" role="tabpanel" aria-labelledby="tab-sandbox" className="pg-grid">
              <section className="pg-card" aria-labelledby="trigger-panel-title">
                <div className="pg-card-head">
                  <div>
                    <h2 id="trigger-panel-title">{ts.title}</h2>
                    <p className="pg-card-sub">{ts.subtitle}</p>
                  </div>
                  <button
                    id="btn-refresh-workflows"
                    type="button"
                    className="pg-btn pg-btn-secondary pg-btn-sm"
                    aria-label={ts.refreshWorkflowsAria}
                    onClick={() => void loadWorkspaceData()}
                  >
                    {ts.refreshWorkflows}
                  </button>
                </div>

                <div className="pg-meta-strip" aria-label={ts.envStripAria}>
                  <span>
                    {ts.envLabel}
                    <strong>{selectedEnv?.name || 'Development'}</strong>
                  </span>
                  <span>
                    {ts.appIdLabel}
                    <code>{selectedEnv?.identifier || '—'}</code>
                  </span>
                  <span>
                    {ts.apiKeyLabel}
                    <code>{apiKey ? `${apiKey.slice(0, 6)}••••` : ts.notFound}</code>
                  </span>
                </div>

                {/* Preset & Custom Multi-Subscriber Selector */}
                <div style={{ marginBottom: '12px' }}>
                  <div style={{ fontSize: '12.5px', fontWeight: 600, marginBottom: '6px' }}>
                    {ts.multiRoleHeading}
                  </div>
                  <div className="pg-sub-grid" role="group" aria-label={ts.multiRoleGroupAria}>
                    {allSubscribers.map((sub) => {
                      const isActive = sub.id === activeSubscriberId;
                      const isChecked = broadcastTargets.includes(sub.id);
                      return (
                        <div
                          key={sub.id}
                          className={`pg-sub-card ${isActive ? 'pg-sub-card-active' : ''}`}
                          data-subscriber-card={sub.id}
                        >
                          <label className="pg-sub-check">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              aria-label={ts.subCheckboxAria(sub.label, sub.id)}
                              onChange={() => toggleBroadcastTarget(sub.id)}
                            />
                            <span>
                              <strong>{sub.label}</strong>
                              <br />
                              <code style={{ fontSize: '11px' }}>{sub.id}</code>
                            </span>
                          </label>
                          <button
                            type="button"
                            className={`pg-btn pg-btn-sm ${isActive ? 'pg-btn-primary' : 'pg-btn-secondary'}`}
                            aria-label={ts.subSwitchAria(sub.label, sub.id)}
                            onClick={() => selectActiveSubscriber(sub.id)}
                          >
                            {isActive ? ts.activeListening : ts.switchBtn}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <form
                    onSubmit={handleAddCustomSubscriber}
                    style={{ display: 'flex', gap: '6px', marginTop: '8px' }}
                    aria-label={ts.addSubFormAria}
                  >
                    <input
                      id="pg-new-sub-id"
                      type="text"
                      value={newSubId}
                      onChange={(e) => setNewSubId(e.target.value)}
                      placeholder={ts.newSubIdPlaceholder}
                      aria-label={ts.newSubIdAria}
                      style={{ flex: 1, padding: '6px 9px', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '12.5px' }}
                    />
                    <input
                      id="pg-new-sub-label"
                      type="text"
                      value={newSubLabel}
                      onChange={(e) => setNewSubLabel(e.target.value)}
                      placeholder={ts.newSubLabelPlaceholder}
                      aria-label={ts.newSubLabelAria}
                      style={{ width: '140px', padding: '6px 9px', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '12.5px' }}
                    />
                    <button
                      id="btn-add-subscriber"
                      type="submit"
                      className="pg-btn pg-btn-secondary pg-btn-sm"
                      aria-label={ts.addSubBtnAria}
                    >
                      {ts.addSubBtn}
                    </button>
                  </form>
                </div>

                <form className="pg-form" onSubmit={(e) => void handleTrigger(e)} aria-label={ts.triggerFormAria}>
                  <div className="pg-field">
                    <label htmlFor="pg-subscriber-id">{ts.subscriberIdLabel}</label>
                    <div className="pg-inline-row">
                      <input
                        id="pg-subscriber-id"
                        type="text"
                        value={subscriberInput}
                        onChange={(e) => setSubscriberInput(e.target.value)}
                        placeholder={DEFAULT_SUBSCRIBER_ID}
                      />
                      <button
                        id="btn-apply-subscriber"
                        type="button"
                        className="pg-btn pg-btn-secondary"
                        aria-label={ts.applySubBtnAria}
                        onClick={() => selectActiveSubscriber(subscriberInput)}
                      >
                        {ts.applySubBtn}
                      </button>
                    </div>
                  </div>

                  <div className="pg-field">
                    <label htmlFor="pg-workflow-select">{ts.workflowLabel}</label>
                    <select
                      id="pg-workflow-select"
                      value={selectedWorkflowId}
                      onChange={(e) => setSelectedWorkflowId(e.target.value)}
                      aria-label={ts.workflowSelectAria}
                    >
                      {workflows.length === 0 ? (
                        <option value="">{ts.noWorkflowOption}</option>
                      ) : (
                        workflows.map((wf) => (
                          <option key={wf._id || wf.workflowId} value={wf.workflowId}>
                            {wf.name} ({wf.workflowId}) {wf.active === false ? ts.wfInactive : ts.wfActive}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className="pg-field">
                    <label htmlFor="pg-subject">{ts.subjectLabel}</label>
                    <input id="pg-subject" type="text" value={subject} onChange={(e) => setSubject(e.target.value)} />
                  </div>

                  <div className="pg-field">
                    <label htmlFor="pg-body">{ts.bodyLabel}</label>
                    <textarea id="pg-body" rows={2} value={body} onChange={(e) => setBody(e.target.value)} />
                  </div>

                  <div className="pg-field">
                    <label htmlFor="pg-payload">{ts.payloadLabel}</label>
                    <textarea id="pg-payload" rows={2} value={extraPayload} onChange={(e) => setExtraPayload(e.target.value)} />
                  </div>

                  <div className="pg-inline-row" style={{ flexWrap: 'wrap' }}>
                    <button
                      id="btn-trigger-inapp"
                      type="submit"
                      className="pg-btn pg-btn-primary"
                      disabled={triggering || !selectedWorkflowId}
                      aria-label={ts.triggerBtnAria}
                    >
                      {triggering ? ts.triggeringBtn : ts.triggerBtn}
                    </button>
                    <button
                      id="btn-broadcast-inapp"
                      type="button"
                      className="pg-btn pg-btn-secondary"
                      disabled={broadcasting || !selectedWorkflowId || broadcastTargets.length === 0}
                      aria-label={ts.broadcastBtnAria(broadcastTargets.length)}
                      onClick={() => void handleBatchBroadcast()}
                    >
                      {broadcasting ? ts.broadcastingBtn : ts.broadcastBtn(broadcastTargets.length)}
                    </button>
                    <button
                      id="btn-check-activity"
                      type="button"
                      className="pg-btn pg-btn-secondary"
                      aria-label={ts.activityBtnAria}
                      onClick={() => void handleLoadActivity()}
                    >
                      {ts.activityBtn}
                    </button>
                  </div>

                  {triggerFeedback && (
                    <output
                      id="pg-trigger-feedback"
                      className={`pg-feedback ${
                        triggerFeedback.kind === 'ok' ? 'pg-feedback-ok' : 'pg-feedback-err'
                      }`}
                      role="status"
                      aria-live="polite"
                    >
                      {triggerFeedback.text}
                    </output>
                  )}
                </form>

                {broadcastResults.length > 0 && (
                  <div id="pg-broadcast-results" style={{ marginTop: '14px' }}>
                    <strong style={{ fontSize: '13px', display: 'block', marginBottom: '6px' }}>
                      {ts.broadcastResultsTitle}
                    </strong>
                    <table className="pg-table" aria-label={ts.broadcastTableAria}>
                      <thead>
                        <tr>
                          <th>{ts.colSubscriber}</th>
                          <th>{ts.colStatus}</th>
                          <th>{ts.colLatency}</th>
                          <th>{ts.colDetails}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {broadcastResults.map((row) => (
                          <tr key={`${row.subscriberId}-${row.transactionId}`} data-broadcast-sub={row.subscriberId}>
                            <td>
                              <code>{row.subscriberId}</code>
                            </td>
                            <td>
                              <span
                                className={`pg-pill ${
                                  row.deliveryState === 'delivered'
                                    ? 'pg-pill-ok'
                                    : row.deliveryState === 'filtered'
                                      ? 'pg-pill-warn'
                                      : 'pg-pill-info'
                                }`}
                              >
                                {row.deliveryState === 'delivered'
                                  ? ts.outcomeDelivered
                                  : row.deliveryState === 'filtered'
                                    ? ts.outcomeFiltered
                                    : row.deliveryState === 'failed'
                                      ? ts.outcomeFailed
                                      : ts.outcomePending}
                              </span>
                            </td>
                            <td>{row.triggerLatencyMs}ms</td>
                            <td style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>{row.detailText}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <hr className="pg-section-divider" />

                <div>
                  <strong style={{ fontSize: '13px' }}>{ts.historyTitle(triggerHistory.length)}</strong>
                  {triggerHistory.length === 0 ? (
                    <p style={{ margin: '6px 0 0', fontSize: '12px', color: 'var(--text-muted)' }}>{ts.historyEmpty}</p>
                  ) : (
                    <ul className="pg-history-list" id="pg-trigger-log">
                      {triggerHistory.map((item) => (
                        <li key={item.id} className="pg-history-item">
                          <div className="pg-history-top">
                            <span>
                              <strong>{item.workflowId}</strong> → <code>{item.subscriberId}</code>
                            </span>
                            <span className={`pg-pill ${item.status === 'ok' ? 'pg-pill-ok' : 'pg-pill-warn'}`}>
                              {item.deliveredLatencyMs !== undefined
                                ? ts.historyDelivered(item.deliveredLatencyMs)
                                : item.status === 'ok'
                                  ? ts.historyTriggered
                                  : ts.outcomeFailed}
                            </span>
                          </div>
                          <div style={{ color: 'var(--text-muted)' }}>
                            {item.triggeredAtText} · tx=<code>{item.transactionId || '—'}</code> · {item.message}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {activityText && (
                  <div>
                    <div style={{ marginTop: '12px', fontSize: '12.5px', fontWeight: 600 }}>
                      {ts.activityLogHeading}
                    </div>
                    <pre id="pg-activity-log" className="pg-activity-box">
                      {activityText}
                    </pre>
                  </div>
                )}
              </section>

              {selectedEnv?.identifier && (
                <NovuProvider
                  key={`${selectedEnv.identifier}:${activeSubscriberId}`}
                  applicationIdentifier={selectedEnv.identifier}
                  subscriberId={activeSubscriberId}
                  backendUrl={window.location.origin}
                  socketUrl={window.location.origin}
                >
                  <LiveInboxInner
                    lang={lang}
                    applicationIdentifier={selectedEnv.identifier}
                    subscriberId={activeSubscriberId}
                    subscriberLabel={activeSubObj.label}
                    onNotificationReceived={handleNotificationReceived}
                    onSocketStatusChange={setSocketStatus}
                    latestArrivalLatencyMs={latestArrivalLatencyMs}
                  />
                </NovuProvider>
              )}
            </main>
          )}

          {/* TAB 2: Preset Workflow Templates Library & JSON Import/Export */}
          {activeTab === 'templates' && (
            <main id="panel-templates" role="tabpanel" aria-labelledby="tab-templates">
              <section className="pg-card" style={{ marginBottom: '16px' }} aria-labelledby="templates-lib-title">
                <div className="pg-card-head">
                  <div>
                    <h2 id="templates-lib-title">{tt.libTitle}</h2>
                    <p className="pg-card-sub">
                      {tt.libSubtitlePrefix}
                      <code>POST /v2/workflows</code>
                      {tt.libSubtitleSuffix}
                    </p>
                  </div>
                  <span className="pg-pill pg-pill-info" role="status">
                    {tt.envWorkflowCount(workflows.length)}
                  </span>
                </div>

                {templateFeedback && (
                  <output
                    id="pg-template-feedback"
                    className={`pg-feedback ${templateFeedback.kind === 'ok' ? 'pg-feedback-ok' : 'pg-feedback-err'}`}
                    style={{ marginBottom: '12px' }}
                    role="status"
                    aria-live="polite"
                  >
                    {templateFeedback.text}
                  </output>
                )}

                <div className="pg-template-grid">
                  {presetTemplates.map((tpl) => {
                    const exists = workflows.some((w) => w.workflowId === tpl.workflowId);
                    const busy = creatingTemplateId === tpl.workflowId;
                    return (
                      <article key={tpl.workflowId} className="pg-template-card" data-template-id={tpl.workflowId}>
                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                            <strong>{tpl.name}</strong>
                            <span className={`pg-pill ${exists ? 'pg-pill-ok' : 'pg-pill-info'}`}>
                              {exists ? tt.createdBadge : tpl.category}
                            </span>
                          </div>
                          <p style={{ margin: '0 0 8px', fontSize: '12px', color: 'var(--text-muted)' }}>
                            {tpl.description}
                          </p>
                          <div className="pg-template-preview">
                            <div>
                              <strong>{tt.idLabel}</strong>
                              <code>{tpl.workflowId}</code>
                            </div>
                            <div style={{ marginTop: '4px' }}>
                              <strong>{tt.subjectLabel}</strong>
                              {tpl.subject}
                            </div>
                            <div style={{ marginTop: '4px' }}>
                              <strong>{tt.bodyLabel}</strong>
                              {tpl.body}
                            </div>
                          </div>
                        </div>
                        <div className="pg-inline-row">
                          <button
                            type="button"
                            className="pg-btn pg-btn-primary pg-btn-sm"
                            disabled={busy}
                            aria-label={tt.createBtnAria(tpl.name, tpl.workflowId)}
                            onClick={() => void handleCreateTemplate(tpl)}
                          >
                            {busy ? tt.creatingBtn : exists ? tt.syncUpdateBtn : tt.createActivateBtn}
                          </button>
                          {exists && (
                            <button
                              type="button"
                              className="pg-btn pg-btn-secondary pg-btn-sm"
                              aria-label={tt.testInSandboxAria(tpl.name)}
                              onClick={() => handleUseTemplateInSandbox(tpl)}
                            >
                              {tt.testInSandboxBtn}
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>

              <section className="pg-card" aria-labelledby="json-io-title">
                <div className="pg-card-head">
                  <div>
                    <h2 id="json-io-title">{tt.ioTitle}</h2>
                    <p className="pg-card-sub">{tt.ioSubtitle}</p>
                  </div>
                </div>

                {ioFeedback && (
                  <output
                    id="pg-io-feedback"
                    className={`pg-feedback ${ioFeedback.kind === 'ok' ? 'pg-feedback-ok' : 'pg-feedback-err'}`}
                    style={{ marginBottom: '12px' }}
                    role="status"
                    aria-live="polite"
                  >
                    {ioFeedback.text}
                  </output>
                )}

                <div className="pg-two-col">
                  <div className="pg-field">
                    <label htmlFor="pg-export-json">{tt.exportLabel}</label>
                    <div className="pg-inline-row" style={{ marginBottom: '6px' }}>
                      <button
                        id="btn-export-workflows"
                        type="button"
                        className="pg-btn pg-btn-primary pg-btn-sm"
                        aria-label={tt.exportBtnAria}
                        onClick={() => void handleExportWorkflowsJson()}
                      >
                        {tt.exportBtn(workflows.length)}
                      </button>
                      <button
                        id="btn-download-export"
                        type="button"
                        className="pg-btn pg-btn-secondary pg-btn-sm"
                        disabled={!exportJsonText}
                        aria-label={tt.downloadBtnAria}
                        onClick={handleDownloadExportJson}
                      >
                        {tt.downloadBtn}
                      </button>
                      <button
                        id="btn-copy-to-import"
                        type="button"
                        className="pg-btn pg-btn-secondary pg-btn-sm"
                        disabled={!exportJsonText}
                        aria-label={tt.copyToImportAria}
                        onClick={() => setImportJsonText(exportJsonText)}
                      >
                        {tt.copyToImportBtn}
                      </button>
                    </div>
                    <textarea
                      id="pg-export-json"
                      className="pg-code-area"
                      readOnly
                      value={exportJsonText}
                      placeholder={tt.exportPlaceholder}
                    />
                  </div>

                  <div className="pg-field">
                    <label htmlFor="pg-import-json">{tt.importLabel}</label>
                    <div className="pg-inline-row" style={{ marginBottom: '6px' }}>
                      <button
                        id="btn-import-workflows"
                        type="button"
                        className="pg-btn pg-btn-primary pg-btn-sm"
                        disabled={importing}
                        aria-label={tt.importBtnAria}
                        onClick={() => void handleImportWorkflowsJson()}
                      >
                        {importing ? tt.importingBtn : tt.importBtn}
                      </button>
                      <button
                        id="btn-fill-sample-import"
                        type="button"
                        className="pg-btn pg-btn-secondary pg-btn-sm"
                        aria-label={tt.fillSampleAria}
                        onClick={() =>
                          setImportJsonText(
                            JSON.stringify(
                              {
                                schema: 'dopame-novu-workflows/v1',
                                workflows: [
                                  {
                                    workflowId: 'dopame-imported-alert',
                                    name: tt.sampleImportName,
                                    description: tt.sampleImportDesc,
                                    active: true,
                                    inApp: {
                                      subject: tt.sampleImportSubject,
                                      body: '{{payload.body}}',
                                    },
                                  },
                                ],
                              },
                              null,
                              2
                            )
                          )
                        }
                      >
                        {tt.fillSampleBtn}
                      </button>
                    </div>
                    <textarea
                      id="pg-import-json"
                      className="pg-code-area"
                      value={importJsonText}
                      onChange={(e) => setImportJsonText(e.target.value)}
                      placeholder={tt.importPlaceholder}
                    />
                  </div>
                </div>
              </section>
            </main>
          )}

          {/* TAB 3: Delivery & Preference-Filter Analytics Dashboard */}
          {activeTab === 'analytics' && (
            <main id="panel-analytics" role="tabpanel" aria-labelledby="tab-analytics">
              <section className="pg-card" aria-labelledby="analytics-title">
                <div className="pg-card-head">
                  <div>
                    <h2 id="analytics-title">{ta.title}</h2>
                    <p className="pg-card-sub">
                      {ta.subtitlePrefix}
                      <code>/v1/notifications</code>
                      {ta.subtitleSuffix}
                    </p>
                  </div>
                  <button
                    id="btn-refresh-analytics"
                    type="button"
                    className="pg-btn pg-btn-primary pg-btn-sm"
                    disabled={analyticsLoading}
                    aria-label={ta.refreshBtnAria}
                    onClick={() => void loadAnalytics()}
                  >
                    {analyticsLoading ? ta.refreshingBtn : ta.refreshBtn}
                  </button>
                </div>

                {analyticsError && (
                  <div className="pg-feedback pg-feedback-err" role="alert" style={{ marginBottom: '12px' }}>
                    {analyticsError}
                  </div>
                )}

                <div className="pg-kpi-grid" role="region" aria-label={ta.kpiRegionAria}>
                  <div className="pg-kpi-card">
                    <span className="pg-kpi-label">{ta.kpiTotal}</span>
                    <strong id="kpi-total" className="pg-kpi-value">
                      {analyticsMetrics.total}
                    </strong>
                  </div>
                  <div className="pg-kpi-card pg-kpi-ok">
                    <span className="pg-kpi-label">{ta.kpiDelivered}</span>
                    <strong id="kpi-delivered" className="pg-kpi-value">
                      {analyticsMetrics.delivered}
                    </strong>
                  </div>
                  <div className="pg-kpi-card pg-kpi-warn">
                    <span className="pg-kpi-label">{ta.kpiFiltered}</span>
                    <strong id="kpi-filtered" className="pg-kpi-value">
                      {analyticsMetrics.filtered}
                    </strong>
                  </div>
                  <div className="pg-kpi-card">
                    <span className="pg-kpi-label">{ta.kpiFailed}</span>
                    <strong id="kpi-failed" className="pg-kpi-value">
                      {analyticsMetrics.failed}
                    </strong>
                  </div>
                  <div className="pg-kpi-card pg-kpi-info">
                    <span className="pg-kpi-label">{ta.kpiRate}</span>
                    <strong id="kpi-rate" className="pg-kpi-value">
                      {analyticsMetrics.rate}%
                    </strong>
                  </div>
                  <div className="pg-kpi-card pg-kpi-info">
                    <span className="pg-kpi-label">{ta.kpiAvgLatency}</span>
                    <strong id="kpi-avg-latency" className="pg-kpi-value">
                      {analyticsMetrics.avgLatencyMs !== null ? `${analyticsMetrics.avgLatencyMs}ms` : '—'}
                    </strong>
                  </div>
                </div>

                <h3 style={{ margin: '8px 0 8px', fontSize: '14px' }}>{ta.byWorkflowTitle}</h3>
                <table className="pg-table" id="pg-workflow-stats-table" aria-label={ta.byWorkflowTableAria}>
                  <thead>
                    <tr>
                      <th>{ta.colWfNameId}</th>
                      <th>{ta.colTotalTriggers}</th>
                      <th>{ta.colDelivered}</th>
                      <th>{ta.colFiltered}</th>
                      <th>{ta.colFailed}</th>
                      <th>{ta.colRate}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analyticsMetrics.workflowBreakdown.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ color: 'var(--text-muted)' }}>
                          {ta.byWorkflowEmpty}
                        </td>
                      </tr>
                    ) : (
                      analyticsMetrics.workflowBreakdown.map((wf) => (
                        <tr key={wf.workflowId}>
                          <td>
                            <strong>{wf.workflowName}</strong> <code>{wf.workflowId}</code>
                          </td>
                          <td>{wf.total}</td>
                          <td>{wf.delivered}</td>
                          <td>{wf.filtered}</td>
                          <td>{wf.failed}</td>
                          <td>{wf.total > 0 ? `${Math.round((wf.delivered / wf.total) * 100)}%` : '0%'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '8px',
                    margin: '16px 0 8px',
                  }}
                >
                  <h3 style={{ margin: 0, fontSize: '14px' }}>
                    {ta.recentLogsTitle(filteredAnalyticsItems.length, analyticsItems.length)}
                  </h3>
                  <div className="pg-filter-row" role="group" aria-label={ta.filterGroupAria}>
                    {(
                      [
                        ['all', ta.filterAll],
                        ['delivered', ta.filterDelivered],
                        ['filtered', ta.filterFiltered],
                        ['failed', ta.filterFailed],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        id={`filter-analytics-${key}`}
                        type="button"
                        className={`pg-btn pg-btn-secondary pg-btn-sm ${
                          analyticsFilter === key ? 'pg-filter-active' : ''
                        }`}
                        aria-pressed={analyticsFilter === key}
                        aria-label={ta.filterAria(label)}
                        onClick={() => setAnalyticsFilter(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <table className="pg-table" id="pg-analytics-log-table" aria-label={ta.logTableAria}>
                  <thead>
                    <tr>
                      <th>{ta.colTime}</th>
                      <th>{ta.colWorkflow}</th>
                      <th>{ta.colSubscriber}</th>
                      <th>{ta.colStatus}</th>
                      <th>{ta.colExecDetails}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAnalyticsItems.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ color: 'var(--text-muted)' }}>
                          {ta.logEmpty}
                        </td>
                      </tr>
                    ) : (
                      filteredAnalyticsItems.slice(0, 20).map((item) => (
                        <tr key={item.id} data-analytics-outcome={item.outcome}>
                          <td style={{ whiteSpace: 'nowrap', fontSize: '11.5px', color: 'var(--text-muted)' }}>
                            {item.createdAt ? new Date(item.createdAt).toLocaleTimeString() : '—'}
                          </td>
                          <td>
                            <strong>{item.workflowName}</strong>
                            <br />
                            <code style={{ fontSize: '11px' }}>{item.workflowId}</code>
                          </td>
                          <td>
                            <code>{item.subscriberId}</code>
                          </td>
                          <td>
                            <span
                              className={`pg-pill ${
                                item.outcome === 'delivered'
                                  ? 'pg-pill-ok'
                                  : item.outcome === 'filtered'
                                    ? 'pg-pill-warn'
                                    : 'pg-pill-info'
                              }`}
                            >
                              {item.outcome === 'delivered'
                                ? ts.outcomeDelivered
                                : item.outcome === 'filtered'
                                  ? ts.outcomeFiltered
                                  : item.outcome === 'failed'
                                    ? ts.outcomeFailed
                                    : item.jobStatus}
                            </span>
                          </td>
                          <td style={{ fontSize: '11.5px', color: '#334155' }}>
                            {item.details.join(' → ') || item.jobStatus}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </section>
            </main>
          )}
        </>
      )}
    </div>
  );
}

const mountEl = document.getElementById('playground-root');
if (mountEl) {
  createRoot(mountEl).render(<PlaygroundApp />);
}
