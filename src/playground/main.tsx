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
const DEFAULT_SUBSCRIBER_ID = 'dopame-demo-subscriber';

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
  status?: string;
  active?: boolean;
  stepTypeOverviews?: string[];
  steps?: Array<{ type?: string; name?: string }>;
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

function getStoredJwt(): string | null {
  try {
    return window.localStorage.getItem(JWT_STORAGE_KEY);
  } catch {
    return null;
  }
}

interface LiveInboxPanelProps {
  applicationIdentifier: string;
  subscriberId: string;
  onNotificationReceived: (notification: any) => void;
  onSocketStatusChange: (status: 'connecting' | 'connected' | 'disconnected') => void;
  latestArrivalLatencyMs: number | null;
}

function LiveInboxInner({
  applicationIdentifier,
  subscriberId,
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

  const unreadCount = counts?.[0]?.count ?? 0;

  useEffect(() => {
    setSocketState('connecting');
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

    // Proactively verify socket readiness if already connected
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
            同源 WebSocket 实时推送（无需刷新）· 点击右上角齿轮可直接管理订阅者偏好
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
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
          aria-label="刷新站内信列表与偏好状态"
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

      {/* Real @novu/react inline <Inbox><InboxContent /></Inbox> */}
      <div className="pg-inbox-mount" id="pg-novu-inbox-container" aria-label="Novu 实时站内信收件箱组件">
        <Inbox
          applicationIdentifier={applicationIdentifier}
          subscriberId={subscriberId}
          backendUrl={window.location.origin}
          socketUrl={window.location.origin}
        >
          <InboxContent />
        </Inbox>
      </div>

      {/* Semantic status & preference mirror for humans and Dopame OS Agent */}
      <div className="pg-semantic-box" aria-labelledby="pg-semantic-title">
        <h3 id="pg-semantic-title">收件箱语义摘要与订阅者偏好状态</h3>
        <div id="pg-latest-notification">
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
          <span>工作流 In-App 偏好（同步自 Novu 偏好接口，支持点击直接切换）：</span>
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
                        aria-label={`切换工作流 ${wf.name} (${wfIdentifier}) 的站内信偏好，当前${enabled ? '已开启' : '已关闭'}`}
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

function PlaygroundApp() {
  const [jwt, setJwt] = useState<string | null>(() => getStoredJwt());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [environments, setEnvironments] = useState<NovuEnvironment[]>([]);
  const [selectedEnvId, setSelectedEnvId] = useState<string>('');
  const [apiKey, setApiKey] = useState<string>('');
  const [workflows, setWorkflows] = useState<NovuWorkflowSummary[]>([]);

  const [subscriberInput, setSubscriberInput] = useState(DEFAULT_SUBSCRIBER_ID);
  const [activeSubscriberId, setActiveSubscriberId] = useState(DEFAULT_SUBSCRIBER_ID);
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

  const lastTriggerTimeRef = useRef<number | null>(null);

  const selectedEnv = useMemo(
    () => environments.find((e) => e._id === selectedEnvId) || environments[0] || null,
    [environments, selectedEnvId]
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

      const devEnv =
        envList.find((e) => e.name?.toLowerCase() === 'development') || envList[0] || null;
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
            const inAppWf = list.find((w) =>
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

  const handleTrigger = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWorkflowId) {
      setTriggerFeedback({ kind: 'err', text: '请先在 Dashboard 创建一个站内信工作流，再点击刷新工作流。' });
      return;
    }
    if (!apiKey) {
      setTriggerFeedback({ kind: 'err', text: '未获取到当前环境的 API Key，请先登录 Dashboard。' });
      return;
    }

    let parsedExtra: Record<string, unknown> = {};
    try {
      const trimmed = extraPayload.trim();
      if (trimmed) parsedExtra = JSON.parse(trimmed);
    } catch {
      setTriggerFeedback({ kind: 'err', text: '附加 JSON Payload 格式无效，请检查语法。' });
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
          to: {
            subscriberId: activeSubscriberId,
          },
          payload: {
            subject,
            body,
            ...parsedExtra,
          },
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

  return (
    <div className="pg-shell">
      <header className="pg-topbar" role="banner">
        <div className="pg-brand">
          <span className="pg-mark" aria-hidden="true">N</span>
          <div>
            <h1>Novu 站内信测试台（Inbox Playground）</h1>
            <p className="pg-subtitle">
              同源挂载 @novu/react &lt;Inbox /&gt; · 验证实时 Socket.IO 推送与订阅者偏好过滤
            </p>
          </div>
        </div>
        <nav className="pg-nav-actions" aria-label="测试台导航">
          <span
            className={`pg-pill ${
              socketStatus === 'connected'
                ? 'pg-pill-ok'
                : socketStatus === 'connecting'
                  ? 'pg-pill-info'
                  : 'pg-pill-warn'
            }`}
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
        <section className="pg-card pg-empty-auth">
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
          <button type="button" className="pg-btn pg-btn-primary" onClick={() => void loadWorkspaceData()}>
            重试加载
          </button>
        </section>
      ) : (
        <main className="pg-grid" role="main">
          {/* Left Panel: Workflow Trigger & Activity */}
          <section className="pg-card" aria-labelledby="trigger-panel-title">
            <div className="pg-card-head">
              <div>
                <h2 id="trigger-panel-title">工作流触发面板</h2>
                <p className="pg-card-sub">自动关联 Development 环境，一键触发站内信工作流并验证实时送达</p>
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
              <span>
                同源地址：<code>{window.location.origin}</code>
              </span>
            </div>

            <form className="pg-form" onSubmit={(e) => void handleTrigger(e)} aria-label="触发站内信通知表单">
              <div className="pg-field">
                <label htmlFor="pg-subscriber-id">测试订阅者 ID（Subscriber ID）</label>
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
                    aria-label="切换右侧收件箱监听的订阅者 ID"
                    onClick={() => {
                      const next = subscriberInput.trim() || DEFAULT_SUBSCRIBER_ID;
                      setActiveSubscriberId(next);
                      setLatestArrivalLatencyMs(null);
                    }}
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
                    <option value="">（当前环境暂无工作流，请先前往控制台创建）</option>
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
                <input
                  id="pg-subject"
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                />
              </div>

              <div className="pg-field">
                <label htmlFor="pg-body">测试正文（payload.body）</label>
                <textarea
                  id="pg-body"
                  rows={2}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              </div>

              <div className="pg-field">
                <label htmlFor="pg-payload">附加 JSON Payload（可选）</label>
                <textarea
                  id="pg-payload"
                  rows={2}
                  value={extraPayload}
                  onChange={(e) => setExtraPayload(e.target.value)}
                />
              </div>

              <div className="pg-inline-row">
                <button
                  id="btn-trigger-inapp"
                  type="submit"
                  className="pg-btn pg-btn-primary"
                  disabled={triggering || !selectedWorkflowId}
                  aria-label="触发站内信通知"
                >
                  {triggering ? '触发中...' : '触发站内信通知'}
                </button>
                <button
                  id="btn-check-activity"
                  type="button"
                  className="pg-btn pg-btn-secondary"
                  aria-label="查看当前订阅者的投递与偏好过滤活动日志"
                  onClick={() => void handleLoadActivity()}
                >
                  查看投递 / 偏好过滤记录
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

            <hr className="pg-section-divider" />

            <div>
              <strong style={{ fontSize: '13px' }}>触发历史日志（最近 {triggerHistory.length} 条）</strong>
              {triggerHistory.length === 0 ? (
                <p style={{ margin: '6px 0 0', fontSize: '12px', color: 'var(--text-muted)' }}>
                  点击上方「触发站内信通知」后，此处将记录 transactionId 与实时送达耗时。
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

          {/* Right Panel: Real @novu/react <Inbox /> */}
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
                onNotificationReceived={handleNotificationReceived}
                onSocketStatusChange={setSocketStatus}
                latestArrivalLatencyMs={latestArrivalLatencyMs}
              />
            </NovuProvider>
          )}
        </main>
      )}
    </div>
  );
}

const rootEl = document.getElementById('playground-root');
if (rootEl) {
  createRoot(rootEl).render(<PlaygroundApp />);
}
