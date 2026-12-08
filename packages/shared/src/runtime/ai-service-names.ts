/**
 * The AI services and their model ids, which the team screens never name (owner decision of
 * 07/12/2026): model ids first, so "deepseek-flash" becomes one "IA" and not "IA-flash".
 */
const AI_SERVICE_NAMES =
  /\bgpt-[\w.-]*|\bdeepseek-[\w.-]*|\bchat\s?gpt\b|\bopen\s?ai\b|\bdeep\s?seek\b|\bgpt\b/gi;

/**
 * Replaces AI service and model names with "IA", for text the team sees on a screen, in an
 * alert or in an export; the server's own log output keeps the real name.
 */
export function hideAiServiceNames(text: string): string {
  return text.replace(AI_SERVICE_NAMES, "IA");
}
