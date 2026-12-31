import {
  validateEpartYaml,
  type InstrumentId,
  type ValidationIssue,
  type ValidationResult,
} from '@epart/core';

export const MAX_ATTEMPTS = 3;
export const MAX_REQUEST_CHARS = 2000;

/** One conversation with the model; each call sends a message and returns the reply text. */
export type SendMessage = (text: string) => Promise<string>;

export interface GeneratedStudy {
  yaml: string;
  title: string;
  attempts: number;
  validation: ValidationResult;
}

/** A failure whose message can be shown to the player as is. */
export class StudyGenerationError extends Error {}

export function buildSystemPrompt(guides: readonly string[]): string {
  return [
    'Você é professor de música e escreve estudos no formato `.epart.yaml`.',
    'Responda somente com o documento YAML completo, em um único bloco ```yaml, sem texto fora dele.',
    'Escreva título e dicas em português do Brasil. Dê uma dica curta e útil por compasso.',
    'Prefira de 4 a 12 compassos, salvo se o pedido disser outra coisa.',
    'Informe sempre o campo `level`, de acordo com a dificuldade do estudo.',
    'Os guias abaixo definem a sintaxe, a ergonomia e o vocabulário musical.',
    ...guides,
  ].join('\n\n');
}

export function buildStudyRequest(request: string, instrument: InstrumentId): string {
  return `Instrumento: ${instrument}\n\nPedido do aluno:\n${request}`;
}

/** The end of the reply closes it too: the service says when a reply was cut short. */
const YAML_BLOCK = /```(?:ya?ml)?[^\S\n]*\n([\s\S]*?)(?:```|$)/i;

/** Leaves out the blank lines around a block and the indentation that all of its lines share. */
function dedent(block: string): string {
  const lines = block.replace(/^(?:[^\S\n]*\n)+/, '').trimEnd().split('\n');
  const indents = lines.filter((line) => line.trim()).map((line) => line.search(/\S/));
  const shared = Math.min(...indents);
  return lines.map((line) => line.slice(shared)).join('\n');
}

/** Splits a reply into its YAML block, when there is one, and the text around it. */
export function splitReply(reply: string): { yaml?: string; text: string } {
  const block = YAML_BLOCK.exec(reply.trimEnd());
  if (!block) return { text: reply.trim() };
  const text = `${reply.slice(0, block.index)}${reply.slice(block.index + block[0].length)}`;
  return { yaml: `${dedent(block[1])}\n`, text: text.trim() };
}

export function extractYaml(reply: string): string {
  return splitReply(reply).yaml ?? `${dedent(reply)}\n`;
}

function describeIssue(issue: ValidationIssue): string {
  const where = [
    issue.measure !== undefined ? `compasso ${issue.measure}` : '',
    issue.line !== undefined ? `linha ${issue.line}` : '',
    issue.token ? `token ${issue.token}` : '',
  ].filter(Boolean);
  const hint = issue.suggestion ? ` Sugestão: ${issue.suggestion}` : '';
  return `- ${where.length > 0 ? `[${where.join(', ')}] ` : ''}${issue.message}${hint}`;
}

interface Review<T> {
  /** Blocking problems; empty when the reply can be used. */
  problems: string[];
  /** Playable, but uncomfortable: worth another try, never a reason to fail. */
  warnings: string[];
  result?: T;
}

export function reviewValidation<T>(validation: ValidationResult, result: T): Review<T> {
  return {
    problems: validation.errors.map(describeIssue),
    warnings: validation.warnings.map(describeIssue),
    result: validation.valid ? result : undefined,
  };
}

/**
 * Sends a message and feeds what the validator finds back into the conversation. Errors must be
 * fixed; ergonomic warnings are sent back too, but the most comfortable valid reply wins in the end.
 */
export async function converseUntilValid<T>(
  firstMessage: string,
  send: SendMessage,
  review: (reply: string) => Review<T>,
): Promise<{ result: T; attempts: number }> {
  let message = firstMessage;
  let best: { result: T; warnings: number } | undefined;

  for (let attempts = 1; attempts <= MAX_ATTEMPTS; attempts++) {
    let reply: string;
    try {
      reply = await send(message);
    } catch (error) {
      // What failed was only the attempt to improve a study that is already good
      if (best) return { result: best.result, attempts };
      throw error;
    }
    const { problems, warnings, result } = review(reply);
    if (result !== undefined && problems.length === 0) {
      const improved = !best || warnings.length < best.warnings;
      if (improved) best = { result, warnings: warnings.length };
      if (best && (best.warnings === 0 || !improved || attempts === MAX_ATTEMPTS)) {
        return { result: best.result, attempts };
      }
      message = `O resultado é válido, mas o validador achou passagens desconfortáveis de tocar. Ajuste só essas passagens, sem mudar a ideia musical, e devolva o bloco YAML inteiro de novo:\n${warnings.join('\n')}`;
    } else {
      message = `O validador encontrou problemas. Corrija todos e devolva o bloco YAML inteiro de novo:\n${problems.join('\n')}`;
    }
  }

  if (best) return { result: best.result, attempts: MAX_ATTEMPTS };
  throw new StudyGenerationError(
    `O estudo ainda tinha erros depois de ${MAX_ATTEMPTS} tentativas. Tente um pedido mais simples.`,
  );
}

/** Asks for a new study for the given instrument. */
export async function generateStudy(
  request: string,
  instrument: InstrumentId,
  send: SendMessage,
): Promise<GeneratedStudy> {
  const { result, attempts } = await converseUntilValid(
    buildStudyRequest(request, instrument),
    send,
    (reply) => {
      const yaml = extractYaml(reply);
      const validation = validateEpartYaml(yaml);
      const review = reviewValidation(validation, { yaml, validation });
      if (validation.document && validation.document.instrument !== instrument) {
        review.problems.push(`- O instrumento precisa ser ${instrument}.`);
      }
      return review;
    },
  );
  return { ...result, title: result.validation.document?.title ?? '', attempts };
}
