import { useState } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, Fingerprint, Play, ShieldAlert } from 'lucide-react';
import { useDryRunActionMutation } from '@/api/queries';
import type { ActionType, DryRunActionInput, DryRunActionResponse, Service } from '@/api/types';
import { Badge, Button, Input, Modal, RiskPill, Select, Textarea } from '@/components/ui';

export interface DryRunActionModalProps {
  open: boolean;
  onClose: () => void;
  defaultIncidentId?: string;
  incidentOptions?: Array<{ id: string; title: string }>;
  services: Service[];
}

export function DryRunActionModal({
  open,
  onClose,
  defaultIncidentId = '',
  incidentOptions = [],
  services,
}: DryRunActionModalProps) {
  const dryRunMutation = useDryRunActionMutation();

  const [incidentId, setIncidentId] = useState(defaultIncidentId);
  const [actionType, setActionType] = useState<ActionType>('restart');
  const [service, setService] = useState(services[0]?.name ?? '');
  const [reason, setReason] = useState('');
  const [targetSha, setTargetSha] = useState('');
  const [currentSha, setCurrentSha] = useState('');
  const [targetReplicas, setTargetReplicas] = useState('2');
  const [currentReplicas, setCurrentReplicas] = useState('1');
  const [flagKey, setFlagKey] = useState('');
  const [flagEnabled, setFlagEnabled] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [result, setResult] = useState<DryRunActionResponse | null>(null);

  const effectiveIncidentId = defaultIncidentId || incidentId;
  const effectiveService = service || services[0]?.name || '';

  const resetAndClose = () => {
    setValidationError(null);
    setResult(null);
    dryRunMutation.reset();
    onClose();
  };

  const buildInput = (): DryRunActionInput | null => {
    if (!effectiveIncidentId.trim()) {
      setValidationError('Select an incident before running a dry-run.');
      return null;
    }
    if (!effectiveService.trim()) {
      setValidationError('Select or enter a target service.');
      return null;
    }

    if (actionType === 'restart') {
      if (reason.trim().length < 3) {
        setValidationError('Provide a short reason for restarting the service (min 3 characters).');
        return null;
      }
      return {
        incidentId: effectiveIncidentId.trim(),
        type: 'restart',
        params: { service: effectiveService.trim(), reason: reason.trim() },
      };
    }

    if (actionType === 'rollback') {
      if (targetSha.trim().length < 7) {
        setValidationError('Target commit SHA must be at least 7 characters.');
        return null;
      }
      return {
        incidentId: effectiveIncidentId.trim(),
        type: 'rollback',
        params: {
          service: effectiveService.trim(),
          targetSha: targetSha.trim(),
          ...(currentSha.trim().length >= 7 ? { currentSha: currentSha.trim() } : {}),
        },
      };
    }

    if (actionType === 'scale') {
      const target = Number.parseInt(targetReplicas, 10);
      const current = Number.parseInt(currentReplicas, 10);
      if (!Number.isInteger(target) || target < 1 || target > 10) {
        setValidationError('Target replicas must be an integer between 1 and 10.');
        return null;
      }
      return {
        incidentId: effectiveIncidentId.trim(),
        type: 'scale',
        params: {
          service: effectiveService.trim(),
          targetReplicas: target,
          ...(Number.isInteger(current) && current >= 1 && current <= 10
            ? { currentReplicas: current }
            : {}),
        },
      };
    }

    const cleanedFlag = flagKey.trim();
    if (!/^[a-z0-9_.-]+$/.test(cleanedFlag)) {
      setValidationError('Feature flag key must use lowercase letters, numbers, _, ., or -.');
      return null;
    }
    return {
      incidentId: effectiveIncidentId.trim(),
      type: 'feature_flag',
      params: {
        service: effectiveService.trim(),
        flagKey: cleanedFlag,
        enabled: flagEnabled,
      },
    };
  };

  const handleSubmit = () => {
    setValidationError(null);
    const payload = buildInput();
    if (!payload) return;
    dryRunMutation.mutate(payload, {
      onSuccess: (res) => {
        setResult(res);
      },
    });
  };

  return (
    <Modal
      open={open}
      onClose={resetAndClose}
      title="Dry-Run Allow-Listed Remediation"
      description="Simulates an allow-listed action (restart, rollback, scale, or feature_flag) and queues it for human approval without mutating runtime state."
      footer={
        result ? (
          <Button variant="primary" size="sm" onClick={resetAndClose}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" size="sm" onClick={resetAndClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={dryRunMutation.isPending}
              onClick={handleSubmit}
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              Run Dry-Run
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-3 text-xs">
          <div className="rounded-lg border border-ok-border bg-ok-bg/60 px-3.5 py-2.5 text-ok flex items-start gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">Dry-run completed &amp; queued for approval</p>
              <p className="mt-0.5 opacity-90">{result.dryRunResult.summary}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <RiskPill risk={result.risk} />
            <Badge tone="neutral" className="font-mono uppercase">
              Requires {result.requiredRole}
            </Badge>
            <Badge tone={result.dryRunResult.reversible ? 'ok' : 'warn'}>
              {result.dryRunResult.reversible ? 'Reversible' : 'Non-reversible'}
            </Badge>
          </div>

          {result.actionHash && (
            <div className="rounded-lg border border-border bg-surface-sunken px-3 py-2 space-y-1">
              <span className="text-[10px] uppercase tracking-wider text-fg-muted flex items-center gap-1">
                <Fingerprint className="h-3 w-3 text-accent" aria-hidden="true" />
                Bound SHA-256 Action Hash
              </span>
              <code className="block font-mono text-[11px] text-fg break-all">
                {result.actionHash}
              </code>
            </div>
          )}

          <div className="rounded-lg border border-border bg-surface-sunken p-3 space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
              Expected Effect
            </p>
            <p className="text-fg-secondary">{result.dryRunResult.expectedEffect}</p>
          </div>

          <div className="rounded-lg border border-border bg-surface-sunken p-3 space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-muted flex items-center gap-1">
              <ShieldAlert className="h-3 w-3 text-warn" aria-hidden="true" />
              Rollback Plan
            </p>
            <p className="text-fg-secondary">{result.rollbackPlan}</p>
          </div>

          {result.dryRunResult.warnings.length > 0 && (
            <ul className="list-disc pl-4 text-warn space-y-0.5">
              {result.dryRunResult.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="space-y-3.5 text-xs">
          {(validationError || dryRunMutation.isError) && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-bg px-3 py-2 text-danger"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {validationError ??
                  (dryRunMutation.error instanceof Error
                    ? dryRunMutation.error.message
                    : 'Dry-run request failed.')}
              </span>
            </div>
          )}

          {!defaultIncidentId && (
            <label className="block space-y-1">
              <span className="font-medium text-fg-secondary">Incident</span>
              {incidentOptions.length > 0 ? (
                <Select
                  aria-label="Dry-run incident"
                  value={incidentId}
                  onChange={(e) => setIncidentId(e.target.value)}
                >
                  <option value="">Select an incident...</option>
                  {incidentOptions.map((inc) => (
                    <option key={inc.id} value={inc.id}>
                      {inc.id} — {inc.title.slice(0, 48)}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  aria-label="Dry-run incident ID"
                  value={incidentId}
                  onChange={(e) => setIncidentId(e.target.value)}
                  placeholder="Enter incident ID"
                />
              )}
            </label>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-medium text-fg-secondary">Action Type</span>
              <Select
                aria-label="Dry-run action type"
                value={actionType}
                onChange={(e) => {
                  setActionType(e.target.value as ActionType);
                  setValidationError(null);
                }}
              >
                <option value="restart">restart (Low Risk)</option>
                <option value="rollback">rollback (Medium Risk)</option>
                <option value="scale">scale (Medium Risk)</option>
                <option value="feature_flag">feature_flag (High Risk)</option>
              </Select>
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-fg-secondary">Target Service</span>
              {services.length > 0 ? (
                <Select
                  aria-label="Dry-run target service"
                  value={effectiveService}
                  onChange={(e) => setService(e.target.value)}
                >
                  {services.map((svc) => (
                    <option key={svc.id} value={svc.name}>
                      {svc.name}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  aria-label="Dry-run target service"
                  value={service}
                  onChange={(e) => setService(e.target.value)}
                  placeholder="e.g., checkout"
                />
              )}
            </label>
          </div>

          {actionType === 'restart' && (
            <label className="block space-y-1">
              <span className="font-medium text-fg-secondary">Restart reason</span>
              <Textarea
                aria-label="Restart reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g., Clear leaked memory/connections after spike"
              />
            </label>
          )}

          {actionType === 'rollback' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="font-medium text-fg-secondary">Current SHA (optional)</span>
                <Input
                  aria-label="Current commit SHA"
                  value={currentSha}
                  onChange={(e) => setCurrentSha(e.target.value)}
                  placeholder="e.g., 9f8e7d6c5b4a"
                  className="font-mono"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-fg-secondary">Target SHA (min 7 chars)</span>
                <Input
                  aria-label="Target commit SHA"
                  value={targetSha}
                  onChange={(e) => setTargetSha(e.target.value)}
                  placeholder="e.g., 1a2b3c4d5e6f"
                  className="font-mono"
                />
              </label>
            </div>
          )}

          {actionType === 'scale' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <label className="block space-y-1">
                <span className="font-medium text-fg-secondary">Current Replicas (optional)</span>
                <Input
                  aria-label="Current replicas"
                  type="number"
                  min={1}
                  max={10}
                  value={currentReplicas}
                  onChange={(e) => setCurrentReplicas(e.target.value)}
                  className="font-mono"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-fg-secondary flex items-center gap-1">
                  <ArrowRight className="h-3 w-3 text-accent" aria-hidden="true" />
                  Target Replicas (1–10)
                </span>
                <Input
                  aria-label="Target replicas"
                  type="number"
                  min={1}
                  max={10}
                  value={targetReplicas}
                  onChange={(e) => setTargetReplicas(e.target.value)}
                  className="font-mono"
                />
              </label>
            </div>
          )}

          {actionType === 'feature_flag' && (
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="font-medium text-fg-secondary">Feature Flag Key</span>
                <Input
                  aria-label="Feature flag key"
                  value={flagKey}
                  onChange={(e) => setFlagKey(e.target.value)}
                  placeholder="e.g., degrade_db_cache"
                  className="font-mono"
                />
              </label>
              <label className="flex items-center gap-2 text-fg-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={flagEnabled}
                  onChange={(e) => setFlagEnabled(e.target.checked)}
                  className="h-4 w-4 accent-accent"
                />
                <span>Enable feature flag</span>
              </label>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
