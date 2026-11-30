import type { ValidationResult } from './types.js';

export function formatText(result: ValidationResult, source = 'input'): string {
  if (result.ok) return `${source}: OK, contract satisfied\n`;
  const lines = result.findings.map((f) => `  ✖ [${f.code}] ${f.path}: ${f.message}`);
  return `${source}: ${result.findings.length} violation(s)\n${lines.join('\n')}\n`;
}
