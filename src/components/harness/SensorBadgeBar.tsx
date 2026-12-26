import { AlertTriangle, CheckCircle2, ChevronRight, GitBranch, Sparkles, Wrench } from 'lucide-react';
import { useI18n } from '@/i18n';
import type { VerificationReport } from '@/types';

interface SensorBadgeBarProps {
  report: VerificationReport;
}

export function SensorBadgeBar({ report }: SensorBadgeBarProps) {
  const { t } = useI18n();
  const errorCount = report.issues.filter((i) => i.severity === 'error').length;
  const warningCount = report.issues.filter((i) => i.severity === 'warning').length;

  return (
    <div
      className="rounded-xl border px-3 py-2 bg-[var(--bg-canvas)] space-y-1.5"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        {report.passed && report.issues.length === 0 ? (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium"
            style={{
              backgroundColor: 'rgba(21, 128, 61, 0.12)',
              color: 'var(--status-success)',
            }}
          >
            <CheckCircle2 className="w-3 h-3" />
            {t.aiModal.sensorPassed}
          </span>
        ) : (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium"
            style={{
              backgroundColor:
                errorCount > 0 ? 'rgba(185, 28, 28, 0.12)' : 'rgba(217, 119, 6, 0.14)',
              color: errorCount > 0 ? 'var(--status-danger)' : 'var(--status-warning)',
            }}
          >
            <AlertTriangle className="w-3 h-3" />
            {t.aiModal.sensorIssues(report.issues.length)}
          </span>
        )}

        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[10.5px] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
          title={`${report.valid_refs}/${report.checked_refs}`}
        >
          <Sparkles className="w-2.5 h-2.5 text-[var(--accent)]" />
          {t.aiModal.sensorGrounding(report.grounding_score)}
        </span>

        {report.mermaid_blocks > 0 && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[10.5px] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
            <GitBranch className="w-2.5 h-2.5 text-[var(--accent)]" />
            {t.aiModal.sensorMermaid(report.mermaid_blocks)}
          </span>
        )}

        {report.repair_attempts > 0 && (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[10.5px]"
            style={{
              backgroundColor: 'var(--accent-soft)',
              color: 'var(--accent)',
            }}
          >
            <Wrench className="w-2.5 h-2.5" />
            {t.aiModal.sensorRepaired(report.repair_attempts)}
          </span>
        )}
      </div>

      {report.issues.length > 0 && (
        <details className="text-[11px]" open={errorCount > 0}>
          <summary className="cursor-pointer select-none text-[var(--text-muted)] hover:text-[var(--text-primary)] inline-flex items-center gap-1">
            <ChevronRight className="w-3 h-3" />
            <span>
              {errorCount > 0 ? `${errorCount} err.` : ''}
              {errorCount > 0 && warningCount > 0 ? ' · ' : ''}
              {warningCount > 0 ? `${warningCount} warn.` : ''}
            </span>
          </summary>
          <ul className="mt-1.5 space-y-1 pl-1">
            {report.issues.map((issue, idx) => (
              <li
                key={`${issue.sensor}-${idx}`}
                className="flex items-start gap-1.5 leading-snug text-[var(--text-secondary)]"
              >
                <span
                  className="shrink-0 font-mono text-[10px] px-1.5 py-0.2 rounded uppercase mt-0.5"
                  style={{
                    backgroundColor:
                      issue.severity === 'error'
                        ? 'rgba(185, 28, 28, 0.12)'
                        : 'rgba(217, 119, 6, 0.12)',
                    color:
                      issue.severity === 'error'
                        ? 'var(--status-danger)'
                        : 'var(--status-warning)',
                  }}
                >
                  {issue.sensor}
                </span>
                <span className="break-words">
                  {issue.message}
                  {issue.suggestion ? (
                    <span className="text-[var(--text-muted)]"> — {issue.suggestion}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
