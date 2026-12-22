/** How long the model may think before answering, from fastest to most careful. */
export const AI_EFFORTS = ['none', 'low', 'high', 'max'] as const;

export type AiEffort = (typeof AI_EFFORTS)[number];

export function isAiEffort(value: unknown): value is AiEffort {
  return (AI_EFFORTS as readonly unknown[]).includes(value);
}
