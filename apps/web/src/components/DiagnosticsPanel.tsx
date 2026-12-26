import React from 'react';
import type { ValidationIssue } from '@epart/core';

export interface DiagnosticsPanelProps {
  filename: string;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

/** Errors with all the detail needed to fix the file; warnings as short tips for who plays. */
export const DiagnosticsPanel: React.FC<DiagnosticsPanelProps> = ({
  filename,
  errors,
  warnings,
}) => {
  if (errors.length === 0 && warnings.length === 0) return null;

  if (errors.length === 0) {
    return (
      <section className="diagnostics-panel warnings-only" aria-label="Avisos de digitação">
        <div className="diagnostics-title">Avisos de digitação ({warnings.length})</div>
        <ul className="diagnostic-tips">
          {warnings.map((issue, idx) => (
            <li key={idx}>
              {issue.measure !== undefined && <strong>Compasso {issue.measure}</strong>}
              <span>
                {issue.message}{' '}
                {/* The same tip is not repeated line after line */}
                {issue.suggestion !== warnings[idx - 1]?.suggestion && (
                  <small>{issue.suggestion}</small>
                )}
              </span>
            </li>
          ))}
        </ul>
      </section>
    );
  }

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
