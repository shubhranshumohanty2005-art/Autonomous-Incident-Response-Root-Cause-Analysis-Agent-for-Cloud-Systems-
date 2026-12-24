import { useEffect, useRef, useState } from 'react';
import { BookOpen, Clock, Send, ShieldAlert, Sparkles, Wifi, WifiOff } from 'lucide-react';
import type { ChatMessage, KnowledgeCitation } from '@opspilot/shared';
import { apiClient } from '@/api/client';
import { useIncidentsQuery } from '@/api/queries';
import { env } from '@/lib/env';
import { formatDateTimeWithTz } from '@/lib/format';
import { getSocket, onChatToken } from '@/lib/socket';
import { useUiStore } from '@/stores/uiStore';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Drawer,
  Input,
  MockBanner,
  ProviderModeBadge,
  SafeMarkdown,
  Select,
} from '@/components/ui';

const COMMON_TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'Asia/Kolkata',
];

function createSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `chat-${crypto.randomUUID()}`;
  }
  return `chat-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function ChatPage() {
  const timezone = useUiStore((s) => s.timezone);
  const setTimezone = useUiStore((s) => s.setTimezone);
  const addToast = useUiStore((s) => s.addToast);
  const incidentsQuery = useIncidentsQuery({ limit: 15 });

  const [sessionId] = useState<string>(() => createSessionId());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(env.useMocks);
  const [input, setInput] = useState('');
  const [incidentId, setIncidentId] = useState('');
  const [sending, setSending] = useState(false);
  const [socketConnected, setSocketConnected] = useState(false);
  const [activeCitation, setActiveCitation] = useState<KnowledgeCitation | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const streamTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    if (!env.useMocks) {
      setHistoryLoading(false);
      return;
    }
    let cancelled = false;
    setHistoryLoading(true);
    apiClient
      .getChatHistory(sessionId)
      .then((res) => {
        if (!cancelled) setMessages(res.messages);
      })
      .catch((err) => {
        if (!cancelled) {
          addToast({
            title: 'Could not load chat history',
            description: err instanceof Error ? err.message : 'Unexpected error',
            tone: 'error',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, addToast]);

  useEffect(() => {
    const clearPendingTimeout = () => {
      if (streamTimeoutRef.current !== null) {
        window.clearTimeout(streamTimeoutRef.current);
        streamTimeoutRef.current = null;
      }
    };

    const offToken = onChatToken((payload) => {
      if (payload.sessionId !== sessionId) return;
      clearPendingTimeout();
      setMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === payload.messageId);
        if (idx >= 0) {
          const updated = [...prev];
          const existing = updated[idx]!;
          updated[idx] = {
            ...existing,
            content: existing.content + payload.delta,
            citations: payload.citations ?? existing.citations,
            evidenceIds: payload.evidenceIds ?? existing.evidenceIds,
          };
          return updated;
        }
        return [
          ...prev,
          {
            id: payload.messageId,
            sessionId: payload.sessionId,
            incidentId: incidentId || null,
            role: 'assistant',
            content: payload.delta,
            citations: payload.citations ?? [],
            evidenceIds: payload.evidenceIds ?? [],
            timezone,
            createdAt: payload.timestamp,
          },
        ];
      });
      if (payload.done) setSending(false);
    });

    const socket = getSocket();
    if (!socket) {
      return () => {
        clearPendingTimeout();
        offToken();
      };
    }

    const onConnect = () => setSocketConnected(true);
    const onDisconnect = () => setSocketConnected(false);
    setSocketConnected(socket.connected);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);

    return () => {
      clearPendingTimeout();
      offToken();
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
    };
  }, [sessionId, incidentId, timezone]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sessionId,
      incidentId: incidentId || null,
      role: 'user',
      content: trimmed,
      citations: [],
      evidenceIds: [],
      timezone,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);

    try {
      const res = await apiClient.sendChat({
        sessionId,
        incidentId: incidentId || null,
        message: trimmed,
        timezone,
      });

      // Mock/local fallback streaming simulation when Socket.IO server is disabled
      if (env.useMocks && res.replyPreview) {
        const assistantId = res.messageId;
        const chunks = res.replyPreview.match(/.{1,36}/g) ?? [res.replyPreview];
        setMessages((prev) => [
          ...prev,
          {
            id: assistantId,
            sessionId: res.sessionId,
            incidentId: incidentId || null,
            role: 'assistant',
            content: '',
            citations: res.citations ?? [],
            evidenceIds: res.evidenceIds ?? [],
            provider: 'recorded',
            model: 'mock-contract-stub',
            timezone,
            createdAt: new Date().toISOString(),
          },
        ]);

        chunks.forEach((chunk, i) => {
          window.setTimeout(() => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + chunk } : m)),
            );
            if (i === chunks.length - 1) setSending(false);
          }, (i + 1) * 45);
        });
        return;
      }

      // Guard against indefinite spinner if live Socket.IO event never arrives
      if (streamTimeoutRef.current !== null) {
        window.clearTimeout(streamTimeoutRef.current);
      }
      streamTimeoutRef.current = window.setTimeout(async () => {
        streamTimeoutRef.current = null;
        try {
          const history = await apiClient.getChatHistory(res.sessionId);
          setMessages(history.messages);
        } catch (pollErr) {
          addToast({
            title: 'Stream timed out',
            description:
              pollErr instanceof Error
                ? pollErr.message
                : 'Live reply was not received. Check WebSocket connection and retry.',
            tone: 'warning',
          });
        } finally {
          setSending(false);
        }
      }, 15_000);
    } catch (err) {
      const errorText = err instanceof Error ? err.message : 'Unable to send message.';
      addToast({ title: 'Chat request failed', description: errorText, tone: 'error' });
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sessionId,
          role: 'assistant',
          content: errorText,
          citations: [],
          evidenceIds: [],
          timezone,
          createdAt: new Date().toISOString(),
        },
      ]);
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-8.5rem)] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-fg">Read-Only Assistant</h1>
            <MockBanner />
            <Badge tone={socketConnected ? 'ok' : 'neutral'}>
              {socketConnected ? (
                <>
                  <Wifi className="h-3 w-3" aria-hidden="true" />
                  WS Live
                </>
              ) : (
                <>
                  <WifiOff className="h-3 w-3" aria-hidden="true" />
                  {env.useMocks ? 'Mock Stream' : 'WS Standby'}
                </>
              )}
            </Badge>
          </div>
          <p className="text-xs text-fg-muted mt-1">
            Ask timezone-aware questions over incidents, logs, traces, and runbooks. Read-only —
            cannot execute remediations.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Select
            aria-label="Incident context"
            value={incidentId}
            onChange={(e) => setIncidentId(e.target.value)}
            className="w-44"
          >
            <option value="">All incidents</option>
            {(incidentsQuery.data?.items ?? []).map((inc) => (
              <option key={inc.id} value={inc.id}>
                {inc.id}
              </option>
            ))}
          </Select>

          <Select
            aria-label="Display timezone"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            className="w-40"
          >
            {Array.from(new Set([timezone, ...COMMON_TIMEZONES])).map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div
        role="note"
        className="rounded-lg border border-border-strong bg-surface-elevated px-3.5 py-2 text-xs text-fg-secondary flex items-center gap-2"
      >
        <ShieldAlert className="h-4 w-4 text-accent shrink-0" aria-hidden="true" />
        <span>
          <strong>No execution outside approval flow:</strong> The assistant has read-only tools
          only and renders untrusted excerpts safely without executing scripts or actions.
        </span>
      </div>

      <Card className="flex-1 flex flex-col overflow-hidden">
        <CardContent className="flex-1 overflow-y-auto p-5 space-y-4">
          {historyLoading ? (
            <div className="h-full flex items-center justify-center text-xs text-fg-muted">
              Loading conversation history…
            </div>
          ) : messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-fg-muted space-y-2 py-12">
              <Sparkles className="h-8 w-8 text-accent" aria-hidden="true" />
              <p className="text-sm font-medium text-fg">Ask about any incident or runbook</p>
              <p className="text-xs max-w-sm">
                Example: &ldquo;Why did checkout 5xx spike in the last 30 minutes?&rdquo;
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div key={msg.id} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[85%] sm:max-w-[75%] rounded-xl px-4 py-3 space-y-2 border ${
                      isUser
                        ? 'bg-accent-soft border-accent/40 text-fg'
                        : 'bg-surface-elevated border-border text-fg'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-4 text-[10px] font-mono text-fg-muted">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="uppercase font-semibold">{msg.role}</span>
                        {!isUser && (
                          <ProviderModeBadge provider={msg.provider} model={msg.model} />
                        )}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-2.5 w-2.5" aria-hidden="true" />
                        {formatDateTimeWithTz(msg.createdAt, timezone)}
                      </span>
                    </div>
                    {msg.content ? (
                      <SafeMarkdown content={msg.content} className="space-y-1.5" />
                    ) : (
                      <p className="text-sm text-fg-muted">
                        {sending ? 'Streaming response...' : ''}
                      </p>
                    )}

                    {(msg.evidenceIds.length > 0 || msg.citations.length > 0) && (
                      <div className="pt-2 border-t border-border/70 flex flex-wrap gap-1.5">
                        {msg.evidenceIds.map((evId) => (
                          <Badge key={evId} tone="neutral" className="font-mono text-[10px]">
                            evidence:{evId}
                          </Badge>
                        ))}
                        {msg.citations.map((cit) => (
                          <button
                            key={cit.chunkId}
                            type="button"
                            onClick={() => setActiveCitation(cit)}
                            className="cursor-pointer"
                          >
                            <Badge
                              tone="accent"
                              className="font-mono text-[10px] hover:brightness-110"
                            >
                              <BookOpen className="h-3 w-3" aria-hidden="true" />
                              {cit.chunkId}
                            </Badge>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </CardContent>

        <form
          onSubmit={handleSend}
          className="p-3.5 border-t border-border bg-surface-elevated/60 flex items-center gap-2.5"
        >
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={`Ask OpsPilot (timestamps in ${timezone})...`}
            aria-label="Chat message input"
            disabled={sending}
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            loading={sending}
            disabled={!input.trim()}
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            Send
          </Button>
        </form>
      </Card>

      <Drawer
        open={Boolean(activeCitation)}
        onClose={() => setActiveCitation(null)}
        title={activeCitation?.title ?? 'Citation'}
        subtitle={activeCitation?.sourcePath}
      >
        {activeCitation && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <Badge tone="accent" className="font-mono">
                {activeCitation.chunkId}
              </Badge>
              <Badge tone="warn">Untrusted RAG Chunk</Badge>
              <Badge tone="neutral">Relevance: {(activeCitation.score * 100).toFixed(0)}%</Badge>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted mb-1">
                Section Heading
              </p>
              <p className="text-sm font-medium text-fg">{activeCitation.heading}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted mb-1">
                Indexed Excerpt (Untrusted Data)
              </p>
              <pre className="rounded-lg border border-border bg-surface-sunken p-3 font-mono text-xs text-fg-secondary whitespace-pre-wrap leading-relaxed">
                {activeCitation.excerpt}
              </pre>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
