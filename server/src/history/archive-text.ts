export function extractContentText(rawNode: unknown): string {
  if (!rawNode || typeof rawNode !== 'object') return '';
  const node = rawNode as Record<string, unknown>;
  const message = node.message;
  if (!message || typeof message !== 'object') return '';
  const msg = message as Record<string, unknown>;
  const content = msg.content;
  if (typeof content === 'string') return content;
  if (!content || typeof content !== 'object') return typeof msg.text === 'string' ? msg.text : '';
  const contentObject = content as Record<string, unknown>;
  const parts = contentObject.parts;
  const texts: string[] = [];
  if (Array.isArray(parts)) {
    for (const part of parts) {
      if (typeof part === 'string') texts.push(part);
      else if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') {
        texts.push((part as Record<string, unknown>).text as string);
      }
    }
  }
  if (texts.length === 0 && typeof contentObject.text === 'string') texts.push(contentObject.text);
  return texts.join('\n');
}
