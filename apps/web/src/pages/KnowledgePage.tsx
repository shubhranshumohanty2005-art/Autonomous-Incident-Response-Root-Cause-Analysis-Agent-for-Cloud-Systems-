import { useState } from 'react';
import { BookOpen, FileSearch, Search } from 'lucide-react';
import type { KnowledgeDoc } from '@opspilot/shared';
import { useKnowledgeQuery, useKnowledgeSearchMutation, useServicesQuery } from '@/api/queries';
import { formatPercent, formatTimestamp } from '@/lib/format';
import { useUiStore } from '@/stores/uiStore';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DataTable,
  EmptyState,
  ErrorState,
  Input,
  MockBanner,
  Select,
  type DataTableColumn,
} from '@/components/ui';

export function KnowledgePage() {
  const [query, setQuery] = useState('');
  const [service, setService] = useState('');
  const timezone = useUiStore((s) => s.timezone);

  const docsQuery = useKnowledgeQuery();
  const servicesQuery = useServicesQuery();
  const searchMutation = useKnowledgeSearchMutation();

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim().length < 2) return;
    searchMutation.mutate({
      query: query.trim(),
      service: service || undefined,
    });
  };

  const columns: DataTableColumn<KnowledgeDoc>[] = [
    {
      key: 'title',
      header: 'Document',
      render: (doc) => (
        <div className="space-y-0.5">
          <p className="font-medium text-fg">{doc.title}</p>
          <p className="font-mono text-[11px] text-fg-muted">{doc.sourcePath}</p>
        </div>
      ),
    },
    {
      key: 'kind',
      header: 'Type',
      render: (doc) => (
        <Badge tone="accent" className="uppercase text-[10px]">
          {doc.kind.replace('_', ' ')}
        </Badge>
      ),
    },
    {
      key: 'services',
      header: 'Services',
      render: (doc) => (
        <div className="flex flex-wrap gap-1">
          {doc.services.map((s) => (
            <Badge key={s} tone="neutral" className="font-mono text-[10px]">
              {s}
            </Badge>
          ))}
        </div>
      ),
    },
    {
      key: 'chunks',
      header: 'Chunks',
      render: (doc) => <span className="font-mono text-xs">{doc.chunkCount}</span>,
    },
    {
      key: 'indexedAt',
      header: `Indexed (${timezone})`,
      render: (doc) => (
        <span className="font-mono text-xs text-fg-muted whitespace-nowrap">
          {formatTimestamp(doc.indexedAt, timezone)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-fg">Knowledge Base</h1>
            <MockBanner />
          </div>
          <p className="text-xs text-fg-muted mt-1">
            Indexed runbooks, architecture docs, and postmortems with hybrid search and chunk-ID
            citations.
          </p>
        </div>
      </div>

      {/* Hybrid Search */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Hybrid RAG Search</CardTitle>
            <CardDescription>
              Returns real chunk IDs or explicitly states when no relevant documents match
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleSearch} className="flex flex-wrap gap-2.5">
            <div className="relative flex-1 min-w-[220px]">
              <Search
                className="h-4 w-4 text-fg-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder='Search runbooks (e.g., "checkout timeout" or "nonexistent-xyz")...'
                aria-label="Search knowledge base"
                className="pl-9"
              />
            </div>
            <Select
              aria-label="Filter search by service"
              value={service}
              onChange={(e) => setService(e.target.value)}
              className="w-40"
            >
              <option value="">All services</option>
              {(servicesQuery.data?.items ?? []).map((s) => (
                <option key={s.id} value={s.name}>
                  {s.name}
                </option>
              ))}
            </Select>
            <Button
              type="submit"
              variant="primary"
              loading={searchMutation.isPending}
              disabled={query.trim().length < 2}
            >
              Search
            </Button>
          </form>

          {searchMutation.isError && (
            <ErrorState
              message={
                searchMutation.error instanceof Error
                  ? searchMutation.error.message
                  : 'Knowledge search failed.'
              }
              onRetry={() => searchMutation.mutate({ query: query.trim(), service: service || undefined })}
            />
          )}

          {searchMutation.data && (
            <div className="space-y-3 pt-2 border-t border-border">
              {searchMutation.data.noRelevantMatch || searchMutation.data.citations.length === 0 ? (
                <EmptyState
                  icon={<FileSearch className="h-5 w-5" aria-hidden="true" />}
                  title="No relevant documents found"
                  description={`Hybrid retrieval found zero grounded chunks matching "${searchMutation.data.query}". OpsPilot refuses to fabricate runbook citations.`}
                />
              ) : (
                searchMutation.data.citations.map((cit) => (
                  <div
                    key={cit.chunkId}
                    className="rounded-lg border border-border-strong bg-surface-sunken p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge tone="accent" className="font-mono text-[10px]">
                          <BookOpen className="h-3 w-3" aria-hidden="true" />
                          {cit.chunkId}
                        </Badge>
                        <Badge tone="warn" className="text-[10px]">
                          Untrusted RAG Chunk
                        </Badge>
                        <span className="text-sm font-semibold text-fg">{cit.title}</span>
                      </div>
                      <Badge tone="ok" className="font-mono">
                        Score {formatPercent(cit.score, 0)}
                      </Badge>
                    </div>
                    <p className="text-xs text-fg-muted">
                      {cit.sourcePath} • Section: <strong className="text-fg-secondary">{cit.heading}</strong>
                    </p>
                    <pre className="font-mono text-xs text-fg-secondary whitespace-pre-wrap leading-relaxed bg-surface p-3 rounded border border-border">
                      {cit.excerpt}
                    </pre>
                  </div>
                ))
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Indexed Docs */}
      {docsQuery.isError ? (
        <ErrorState
          message={
            docsQuery.error instanceof Error ? docsQuery.error.message : 'Unable to load documents.'
          }
          onRetry={() => void docsQuery.refetch()}
        />
      ) : (
        <Card className="overflow-hidden">
          <CardHeader>
            <div>
              <CardTitle>Indexed Documents</CardTitle>
              <CardDescription>Source corpus available for grounded RAG retrieval</CardDescription>
            </div>
          </CardHeader>
          <DataTable
            columns={columns}
            data={docsQuery.data?.items ?? []}
            rowKey={(d) => d.id}
            loading={docsQuery.isLoading}
            caption="Indexed knowledge documents"
            emptyTitle="No indexed documents yet"
            emptyDescription="Run the knowledge indexing pipeline to embed runbooks and postmortems into Qdrant."
          />
        </Card>
      )}
    </div>
  );
}
