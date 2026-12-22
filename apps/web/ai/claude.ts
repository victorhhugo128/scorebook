import Anthropic from '@anthropic-ai/sdk';
import { StudyGenerationError, type SendMessage } from './study-generator';
import type { ChatTurn } from './study-editor';

const MODEL = 'claude-opus-5-6';

/** Opens a conversation that keeps its history, so corrections build on the previous reply. */
export function openClaudeConversation(
  system: string,
  signal: AbortSignal,
  history: readonly ChatTurn[] = [],
): SendMessage {
  // Credentials come from the environment or from an `ant auth login` profile
  const client = new Anthropic();
  const messages: Anthropic.Beta.BetaMessageParam[] = history.map(({ role, text }) => ({
    role,
    content: text,
  }));

  return async (text) => {
    messages.push({ role: 'user', content: text });
    const response = await client.beta.messages
      .stream(
        {
          model: MODEL,
          max_tokens: 64000,
          output_config: { effort: 'medium' },
          cache_control: { type: 'ephemeral' },
          system,
          messages,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        },
        { signal },
      )
      .finalMessage();

    if (response.stop_reason === 'refusal') {
      throw new StudyGenerationError('O modelo recusou este pedido. Tente reformulá-lo.');
    }
    if (response.stop_reason === 'max_tokens') {
      throw new StudyGenerationError('O estudo ficou longo demais. Peça menos compassos.');
    }
    messages.push({ role: 'assistant', content: response.content });
    return response.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
  };
}

/** Explains an API failure to the player; undefined when it is not a known one. */
export function describeClaudeError(error: unknown): string | undefined {
  if (error instanceof Anthropic.AuthenticationError) {
    return 'A Anthropic recusou a credencial. Confira a ANTHROPIC_API_KEY ou entre de novo com `ant auth login`.';
  }
  if (error instanceof Anthropic.RateLimitError) {
    return 'Limite de uso da API atingido. Aguarde um pouco e tente de novo.';
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return 'Sem conexão com a API da Anthropic.';
  }
  if (error instanceof Anthropic.APIError && error.status !== undefined) {
    return `A API da Anthropic respondeu com erro ${error.status}: ${error.message}`;
  }
  if (error instanceof Anthropic.AnthropicError) {
    return 'Nenhuma credencial da Anthropic encontrada. Rode `ant auth login` ou defina ANTHROPIC_API_KEY e reinicie o servidor.';
  }
  return undefined;
}
