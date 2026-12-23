import type { Postmortem } from '@opspilot/shared';
import { sanitizeMarkdownForExport } from './sanitizeMarkdown';

export function buildPostmortemMarkdown(pm: Postmortem): string {
  const lines: string[] = [
    `# ${pm.title}`,
    '',
    `- **Incident ID:** \`${pm.incidentId}\``,
    `- **Status:** ${pm.status}`,
    `- **Updated:** ${pm.updatedAt}`,
    pm.editedBy ? `- **Edited by:** ${pm.editedBy}` : '- **Edited by:** Unassigned',
    '',
    '## Executive Summary',
    '',
    pm.summary,
    '',
    '## Customer & Service Impact',
    '',
    pm.impact,
    '',
    '## Root Cause (Blameless)',
    '',
    pm.rootCause,
    '',
    '## Timeline',
    '',
    ...pm.timeline.map(
      (entry) =>
        `- **${entry.timestamp}** — ${entry.event}${entry.source ? ` _(${entry.source})_` : ''}`,
    ),
    '',
    '## Actions Taken',
    '',
    ...(pm.actionsTaken.length > 0
      ? pm.actionsTaken.map((action) => `- ${action}`)
      : ['- No actions recorded yet.']),
    '',
    '## Follow-Up Items',
    '',
    '| ID | Title | Owner | Priority | Status |',
    '| :--- | :--- | :--- | :--- | :--- |',
    ...pm.followUps.map(
      (item) =>
        `| ${item.id} | ${item.title.replace(/\|/g, '\\|')} | ${item.owner} | ${item.priority.toUpperCase()} | ${item.status} |`,
    ),
    '',
    '## Lessons Learned',
    '',
    ...(pm.lessonsLearned.length > 0
      ? pm.lessonsLearned.map((lesson) => `- ${lesson}`)
      : ['- Pending retrospective review.']),
    '',
    '## Referenced Evidence IDs',
    '',
    pm.evidenceIds.length > 0 ? pm.evidenceIds.map((id) => `- \`${id}\``).join('\n') : '- None',
    '',
  ];
  return sanitizeMarkdownForExport(lines.join('\n'));
}

export function downloadTextFile(filename: string, content: string, mime = 'text/markdown'): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
