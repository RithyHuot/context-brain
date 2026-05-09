
/**
 * Attempt a one-pass repair of malformed JSON from LLM responses.
 *
 * Common LLM JSON errors this handles:
 * - Trailing commas in objects/arrays
 * - Missing closing braces/brackets
 * - Markdown code block wrappers
 * - Single quotes instead of double quotes
 * - JavaScript-style comments
 *
 * If the input is already valid JSON, it is returned unchanged.
 * If repair fails, the original string is returned (caller decides what to do).
 *
 * @param input - Raw string that should be JSON
 * @returns Repaired JSON string, or original if repair fails
 */
export function repairJson(input: string): string {
  // Fast path: already valid JSON
  try {
    JSON.parse(input);
    return input;
  } catch {
    // Needs repair
  }

  let text = input;

  // Step 1: Extract from markdown code blocks
  const codeBlockMatch = text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/);
  if (codeBlockMatch) {
    text = codeBlockMatch[1].trim();
    // Check if extraction alone fixed it
    try {
      JSON.parse(text);
      return text;
    } catch {
      // Continue with more repairs
    }
  }

  // Step 2: Strip JavaScript-style line comments (// ...)
  // Be careful not to strip URLs (://)
  text = text.replace(/^\s*\/\/.*$/gm, '');

  // Step 3: Replace single quotes with double quotes
  // Only when they appear to be string delimiters (not inside strings)
  text = text.replace(
    /(?<=[[{,:\s])'/g,
    '"',
  ).replace(
    /'(?=[,\]}\s:])/g,
    '"',
  );

  // Step 4: Remove trailing commas before } or ]
  text = text.replace(/,\s*([}\]])/g, '$1');

  // Step 5: Balance brackets and braces
  const openBraces = (text.match(/{/g) || []).length;
  const closeBraces = (text.match(/}/g) || []).length;
  const openBrackets = (text.match(/\[/g) || []).length;
  const closeBrackets = (text.match(/]/g) || []).length;

  // Add missing closing delimiters
  for (let i = 0; i < openBraces - closeBraces; i++) {
    text += '}';
  }
  for (let i = 0; i < openBrackets - closeBrackets; i++) {
    text += ']';
  }

  // Final validation
  try {
    JSON.parse(text);
    return text;
  } catch {
    // Repair failed; return original input
    return input;
  }
}
