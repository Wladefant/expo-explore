export function resolveScreen(source: string): { id: string; title: string } | undefined;
export const registry: { id: string; aliases: string[]; route: string | null }[];
export function isBatchScreen(id: string): boolean;
