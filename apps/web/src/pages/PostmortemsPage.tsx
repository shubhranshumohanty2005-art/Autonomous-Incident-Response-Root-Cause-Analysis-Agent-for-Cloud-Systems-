import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Eye, FileText, Pencil, Plus, Save, Trash2 } from 'lucide-react';
import type { Postmortem } from '@opspilot/shared';
import { apiClient } from '@/api/client';
import { usePostmortemsQuery, useUpdatePostmortemMutation } from '@/api/queries';
import { buildPostmortemMarkdown, downloadTextFile } from '@/lib/exportMarkdown';
import { formatTimestamp } from '@/lib/format';
import { hasRequiredRole } from '@/lib/severity';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  Input,
  MockBanner,
  PageSkeleton,
  SafeMarkdown,
  Select,
  Textarea,
} from '@/components/ui';

export function PostmortemsPage() {
  const pmQuery = usePostmortemsQuery();
  const updateMutation = useUpdatePostmortemMutation();
  const user = useAuthStore((s) => s.user);
  const timezone = useUiStore((s) => s.timezone);
  const addToast = useUiStore((s) => s.addToast);

  const canEdit = hasRequiredRole(user?.role, 'responder');
  const [selectedId, setSelectedId] = useState<string>('');
  const [draft, setDraft] = useState<Postmortem | null>(null);
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');
  const [exporting, setExporting] = useState(false);
  const [newFollowUpTitle, setNewFollowUpTitle] = useState('');
  const [newFollowUpOwner, setNewFollowUpOwner] = useState('');

  const list = pmQuery.data?.items ?? [];
  const active = list.find((p) => p.id === selectedId) ?? list[0] ?? null;

  useEffect(() => {
    if (active) {
      setDraft(structuredClone(active));
    }
  }, [active]);

  if (pmQuery.isLoading) return <PageSkeleton cards={2} />;
  if (pmQuery.isError) {
    return (
      <ErrorState
        message={
          pmQuery.error instanceof Error ? pmQuery.error.message : 'Failed to load postmortems.'
        }
        onRetry={() => void pmQuery.refetch()}
      />
    );
  }

  const handleSave = () => {
    if (!draft) return;
    updateMutation.mutate({
      id: draft.id,
      patch: {
        title: draft.title,
        summary: draft.summary,
        impact: draft.impact,
        rootCause: draft.rootCause,
        status: draft.status,
        followUps: draft.followUps,
        lessonsLearned: draft.lessonsLearned,
      },
    });
  };

  const handleExport = async () => {
    if (!draft) return;
    setExporting(true);
    try {
      const md = await apiClient.exportPostmortem(draft.id);
      downloadTextFile(`${draft.id}.md`, md, 'text/markdown');
      addToast({ title: `Exported ${draft.id}.md`, tone: 'info' });
    } catch (err) {
      addToast({
        title: 'Export failed',
        description: err instanceof Error ? err.message : 'Unable to export postmortem Markdown.',
        tone: 'error',
      });
    } finally {
      setExporting(false);
    }
  };

  const handleAddFollowUp = () => {
    if (!draft || !newFollowUpTitle.trim()) return;
    setDraft({
      ...draft,
      followUps: [
        ...draft.followUps,
        {
          id: `fu-${draft.followUps.length + 1}`,
          title: newFollowUpTitle.trim(),
          owner: newFollowUpOwner.trim() || 'unassigned',
          priority: 'p2',
          status: 'open',
        },
      ],
    });
    setNewFollowUpTitle('');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-fg">Blameless Postmortems</h1>
            <MockBanner />
          </div>
          <p className="text-xs text-fg-muted mt-1">
            Editable incident reviews, follow-up tracking, and one-click Markdown export.
          </p>
        </div>
        {draft && (
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              variant={viewMode === 'edit' ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setViewMode('edit')}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              Edit
            </Button>
            <Button
              variant={viewMode === 'preview' ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setViewMode('preview')}
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              Safe Preview
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={exporting}
              onClick={() => void handleExport()}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export Markdown
            </Button>
            {canEdit && draft.status !== 'published' && (
              <Button
                variant="outline"
                size="sm"
                loading={updateMutation.isPending}
                onClick={() => {
                  const nextStatus = draft.status === 'draft' ? 'reviewed' : 'published';
                  setDraft({ ...draft, status: nextStatus });
                  updateMutation.mutate({ id: draft.id, patch: { status: nextStatus } });
                }}
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                {draft.status === 'draft' ? 'Mark Reviewed' : 'Publish'}
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              disabled={!canEdit}
              loading={updateMutation.isPending}
              title={!canEdit ? 'Requires responder/operator role' : undefined}
              onClick={handleSave}
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              Save Changes
            </Button>
          </div>
        )}
      </div>

      {list.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-5 w-5" aria-hidden="true" />}
          title="No postmortems yet"
          description="Postmortems are drafted once incidents are mitigated or resolved."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
          <Card className="lg:col-span-1 h-fit">
            <CardHeader>
              <CardTitle>Documents ({list.length})</CardTitle>
            </CardHeader>
            <CardContent className="p-2 space-y-1">
              {list.map((pm) => {
                const isActive = pm.id === draft?.id;
                return (
                  <button
                    key={pm.id}
                    type="button"
                    onClick={() => setSelectedId(pm.id)}
                    className={`w-full text-left rounded-lg p-3 transition-colors cursor-pointer space-y-1 ${
                      isActive
                        ? 'bg-accent-soft border border-accent/40'
                        : 'hover:bg-surface-hover border border-transparent'
                    }`}
                  >
                    <p className="text-xs font-semibold text-fg line-clamp-2">{pm.title}</p>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] text-fg-muted">{pm.incidentId}</span>
                      <Badge
                        tone={
                          pm.status === 'published'
                            ? 'ok'
                            : pm.status === 'reviewed'
                              ? 'accent'
                              : 'warn'
                        }
                        className="text-[10px] uppercase"
                      >
                        {pm.status}
                      </Badge>
                    </div>
                  </button>
                );
              })}
            </CardContent>
          </Card>

          {draft && (
            <div className="lg:col-span-3 space-y-5">
              {draft.status === 'draft' && (
                <div
                  role="note"
                  className="rounded-lg border border-warn-border bg-warn-bg/60 px-4 py-2.5 text-xs text-warn flex items-center gap-2"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    <strong>Draft status:</strong> AI-assisted postmortem drafts remain unpublished
                    until reviewed and explicitly published by a human responder.
                  </span>
                </div>
              )}

              {viewMode === 'preview' ? (
                <Card>
                  <CardHeader>
                    <div>
                      <CardTitle>Sanitized Markdown Preview</CardTitle>
                      <CardDescription>
                        Rendered strictly via allow-listed React elements (zero raw HTML / script
                        execution)
                      </CardDescription>
                    </div>
                    <Badge tone="warn">Untrusted Content Sanitized</Badge>
                  </CardHeader>
                  <CardContent>
                    <SafeMarkdown content={buildPostmortemMarkdown(draft)} />
                  </CardContent>
                </Card>
              ) : (
                <Card>
                <CardHeader>
                  <div>
                    <CardTitle>Review Sections</CardTitle>
                    <CardDescription>
                      Last updated {formatTimestamp(draft.updatedAt, timezone)}
                      {!canEdit ? ' • Read-only (viewer role)' : ''}
                    </CardDescription>
                  </div>
                  <Select
                    aria-label="Postmortem status"
                    value={draft.status}
                    disabled={!canEdit}
                    onChange={(e) =>
                      setDraft({ ...draft, status: e.target.value as Postmortem['status'] })
                    }
                    className="w-32"
                  >
                    <option value="draft">Draft</option>
                    <option value="reviewed">Reviewed</option>
                    <option value="published">Published</option>
                  </Select>
                </CardHeader>
                <CardContent className="space-y-4">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-fg-secondary">Title</span>
                    <Input
                      value={draft.title}
                      disabled={!canEdit}
                      onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-fg-secondary">Executive Summary</span>
                    <Textarea
                      value={draft.summary}
                      disabled={!canEdit}
                      onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-fg-secondary">
                      Customer &amp; Service Impact
                    </span>
                    <Textarea
                      value={draft.impact}
                      disabled={!canEdit}
                      onChange={(e) => setDraft({ ...draft, impact: e.target.value })}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-fg-secondary">
                      Blameless Root Cause
                    </span>
                    <Textarea
                      value={draft.rootCause}
                      disabled={!canEdit}
                      onChange={(e) => setDraft({ ...draft, rootCause: e.target.value })}
                    />
                  </label>
                </CardContent>
              </Card>
              )}

              <Card>
                <CardHeader>
                  <div>
                    <CardTitle>Follow-Up Action Items</CardTitle>
                    <CardDescription>Preventative engineering work tracked with owners</CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm border-collapse text-left">
                      <thead>
                        <tr className="border-b border-border text-[11px] uppercase tracking-wider text-fg-muted">
                          <th className="py-2 pr-3">ID</th>
                          <th className="py-2 pr-3">Item</th>
                          <th className="py-2 pr-3">Owner</th>
                          <th className="py-2 pr-3">Priority</th>
                          <th className="py-2 pr-3">Status</th>
                          {canEdit && <th className="py-2 text-right">Remove</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {draft.followUps.map((fu, idx) => (
                          <tr key={fu.id}>
                            <td className="py-2.5 pr-3 font-mono text-xs text-fg-muted">{fu.id}</td>
                            <td className="py-2.5 pr-3 text-fg">{fu.title}</td>
                            <td className="py-2.5 pr-3 font-mono text-xs text-fg-secondary">
                              {fu.owner}
                            </td>
                            <td className="py-2.5 pr-3">
                              <Badge tone={fu.priority === 'p0' || fu.priority === 'p1' ? 'danger' : 'neutral'} className="uppercase">
                                {fu.priority}
                              </Badge>
                            </td>
                            <td className="py-2.5 pr-3">
                              <Select
                                aria-label={`Status for ${fu.id}`}
                                value={fu.status}
                                disabled={!canEdit}
                                className="w-32 h-8 text-xs"
                                onChange={(e) => {
                                  const next = [...draft.followUps];
                                  next[idx] = {
                                    ...fu,
                                    status: e.target.value as typeof fu.status,
                                  };
                                  setDraft({ ...draft, followUps: next });
                                }}
                              >
                                <option value="open">Open</option>
                                <option value="in_progress">In Progress</option>
                                <option value="done">Done</option>
                              </Select>
                            </td>
                            {canEdit && (
                              <td className="py-2.5 text-right">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Remove ${fu.id}`}
                                  onClick={() =>
                                    setDraft({
                                      ...draft,
                                      followUps: draft.followUps.filter((x) => x.id !== fu.id),
                                    })
                                  }
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-danger" aria-hidden="true" />
                                </Button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {canEdit && (
                    <div className="flex flex-wrap gap-2 pt-2 border-t border-border">
                      <Input
                        value={newFollowUpTitle}
                        onChange={(e) => setNewFollowUpTitle(e.target.value)}
                        placeholder="Add follow-up action item..."
                        className="flex-1 min-w-[200px]"
                      />
                      <Input
                        value={newFollowUpOwner}
                        onChange={(e) => setNewFollowUpOwner(e.target.value)}
                        placeholder="Owner team"
                        className="w-36"
                      />
                      <Button variant="secondary" size="md" onClick={handleAddFollowUp}>
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        Add
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
