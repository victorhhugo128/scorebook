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
    'Você é professor de contrabaixo e escreve estudos no formato `.epart.yaml`.',
    'Responda somente com o documento YAML completo, em um único bloco ```yaml, sem texto fora dele.',
    'Escreva título e dicas em português do Brasil. Dê uma dica curta e útil por compasso.',
    'Prefira de 4 a 12 compassos, salvo se o pedido disser outra coisa.',
    'Os guias abaixo definem a sintaxe, a ergonomia e o vocabulário musical.',
    ...guides,
  ].join('\n\n');
}

export function buildStudyRequest(request: string, instrument: InstrumentId): string {
  return `Instrumento: ${instrument}\n\nPedido do aluno:\n${request}`;
}

export function extractYaml(reply: string): string {
  const fenced = /```(?:ya?ml)?[^\S\n]*\n([\s\S]*?)```/i.exec(reply);
  return `${(fenced?.[1] ?? reply).trim()}\n`;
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

/** Asks for a study and feeds validator errors back until it is valid or attempts run out. */
export async function generateStudy(
  request: string,
  instrument: InstrumentId,
  send: SendMessage,
): Promise<GeneratedStudy> {
  let message = buildStudyRequest(request, instrument);

  for (let attempts = 1; attempts <= MAX_ATTEMPTS; attempts++) {
    const yaml = extractYaml(await send(message));
    const validation = validateEpartYaml(yaml);
    const problems = validation.errors.map(describeIssue);
    if (validation.document && validation.document.instrument !== instrument) {
      problems.push(`- O instrumento precisa ser ${instrument}.`);
    }
    if (validation.valid && validation.document && problems.length === 0) {
      return { yaml, title: validation.document.title, attempts, validation };
    }
    message = `O validador encontrou problemas. Corrija todos e devolva o YAML completo:\n${problems.join('\n')}`;
  }

  throw new StudyGenerationError(
    `O estudo ainda tinha erros depois de ${MAX_ATTEMPTS} tentativas. Tente um pedido mais simples.`,
  );
}
