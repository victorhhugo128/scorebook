import React from 'react';

export interface DeleteConfirmProps {
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const DeleteConfirm: React.FC<DeleteConfirmProps> = ({ busy, onCancel, onConfirm }) => (
  <div className="delete-confirm" role="alert">
    <span>Deletar o arquivo permanentemente?</span>
    <div className="delete-confirm-actions">
      <button type="button" className="btn" disabled={busy} onClick={onCancel}>
        Cancelar
      </button>
      <button type="button" className="btn btn-danger" disabled={busy} onClick={onConfirm}>
        {busy ? 'Deletando…' : 'Deletar'}
      </button>
    </div>
  </div>
);
