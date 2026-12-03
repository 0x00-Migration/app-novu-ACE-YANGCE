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

const JWT_STORAGE_KEY = 'self-hosted-jwt';
const CUSTOM_SUBS_STORAGE_KEY = 'dopame-novu-custom-subscribers';
const LATENCY_STORAGE_KEY = 'dopame-novu-latency-samples';
const DEFAULT_SUBSCRIBER_ID = 'dopame-demo-subscriber';

interface SubscriberRole {
  id: string;
  label: string;
  role: string;
  isCustom?: boolean;
}

const PRESET_SUBSCRIBERS: SubscriberRole[] = [
  { id: 'alice-ops', label: 'Alice · 运维值班', role: 'Ops' },
  { id: 'bob-pm', label: 'Bob · 产品经理', role: 'PM' },
  { id: 'carol-dev', label: 'Carol · 研发工程师', role: 'Dev' },
  { id: DEFAULT_SUBSCRIBER_ID, label: '默认演示订阅者', role: 'Demo' },
];

interface WorkflowTemplateDef {
  workflowId: string;
  name: string;
  category: string;
  description: string;
  subject: string;
  body: string;
  samplePayload: Record<string, string>;
}

const PRESET_WORKFLOW_TEMPLATES: WorkflowTemplateDef[] = [
  {
    workflowId: 'dopame-tpl-maintenance',
    name: '系统维护公告',
    category: '运维通知',
    description: '向全员或运维值班订阅者发布系统维护窗口与影响范围公告。',
    subject: '【系统维护】{{payload.title}}',
    body: '维护窗口：{{payload.window}}；影响范围：{{payload.scope}}。请提前保存工作进度。',
    samplePayload: {
      title: '数据库例行升级维护',
      window: '今晚 23:00 - 23:30',
      scope: '通知中心只读 5 分钟',
    },
  },
  {
    workflowId: 'dopame-tpl-approval',
    name: '审批待办提醒',
    category: '协同办公',
    description: '新审批单提交后实时推送站内信提醒审批人及时处理。',
    subject: '【待您审批】{{payload.title}}',
    body: '申请人 {{payload.requester}} 提交了「{{payload.title}}」（单号 {{payload.ticketId}}），请尽快审批。',
    samplePayload: {
      title: '生产环境发布申请',
      requester: 'Carol',
      ticketId: 'APR-2026-089',
    },
  },
  {
    workflowId: 'dopame-tpl-task-status',
    name: '任务状态变更',
    category: '项目管理',
    description: '任务流转至新状态时自动通知负责人与关注成员。',
    subject: '【任务更新】{{payload.taskName}} → {{payload.status}}',
    body: '负责人：{{payload.assignee}}；更新备注：{{payload.note}}。',
    samplePayload: {
      taskName: 'Novu Dopame OS 阶段 4 验收',
      status: '已完成',
      assignee: 'Alice',
      note: '全部核心功能与加分项自测通过',
    },
  },
];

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
  applicationIdentifier: string;
  subscriberId: string;
  subscriberLabel: string;
  onNotificationReceived: (notification: any) => void;
  onSocketStatusChange: (status: 'connecting' | 'connected' | 'disconnected') => void;
  latestArrivalLatencyMs: number | null;
}

function LiveInboxInner({
  applicationIdentifier,
  subscriberId,
  subscriberLabel,
  onNotificationReceived,
  onSocketStatusChange,
  latestArrivalLatencyMs,
}: LiveInboxPanelProps) {
  const novu = useNovu();
  const { counts, refetch: refetchCounts } = useCounts({ filters: [{ read: false }] });
  const { notifications, refetch: refetchNotifications } = useNotifications();
  const { preferences, refetch: refetchPreferences } = usePreferences();

  const [socketState, setSocketState] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [recentBanner, setRecentBanner] = useState<string>('');
  const [togglingWorkflowId, setTogglingWorkflowId] = useState<string | null>(null);
  const inboxMountRef = useRef<HTMLDivElement | null>(null);

  const unreadCount = counts?.[0]?.count ?? 0;

  // Ensure any icon-only buttons rendered by @novu/js/ui inside Inbox have accessible names
  useEffect(() => {
    const patchInboxA11y = () => {
      const roots: Array<ParentNode> = [];
      if (inboxMountRef.current) roots.push(inboxMountRef.current);
      const bellWrap = document.getElementById('pg-bell-wrapper');
      if (bellWrap) roots.push(bellWrap);

      const walk = (root: ParentNode) => {
        const btns = root.querySelectorAll('button');
        btns.forEach((b, idx) => {
          if (!b.getAttribute('aria-label') && !b.getAttribute('aria-labelledby') && !(b.textContent || '').trim()) {
            const cls = String(b.className || '');
            if (cls.includes('bell') || b.closest('#pg-bell-wrapper')) {
              b.setAttribute('aria-label', `站内信铃铛（当前未读 ${unreadCount} 条）`);
            } else if (cls.includes('preferences') || cls.includes('gear') || cls.includes('settings')) {
              b.setAttribute('aria-label', '打开收件箱偏好设置');
            } else if (cls.includes('more') || cls.includes('dots')) {
              b.setAttribute('aria-label', '收件箱更多操作');
            } else {
              b.setAttribute('aria-label', `收件箱操作按钮 ${idx + 1}`);
            }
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
  }, [unreadCount, subscriberId]);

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
      const subject = result?.subject || result?.body || '新站内信通知';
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
          <h2 id="inbox-panel-title">实时站内信收件箱（@novu/react &lt;Inbox /&gt;）</h2>
          <p className="pg-card-sub">
            当前监听订阅者：<strong>{subscriberLabel}</strong> (<code>{subscriberId}</code>) · 同源 WebSocket 实时推送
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
              ? 'Socket.IO 已连通'
              : socketState === 'connecting'
                ? 'Socket.IO 连接中...'
                : 'Socket.IO 未连接'}
          </span>
          <span id="pg-unread-count" className="pg-pill pg-pill-info">
            未读数：{unreadCount}
          </span>
          <span id="pg-total-count" className="pg-pill pg-pill-info">
            收件箱条数：{notifications?.length ?? 0}
          </span>
          {latestArrivalLatencyMs !== null && (
            <span id="pg-latency-badge" className="pg-pill pg-pill-ok">
              实时送达：{latestArrivalLatencyMs} ms
            </span>
          )}
        </div>
        <button
          id="btn-refresh-inbox"
          type="button"
          className="pg-btn pg-btn-secondary pg-btn-sm"
          aria-label="同步当前订阅者站内信列表与偏好状态"
          onClick={() => {
            void refetchCounts();
            void refetchNotifications();
            void refetchPreferences();
          }}
        >
          同步状态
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
          实时收到新站内信：{recentBanner}
        </div>
      )}

      <div
        ref={inboxMountRef}
        className="pg-inbox-mount"
        id="pg-novu-inbox-container"
        aria-label={`订阅者 ${subscriberId} 的 Novu 实时站内信收件箱组件`}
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
          订阅者 <code>{subscriberId}</code> 语义摘要与独立偏好控制
        </h3>
        <div id="pg-latest-notification" role="status" aria-live="polite">
          最近一条通知：
          {latestNotif ? (
            <strong>
              {latestNotif.subject || '（无标题）'} — {latestNotif.body || ''}
            </strong>
          ) : (
            <span>暂无通知</span>
          )}
        </div>

        <div style={{ marginTop: '8px' }}>
          <span>工作流 In-App 偏好（每个订阅者独立存储于 MongoDB，支持即时开关）：</span>
          {workflowPrefs.length === 0 ? (
            <p style={{ margin: '6px 0 0', color: 'var(--text-muted)', fontSize: '12px' }}>
              尚无工作流偏好记录（创建激活站内信工作流后自动显示）。
            </p>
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
                        In-App：{enabled ? '已开启' : '已关闭'}
                      </span>
                      <button
                        type="button"
                        className="pg-btn pg-btn-secondary pg-btn-sm"
                        disabled={togglingWorkflowId === wfIdentifier}
                        aria-label={`切换订阅者 ${subscriberId} 对工作流 ${wf.name} (${wfIdentifier}) 的站内信偏好，当前${enabled ? '已开启' : '已关闭'}`}
                        onClick={() => void handleTogglePreference(pref)}
                      >
                        {togglingWorkflowId === wfIdentifier
                          ? '更新中...'
                          : enabled
                            ? '关闭站内信'
                            : '开启站内信'}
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
  const allSubscribers = useMemo(() => [...PRESET_SUBSCRIBERS, ...customSubscribers], [customSubscribers]);
  const [newSubId, setNewSubId] = useState('');
  const [newSubLabel, setNewSubLabel] = useState('');
  const [subscriberInput, setSubscriberInput] = useState(DEFAULT_SUBSCRIBER_ID);
  const [activeSubscriberId, setActiveSubscriberId] = useState(DEFAULT_SUBSCRIBER_ID);
  const [broadcastTargets, setBroadcastTargets] = useState<string[]>(['alice-ops', 'bob-pm', 'carol-dev']);
  const [broadcasting, setBroadcasting] = useState(false);
  const [broadcastResults, setBroadcastResults] = useState<BroadcastResultRow[]>([]);

  // Trigger panel state
  const [selectedWorkflowId, setSelectedWorkflowId] = useState('');
  const [subject, setSubject] = useState('Dopame OS 实时站内信测试');
  const [body, setBody] = useState('这是一条通过 Novu 同源网关与内置 Redis 实时推送的站内信通知。');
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

  const selectedEnv = useMemo(
    () => environments.find((e) => e._id === selectedEnvId) || environments[0] || null,
    [environments, selectedEnvId]
  );

  const activeSubObj = useMemo(
    () => allSubscribers.find((s) => s.id === activeSubscriberId) || { id: activeSubscriberId, label: activeSubscriberId, role: 'Custom' },
    [allSubscribers, activeSubscriberId]
  );

  const loadWorkspaceData = useCallback(async () => {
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
        throw new Error(`加载环境列表失败 (HTTP ${envRes.status})`);
      }
      const envJson = await envRes.json();
      const envList: NovuEnvironment[] = Array.isArray(envJson?.data) ? envJson.data : [];
      setEnvironments(envList);

      const devEnv = envList.find((e) => e.name?.toLowerCase() === 'development') || envList[0] || null;
      if (!devEnv) {
        throw new Error('当前账号尚未初始化 Development 环境');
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
    if (!selectedWorkflowId) {
      setTriggerFeedback({ kind: 'err', text: '请先创建或选择一个站内信工作流。' });
      return;
    }
    if (!apiKey) {
      setTriggerFeedback({ kind: 'err', text: '未获取到当前环境的 API Key，请先登录 Dashboard。' });
      return;
    }

    const parsedExtra = parseExtraPayloadJson();
    if (parsedExtra === null) {
      setTriggerFeedback({ kind: 'err', text: '附加 JSON Payload 格式无效（需为 JSON 对象）。' });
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
        message: `已投递队列 (acknowledged=${json?.data?.acknowledged ?? true})`,
      };
      setTriggerHistory((prev) => [entry, ...prev].slice(0, 15));
      setTriggerFeedback({
        kind: 'ok',
        text: `触发成功！transactionId=${txId}，等待实时推送到达右侧收件箱...`,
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
      setTriggerFeedback({ kind: 'err', text: `触发失败：${msg}` });
    } finally {
      setTriggering(false);
    }
  };

  // Feature 1: Multi-subscriber batch broadcast with live per-subscriber delivery/filter comparison
  const handleBatchBroadcast = async () => {
    if (!selectedWorkflowId || !apiKey) {
      setTriggerFeedback({ kind: 'err', text: '请先选择已激活工作流并确认环境已就绪。' });
      return;
    }
    if (broadcastTargets.length === 0) {
      setTriggerFeedback({ kind: 'err', text: '请至少勾选 1 个广播目标订阅者。' });
      return;
    }
    const parsedExtra = parseExtraPayloadJson();
    if (parsedExtra === null) {
      setTriggerFeedback({ kind: 'err', text: '附加 JSON Payload 格式无效（需为 JSON 对象）。' });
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
              detailText: '已入队，等待 Worker 执行...',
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
          text: `批量广播完成：共 ${updated.length} 位订阅者（已送达 ${deliveredCount}，偏好已拦截 ${filteredCount}）。`,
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
      setActivityText(`读取活动日志失败: ${err instanceof Error ? err.message : String(err)}`);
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
    if (!jwt || !selectedEnv?._id) {
      throw new Error('未检测到有效登录会话或 Development 环境');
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
      throw new Error(errJson?.message || `更新工作流失败 (HTTP ${updateRes.status})`);
    }
    const errJson = await createRes.json().catch(() => ({}));
    throw new Error(
      Array.isArray(errJson?.message)
        ? errJson.message.join('; ')
        : errJson?.message || `创建工作流失败 (HTTP ${createRes.status})`
    );
  };

  const handleCreateTemplate = async (tpl: WorkflowTemplateDef) => {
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
        text: `模板「${tpl.name}」(${tpl.workflowId}) 已${action === 'created' ? '一键创建并激活' : '更新同步'}！可直接前往沙盒触发测试。`,
      });
    } catch (err) {
      setTemplateFeedback({
        kind: 'err',
        text: `模板创建失败：${err instanceof Error ? err.message : String(err)}`,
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
        text: `已导出 ${bundle.workflows.length} 个工作流定义（schema: dopame-novu-workflows/v1）。`,
      });
    } catch (err) {
      setIoFeedback({
        kind: 'err',
        text: `导出失败：${err instanceof Error ? err.message : String(err)}`,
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
    setIoFeedback(null);
    const raw = importJsonText.trim();
    if (!raw) {
      setIoFeedback({ kind: 'err', text: '请先粘贴或选择工作流 JSON 内容。' });
      return;
    }

    let parsed: any;
    try {
      parsed = JSON.parse(raw);
    } catch {
      setIoFeedback({ kind: 'err', text: 'JSON 语法无效，请检查格式。' });
      return;
    }

    const list: any[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.workflows)
        ? parsed.workflows
        : [];
    if (list.length === 0) {
      setIoFeedback({ kind: 'err', text: '未检测到有效的 workflows 数组（请提供非空工作流列表）。' });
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
          errors.push(`跳过无效条目 (${wfId || '缺少 workflowId'})`);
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
        text: `导入完成：新建 ${created} 个，更新 ${updated} 个，失败 ${errors.length} 个${errors.length ? `（${errors.join('；')}）` : ''}。`,
      });
    } finally {
      setImporting(false);
    }
  };

  // Feature 4: Load Delivery & Preference-Filter Analytics
  const loadAnalytics = useCallback(async () => {
    if (!apiKey) return;
    setAnalyticsLoading(true);
    setAnalyticsError(null);
    try {
      const res = await fetch('/v1/notifications?limit=50&page=0', {
        headers: { Authorization: `ApiKey ${apiKey}` },
        cache: 'no-store',
      });
      if (!res.ok) {
        throw new Error(`加载通知执行记录失败 (HTTP ${res.status})`);
      }
      const json = await res.json();
      const raw: any[] = Array.isArray(json?.data) ? json.data : [];
      const mapped: AnalyticsNotificationItem[] = raw.map((item) => {
        const cls = classifyNotificationOutcome(item);
        return {
          id: String(item._id || item.id || item.transactionId || Math.random()),
          transactionId: String(item.transactionId || '—'),
          workflowName: String(item.template?.name || '未命名工作流'),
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

  return (
    <div className="pg-shell">
      <header className="pg-topbar" role="banner">
        <div className="pg-brand">
          <span className="pg-mark" aria-hidden="true">N</span>
          <div>
            <h1>Novu 站内信测试台（Inbox Playground）</h1>
            <p className="pg-subtitle">
              多订阅者实时沙盒 · 预设模板库与 JSON 导入导出 · 投递与偏好拦截统计分析
            </p>
          </div>
        </div>
        <nav className="pg-nav-actions" aria-label="测试台全局导航">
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
            {socketStatus === 'connected' ? '实时通道就绪' : '通道检测中'}
          </span>
          <a href="/" className="pg-btn pg-btn-secondary" aria-label="返回 Novu 主控制台">
            返回 Novu 控制台
          </a>
          <a href="/_setup" className="pg-btn pg-btn-secondary" aria-label="查看五服务健康状态与配置">
            服务状态与配置
          </a>
        </nav>
      </header>

      {loading ? (
        <section className="pg-card pg-empty-auth" role="status" aria-live="polite">
          <h2>正在自动关联当前登录环境...</h2>
          <p>正在读取当前同源登录会话、Development 环境标识符与工作流列表。</p>
        </section>
      ) : !jwt ? (
        <section className="pg-card pg-empty-auth" role="alert">
          <h2>尚未登录 Novu 控制台</h2>
          <p>请先在同源 Novu 控制台完成注册或登录，测试台将自动关联当前 Development 环境与 API Key。</p>
          <a href="/auth/sign-in" className="pg-btn pg-btn-primary" aria-label="前往登录或注册 Novu 控制台">
            前往登录 / 注册
          </a>
        </section>
      ) : loadError ? (
        <section className="pg-card pg-empty-auth" role="alert">
          <h2>环境加载失败</h2>
          <p>{loadError}</p>
          <button
            type="button"
            className="pg-btn pg-btn-primary"
            aria-label="重新加载 Novu 工作区环境"
            onClick={() => void loadWorkspaceData()}
          >
            重试加载
          </button>
        </section>
      ) : (
        <>
          {/* Feature Tabs */}
          <div className="pg-tabs-bar" role="tablist" aria-label="站内信测试台功能分区">
            <button
              id="tab-sandbox"
              type="button"
              role="tab"
              aria-selected={activeTab === 'sandbox'}
              aria-controls="panel-sandbox"
              className="pg-tab-btn"
              onClick={() => setActiveTab('sandbox')}
            >
              1. 多订阅者实时沙盒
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
              2. 预设模板库与 JSON 导入/导出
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
              3. 投递与偏好拦截统计
            </button>
          </div>

          {/* TAB 1: Multi-Subscriber Real-Time Sandbox */}
          {activeTab === 'sandbox' && (
            <main id="panel-sandbox" role="tabpanel" aria-labelledby="tab-sandbox" className="pg-grid">
              <section className="pg-card" aria-labelledby="trigger-panel-title">
                <div className="pg-card-head">
                  <div>
                    <h2 id="trigger-panel-title">多订阅者工作流触发与批量广播</h2>
                    <p className="pg-card-sub">切换角色订阅者独立验证收件箱与偏好，或一键批量广播对比送达与拦截</p>
                  </div>
                  <button
                    id="btn-refresh-workflows"
                    type="button"
                    className="pg-btn pg-btn-secondary pg-btn-sm"
                    aria-label="刷新当前环境工作流列表"
                    onClick={() => void loadWorkspaceData()}
                  >
                    刷新工作流
                  </button>
                </div>

                <div className="pg-meta-strip" aria-label="当前关联环境信息">
                  <span>
                    环境：<strong>{selectedEnv?.name || 'Development'}</strong>
                  </span>
                  <span>
                    Application ID：<code>{selectedEnv?.identifier || '—'}</code>
                  </span>
                  <span>
                    API Key：<code>{apiKey ? `${apiKey.slice(0, 6)}••••` : '未找到'}</code>
                  </span>
                </div>

                {/* Preset & Custom Multi-Subscriber Selector */}
                <div style={{ marginBottom: '12px' }}>
                  <div style={{ fontSize: '12.5px', fontWeight: 600, marginBottom: '6px' }}>
                    多角色订阅者（勾选参与广播，点击切换右侧收件箱）：
                  </div>
                  <div className="pg-sub-grid" role="group" aria-label="多角色订阅者列表">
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
                              aria-label={`勾选广播目标订阅者 ${sub.label} (${sub.id})`}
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
                            aria-label={`切换右侧收件箱至订阅者 ${sub.label} (${sub.id})`}
                            onClick={() => selectActiveSubscriber(sub.id)}
                          >
                            {isActive ? '当前监听' : '切换'}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <form
                    onSubmit={handleAddCustomSubscriber}
                    style={{ display: 'flex', gap: '6px', marginTop: '8px' }}
                    aria-label="添加自定义订阅者表单"
                  >
                    <input
                      id="pg-new-sub-id"
                      type="text"
                      value={newSubId}
                      onChange={(e) => setNewSubId(e.target.value)}
                      placeholder="新订阅者 ID（如 dave-qa）"
                      aria-label="新自定义订阅者 ID"
                      style={{ flex: 1, padding: '6px 9px', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '12.5px' }}
                    />
                    <input
                      id="pg-new-sub-label"
                      type="text"
                      value={newSubLabel}
                      onChange={(e) => setNewSubLabel(e.target.value)}
                      placeholder="角色备注（可选）"
                      aria-label="新自定义订阅者角色备注"
                      style={{ width: '130px', padding: '6px 9px', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '12.5px' }}
                    />
                    <button
                      id="btn-add-subscriber"
                      type="submit"
                      className="pg-btn pg-btn-secondary pg-btn-sm"
                      aria-label="添加并切换至自定义订阅者"
                    >
                      + 添加订阅者
                    </button>
                  </form>
                </div>

                <form className="pg-form" onSubmit={(e) => void handleTrigger(e)} aria-label="触发站内信通知表单">
                  <div className="pg-field">
                    <label htmlFor="pg-subscriber-id">当前单发订阅者 ID（Subscriber ID）</label>
                    <div className="pg-inline-row">
                      <input
                        id="pg-subscriber-id"
                        type="text"
                        value={subscriberInput}
                        onChange={(e) => setSubscriberInput(e.target.value)}
                        placeholder="dopame-demo-subscriber"
                      />
                      <button
                        id="btn-apply-subscriber"
                        type="button"
                        className="pg-btn pg-btn-secondary"
                        aria-label="应用输入的订阅者 ID 到右侧收件箱"
                        onClick={() => selectActiveSubscriber(subscriberInput)}
                      >
                        切换订阅者
                      </button>
                    </div>
                  </div>

                  <div className="pg-field">
                    <label htmlFor="pg-workflow-select">选择站内信工作流（Workflow）</label>
                    <select
                      id="pg-workflow-select"
                      value={selectedWorkflowId}
                      onChange={(e) => setSelectedWorkflowId(e.target.value)}
                      aria-label="选择要触发的站内信工作流"
                    >
                      {workflows.length === 0 ? (
                        <option value="">（当前环境暂无工作流，可前往「模板库」一键创建）</option>
                      ) : (
                        workflows.map((wf) => (
                          <option key={wf._id || wf.workflowId} value={wf.workflowId}>
                            {wf.name} ({wf.workflowId}) {wf.active === false ? '[未激活]' : '[已激活]'}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className="pg-field">
                    <label htmlFor="pg-subject">测试标题（payload.subject）</label>
                    <input id="pg-subject" type="text" value={subject} onChange={(e) => setSubject(e.target.value)} />
                  </div>

                  <div className="pg-field">
                    <label htmlFor="pg-body">测试正文（payload.body）</label>
                    <textarea id="pg-body" rows={2} value={body} onChange={(e) => setBody(e.target.value)} />
                  </div>

                  <div className="pg-field">
                    <label htmlFor="pg-payload">附加 JSON Payload（可选）</label>
                    <textarea id="pg-payload" rows={2} value={extraPayload} onChange={(e) => setExtraPayload(e.target.value)} />
                  </div>

                  <div className="pg-inline-row" style={{ flexWrap: 'wrap' }}>
                    <button
                      id="btn-trigger-inapp"
                      type="submit"
                      className="pg-btn pg-btn-primary"
                      disabled={triggering || !selectedWorkflowId}
                      aria-label="向当前订阅者触发站内信通知"
                    >
                      {triggering ? '触发中...' : '触发站内信通知'}
                    </button>
                    <button
                      id="btn-broadcast-inapp"
                      type="button"
                      className="pg-btn pg-btn-secondary"
                      disabled={broadcasting || !selectedWorkflowId || broadcastTargets.length === 0}
                      aria-label={`一键批量广播给已勾选的 ${broadcastTargets.length} 位订阅者`}
                      onClick={() => void handleBatchBroadcast()}
                    >
                      {broadcasting ? '广播投递中...' : `一键批量广播 (${broadcastTargets.length} 人)`}
                    </button>
                    <button
                      id="btn-check-activity"
                      type="button"
                      className="pg-btn pg-btn-secondary"
                      aria-label="查看当前订阅者的投递与偏好过滤活动日志"
                      onClick={() => void handleLoadActivity()}
                    >
                      查看活动日志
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
                      批量广播送达与偏好拦截对比结果：
                    </strong>
                    <table className="pg-table" aria-label="多订阅者批量广播结果对比表">
                      <thead>
                        <tr>
                          <th>订阅者</th>
                          <th>状态</th>
                          <th>耗时</th>
                          <th>执行详情</th>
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
                                  ? '已送达'
                                  : row.deliveryState === 'filtered'
                                    ? '偏好已拦截'
                                    : row.deliveryState === 'failed'
                                      ? '失败'
                                      : '处理中'}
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
                  <strong style={{ fontSize: '13px' }}>单发触发历史（最近 {triggerHistory.length} 条）</strong>
                  {triggerHistory.length === 0 ? (
                    <p style={{ margin: '6px 0 0', fontSize: '12px', color: 'var(--text-muted)' }}>
                      点击「触发站内信通知」后将记录 transactionId 与实时到达耗时。
                    </p>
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
                                ? `已送达 ${item.deliveredLatencyMs}ms`
                                : item.status === 'ok'
                                  ? '已触发'
                                  : '失败'}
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
                      Novu 活动执行日志（/v1/notifications）：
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
                    <h2 id="templates-lib-title">站内信工作流预设模板库（一键创建即用）</h2>
                    <p className="pg-card-sub">
                      内置 3 套高频中文站内信通知模板，一键调用 Novu <code>POST /v2/workflows</code> 在当前环境生成激活工作流
                    </p>
                  </div>
                  <span className="pg-pill pg-pill-info" role="status">
                    当前环境工作流：{workflows.length} 个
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
                  {PRESET_WORKFLOW_TEMPLATES.map((tpl) => {
                    const exists = workflows.some((w) => w.workflowId === tpl.workflowId);
                    const busy = creatingTemplateId === tpl.workflowId;
                    return (
                      <article key={tpl.workflowId} className="pg-template-card" data-template-id={tpl.workflowId}>
                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                            <strong>{tpl.name}</strong>
                            <span className={`pg-pill ${exists ? 'pg-pill-ok' : 'pg-pill-info'}`}>
                              {exists ? '已创建' : tpl.category}
                            </span>
                          </div>
                          <p style={{ margin: '0 0 8px', fontSize: '12px', color: 'var(--text-muted)' }}>
                            {tpl.description}
                          </p>
                          <div className="pg-template-preview">
                            <div>
                              <strong>ID：</strong>
                              <code>{tpl.workflowId}</code>
                            </div>
                            <div style={{ marginTop: '4px' }}>
                              <strong>标题：</strong>
                              {tpl.subject}
                            </div>
                            <div style={{ marginTop: '4px' }}>
                              <strong>正文：</strong>
                              {tpl.body}
                            </div>
                          </div>
                        </div>
                        <div className="pg-inline-row">
                          <button
                            type="button"
                            className="pg-btn pg-btn-primary pg-btn-sm"
                            disabled={busy}
                            aria-label={`一键创建并激活模板工作流 ${tpl.name} (${tpl.workflowId})`}
                            onClick={() => void handleCreateTemplate(tpl)}
                          >
                            {busy ? '创建中...' : exists ? '同步更新模板' : '一键创建并激活'}
                          </button>
                          {exists && (
                            <button
                              type="button"
                              className="pg-btn pg-btn-secondary pg-btn-sm"
                              aria-label={`前往沙盒触发测试 ${tpl.name}`}
                              onClick={() => handleUseTemplateInSandbox(tpl)}
                            >
                              去沙盒触发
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
                    <h2 id="json-io-title">工作流配置 JSON 导出与导入</h2>
                    <p className="pg-card-sub">
                      导出当前环境的全部站内信工作流为标准 JSON 以便迁移/备份，或粘贴 JSON 自动重建与更新工作流
                    </p>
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
                    <label htmlFor="pg-export-json">导出工作流 JSON（当前环境）</label>
                    <div className="pg-inline-row" style={{ marginBottom: '6px' }}>
                      <button
                        id="btn-export-workflows"
                        type="button"
                        className="pg-btn pg-btn-primary pg-btn-sm"
                        aria-label="导出当前环境工作流为 JSON"
                        onClick={() => void handleExportWorkflowsJson()}
                      >
                        导出当前环境 JSON ({workflows.length})
                      </button>
                      <button
                        id="btn-download-export"
                        type="button"
                        className="pg-btn pg-btn-secondary pg-btn-sm"
                        disabled={!exportJsonText}
                        aria-label="下载导出的工作流 JSON 文件"
                        onClick={handleDownloadExportJson}
                      >
                        下载 .json
                      </button>
                      <button
                        id="btn-copy-to-import"
                        type="button"
                        className="pg-btn pg-btn-secondary pg-btn-sm"
                        disabled={!exportJsonText}
                        aria-label="将导出 JSON 填充到右侧导入区用于验证"
                        onClick={() => setImportJsonText(exportJsonText)}
                      >
                        填入导入区
                      </button>
                    </div>
                    <textarea
                      id="pg-export-json"
                      className="pg-code-area"
                      readOnly
                      value={exportJsonText}
                      placeholder="点击「导出当前环境 JSON」生成标准工作流配置..."
                    />
                  </div>

                  <div className="pg-field">
                    <label htmlFor="pg-import-json">导入工作流 JSON（新建或覆盖更新）</label>
                    <div className="pg-inline-row" style={{ marginBottom: '6px' }}>
                      <button
                        id="btn-import-workflows"
                        type="button"
                        className="pg-btn pg-btn-primary pg-btn-sm"
                        disabled={importing}
                        aria-label="校验并导入 JSON 中的工作流到当前 Novu 环境"
                        onClick={() => void handleImportWorkflowsJson()}
                      >
                        {importing ? '导入同步中...' : '校验并导入到 Novu'}
                      </button>
                      <button
                        id="btn-fill-sample-import"
                        type="button"
                        className="pg-btn pg-btn-secondary pg-btn-sm"
                        aria-label="填充示例导入工作流 JSON"
                        onClick={() =>
                          setImportJsonText(
                            JSON.stringify(
                              {
                                schema: 'dopame-novu-workflows/v1',
                                workflows: [
                                  {
                                    workflowId: 'dopame-imported-alert',
                                    name: 'JSON 导入安全告警',
                                    description: '通过 JSON 导入器自动创建的站内信工作流',
                                    active: true,
                                    inApp: {
                                      subject: '【安全告警】{{payload.subject}}',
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
                        填充示例 JSON
                      </button>
                    </div>
                    <textarea
                      id="pg-import-json"
                      className="pg-code-area"
                      value={importJsonText}
                      onChange={(e) => setImportJsonText(e.target.value)}
                      placeholder='粘贴 {"workflows": [{"workflowId": "...", "name": "...", "inApp": {"subject": "...", "body": "..."}}]}'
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
                    <h2 id="analytics-title">站内信投递与偏好拦截统计分析</h2>
                    <p className="pg-card-sub">
                      实时聚合 Novu <code>/v1/notifications</code> 执行明细与实时到达延迟，量化呈现偏好过滤效果
                    </p>
                  </div>
                  <button
                    id="btn-refresh-analytics"
                    type="button"
                    className="pg-btn pg-btn-primary pg-btn-sm"
                    disabled={analyticsLoading}
                    aria-label="刷新投递与偏好拦截统计数据"
                    onClick={() => void loadAnalytics()}
                  >
                    {analyticsLoading ? '统计中...' : '刷新统计'}
                  </button>
                </div>

                {analyticsError && (
                  <div className="pg-feedback pg-feedback-err" role="alert" style={{ marginBottom: '12px' }}>
                    {analyticsError}
                  </div>
                )}

                <div className="pg-kpi-grid" role="region" aria-label="核心投递指标卡片">
                  <div className="pg-kpi-card">
                    <span className="pg-kpi-label">总触发次数</span>
                    <strong id="kpi-total" className="pg-kpi-value">
                      {analyticsMetrics.total}
                    </strong>
                  </div>
                  <div className="pg-kpi-card pg-kpi-ok">
                    <span className="pg-kpi-label">成功送达数</span>
                    <strong id="kpi-delivered" className="pg-kpi-value">
                      {analyticsMetrics.delivered}
                    </strong>
                  </div>
                  <div className="pg-kpi-card pg-kpi-warn">
                    <span className="pg-kpi-label">偏好拦截 / 跳过</span>
                    <strong id="kpi-filtered" className="pg-kpi-value">
                      {analyticsMetrics.filtered}
                    </strong>
                  </div>
                  <div className="pg-kpi-card">
                    <span className="pg-kpi-label">执行失败数</span>
                    <strong id="kpi-failed" className="pg-kpi-value">
                      {analyticsMetrics.failed}
                    </strong>
                  </div>
                  <div className="pg-kpi-card pg-kpi-info">
                    <span className="pg-kpi-label">实际送达率</span>
                    <strong id="kpi-rate" className="pg-kpi-value">
                      {analyticsMetrics.rate}%
                    </strong>
                  </div>
                  <div className="pg-kpi-card pg-kpi-info">
                    <span className="pg-kpi-label">平均实时耗时</span>
                    <strong id="kpi-avg-latency" className="pg-kpi-value">
                      {analyticsMetrics.avgLatencyMs !== null ? `${analyticsMetrics.avgLatencyMs}ms` : '—'}
                    </strong>
                  </div>
                </div>

                <h3 style={{ margin: '8px 0 8px', fontSize: '14px' }}>按工作流维度统计</h3>
                <table className="pg-table" id="pg-workflow-stats-table" aria-label="按工作流维度投递与拦截统计表">
                  <thead>
                    <tr>
                      <th>工作流名称 / ID</th>
                      <th>总触发</th>
                      <th>已送达</th>
                      <th>偏好拦截</th>
                      <th>失败</th>
                      <th>送达率</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analyticsMetrics.workflowBreakdown.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ color: 'var(--text-muted)' }}>
                          暂无触发记录，请先在「多订阅者实时沙盒」触发工作流。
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
                    最近执行记录明细（显示 {filteredAnalyticsItems.length} / {analyticsItems.length} 条）
                  </h3>
                  <div className="pg-filter-row" role="group" aria-label="按执行状态筛选通知记录">
                    {(
                      [
                        ['all', '全部'],
                        ['delivered', '已送达'],
                        ['filtered', '偏好已拦截'],
                        ['failed', '失败'],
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
                        aria-label={`按状态筛选：${label}`}
                        onClick={() => setAnalyticsFilter(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <table className="pg-table" id="pg-analytics-log-table" aria-label="站内信执行与偏好过滤记录表">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>工作流</th>
                      <th>订阅者</th>
                      <th>状态</th>
                      <th>执行步骤明细</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAnalyticsItems.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ color: 'var(--text-muted)' }}>
                          当前筛选条件下暂无记录。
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
                                ? '已送达'
                                : item.outcome === 'filtered'
                                  ? '偏好已拦截'
                                  : item.outcome === 'failed'
                                    ? '失败'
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
