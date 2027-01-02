import React from 'react';
import type { ValidationIssue } from '@epart/core';

export interface DiagnosticsPanelProps {
  filename: string;
  errors: ValidationIssue[];
}

/** Errors of a study, with all the detail needed to fix the file. */
export const DiagnosticsPanel: React.FC<DiagnosticsPanelProps> = ({ filename, errors }) => {
  if (errors.length === 0) return null;

  return (
    <section className="diagnostics-panel" role="alert">
      <div className="diagnostics-title">
        Erros de validação em {filename} ({errors.length}) — corrija o arquivo para habilitar
        reprodução
      </div>

      {errors.map((issue, idx) => (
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
