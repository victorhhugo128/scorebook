import React, { useEffect, useRef, useState } from 'react';
import type { AiEffort } from '../../ai/effort';
import type { StudyResult } from '../studies-api';
import type { StudyEntry } from '../types/studies';
import { EffortSelect } from './EffortSelect';
import { Icon } from './Icon';

export interface StudyChatProps {
  /** The panel stays mounted while closed, to keep conversations and pending answers. */
  open: boolean;
  onClose: () => void;
  entry: StudyEntry;
  /** Measures picked on the score (0-based, inclusive); null when the loop covers the whole piece. */
  selection: { start: number; end: number } | null;
  effort: AiEffort | null;
  onEffortChange: (effort: AiEffort | null) => void;
  onUpdate: (
    relativePath: string,
    yaml: string,
    expectedYaml: string,
  ) => Promise<StudyResult>;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  change?: { before: string; after: string };
}

interface EditResponse {
  ok: boolean;
  reply?: string;
  yaml?: string;
  error?: string;
}

function sameText(a: string, b: string): boolean {
  return a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');
}

function rangeLabel({ start, end }: { start: number; end: number }): string {
  return start === end ? `compasso ${start + 1}` : `compassos ${start + 1} a ${end + 1}`;
}

/** Chat about the open study; changes are written to its file and can be undone. */
export const StudyChat: React.FC<StudyChatProps> = ({
  open,
  onClose,
  entry,
  selection,
  effort,
  onEffortChange,
  onUpdate,
}) => {
  const [conversations, setConversations] = useState<Record<string, ChatMessage[]>>({});
  /** What is being written, and what went wrong, about each study. */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [onlySelection, setOnlySelection] = useState(true);
  const [pending, setPending] = useState<{ id: string; text: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const messages = conversations[entry.id] ?? [];
  const draft = drafts[entry.id] ?? '';
  const error = errors[entry.id];
  const pendingHere = pending?.id === entry.id;
  const range = selection && onlySelection ? selection : null;

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages.length, pendingHere, open]);
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const send = async () => {
    const text = draft.trim();
    if (pending || !text) return;
    const { id, relativePath, rawYaml: before } = entry;
    const abort = new AbortController();
    abortRef.current = abort;
    setPending({ id, text });
    setDrafts((all) => ({ ...all, [id]: '' }));
    setErrors((all) => ({ ...all, [id]: null }));

    const fail = (message: string | null) => {
      setErrors((all) => ({ ...all, [id]: message }));
      // Give the text back, unless the player has already started another message
      setDrafts((all) => ({ ...all, [id]: all[id] || text }));
    };
    try {
      const res = await fetch('/api/edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          yaml: before,
          request: text,
          range,
          effort,
          history: messages.map(({ role, text: content }) => ({ role, text: content })),
        }),
        signal: abort.signal,
      });
      const data = (await res.json()) as EditResponse;
      if (!data.ok || !data.reply) return fail(data.error ?? 'A IA não respondeu.');

      let change: ChatMessage['change'];
      if (data.yaml && !sameText(data.yaml, before)) {
        const saved = await onUpdate(relativePath, data.yaml, before);
        if (!saved.ok) return fail(saved.error);
        change = { before, after: data.yaml };
      }
      const reply = data.reply;
      setConversations((all) => ({
        ...all,
        [id]: [
          ...(all[id] ?? []),
          { role: 'user', text: range ? `${text} (${rangeLabel(range)})` : text },
          { role: 'assistant', text: reply, change },
        ],
      }));
    } catch {
      fail(abort.signal.aborted ? null : 'O servidor local não respondeu.');
    } finally {
      setPending(null);
    }
  };

  const undo = async ({ before, after }: { before: string; after: string }) => {
    const { id, relativePath } = entry;
    const saved = await onUpdate(relativePath, before, after);
    setErrors((all) => ({ ...all, [id]: saved.ok ? null : saved.error }));
  };

  return (
    <aside
      className="side-panel study-chat"
      aria-label="Editar com IA"
      hidden={!open}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="side-panel-header">
        <h2 className="side-panel-title">Editar com IA</h2>
        <button
          type="button"
          className="btn btn-quiet btn-icon"
          onClick={onClose}
          title="Fechar painel"
        >
          <Icon name="close" />
        </button>
      </div>

      <div className="study-chat-log" ref={logRef} aria-live="polite">
        {messages.length === 0 && !pendingHere && (
          <p className="empty-note">
            Peça uma mudança ou tire uma dúvida sobre este estudo. Para mexer só em um trecho,
            clique nos compassos da partitura.
          </p>
        )}
        {messages.map((message, idx) => (
          <div key={idx} className={`study-chat-message is-${message.role}`}>
            {message.text}
            {message.change && sameText(message.change.after, entry.rawYaml) && (
              <button
                type="button"
                className="btn"
                disabled={pending !== null}
                onClick={() => void undo(message.change!)}
              >
                Desfazer alteração
              </button>
            )}
          </div>
        ))}
        {pendingHere && (
          <>
            <div className="study-chat-message is-user">{pending.text}</div>
            <div className="study-chat-message is-assistant">Pensando…</div>
          </>
        )}
      </div>

      <form
        className="study-chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        {error && (
          <div className="inline-error" role="alert">
            {error}
          </div>
        )}
        {selection ? (
          <label className="study-chat-scope is-range">
            <input
              type="checkbox"
              role="switch"
              checked={onlySelection}
              onChange={(e) => setOnlySelection(e.target.checked)}
            />
            Alterar só {selection.start === selection.end ? 'o' : 'os'} {rangeLabel(selection)}
          </label>
        ) : (
          <span className="study-chat-scope">Vale para o estudo todo</span>
        )}
        <textarea
          ref={inputRef}
          className="field"
          rows={3}
          maxLength={2000}
          aria-label="Mensagem para a IA"
          placeholder="Ex.: deixe mais fácil, com menos saltos de corda"
          value={draft}
          onChange={(e) => {
            const text = e.target.value;
            setDrafts((all) => ({ ...all, [entry.id]: text }));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div className="study-chat-actions">
          <EffortSelect value={effort} disabled={pending !== null} onChange={onEffortChange} />
          {pending ? (
            <button type="button" className="btn" onClick={() => abortRef.current?.abort()}>
              Cancelar
            </button>
          ) : (
            <button type="submit" className="btn btn-primary" disabled={!draft.trim()}>
              Enviar
            </button>
          )}
        </div>
      </form>
    </aside>
  );
};
