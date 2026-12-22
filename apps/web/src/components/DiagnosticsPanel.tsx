import React from 'react';
import type { ValidationIssue } from '@epart/core';

export interface DiagnosticsPanelProps {
  filename: string;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export const DiagnosticsPanel: React.FC<DiagnosticsPanelProps> = ({
  filename,
  errors,
  warnings,
}) => {
  if (errors.length === 0 && warnings.length === 0) return null;

  const isWarningsOnly = errors.length === 0;
  const issues = isWarningsOnly ? warnings : errors;

  return (
    <section
      className={`diagnostics-panel${isWarningsOnly ? ' warnings-only' : ''}`}
      role="alert"
    >
      <div className="diagnostics-title">
        {isWarningsOnly
          ? `Avisos ergonômicos em ${filename} (${warnings.length})`
          : `Erros de validação em ${filename} (${errors.length}) — corrija o arquivo para habilitar reprodução`}
      </div>

      {issues.map((issue, idx) => (
        <div key={idx} className="diagnostic-item">
          <div>
            <span className="diagnostic-code">[{issue.code}]</span>
            {issue.line !== undefined && (
              <span className="badge">
                linha {issue.line}
              </span>
            )}
            {issue.measure !== undefined && (
              <span className="badge">
                compasso {issue.measure}
              </span>
            )}
            {issue.token && (
              <span className="badge">
                {issue.token}
              </span>
            )}
            <span>{issue.message}</span>
          </div>
          {issue.suggestion && (
            <div className="diagnostic-suggestion">Sugestão: {issue.suggestion}</div>
          )}
        </div>
      ))}
    </section>
  );
};
