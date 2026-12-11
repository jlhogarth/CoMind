const directConversationPath = /^\/c\/([A-Za-z0-9_-]+)\/?$/;
const projectConversationPath = /^\/g\/g-p-[a-f0-9]{32}(?:-[a-z0-9-]{1,128})?\/c\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/?$/;

export function normalizeChatgptConversationUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.origin !== 'https://chatgpt.com' || url.username || url.password) return null;

  const conversation = directConversationPath.exec(url.pathname) ?? projectConversationPath.exec(url.pathname);
  return conversation ? `https://chatgpt.com/c/${conversation[1]}` : null;
}
