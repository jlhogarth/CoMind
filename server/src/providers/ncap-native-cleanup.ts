interface Inventory {
  readonly provider_conversation_id: string;
  readonly item_ids: string[] | null;
  readonly items_verified: boolean;
}

export interface NativeCleanupJournal {
  read(): Promise<Inventory>;
  seal(ids: string[]): Promise<Inventory>;
  verifyItems(ids: string[]): Promise<Inventory>;
  finish(ids: string[]): Promise<Inventory>;
}

export interface NativeCleanupReader {
  conversationExists(id: string): Promise<boolean>;
  itemExists(conversationId: string, itemId: string): Promise<boolean>;
  listIds(conversationId: string): AsyncIterable<string>;
}

export interface NativeCleanupWriter {
  deleteItem(conversationId: string, itemId: string): Promise<void>;
  deleteConversation(id: string): Promise<void>;
}

async function listIds(reader: NativeCleanupReader, id: string): Promise<string[]> {
  const ids: string[] = [];
  for await (const item of reader.listIds(id)) {
    if (ids.length === 100 || !/^[A-Za-z][A-Za-z0-9_-]+$/.test(item) || ids.includes(item)) {
      throw new Error('Invalid or oversized native cleanup inventory');
    }
    ids.push(item);
  }
  return ids;
}

export async function cleanNativeTestMirror(
  journal: NativeCleanupJournal,
  reader: NativeCleanupReader,
  writer: NativeCleanupWriter
) {
  const initial = await journal.read();
  const id = initial.provider_conversation_id;
  const exists = await reader.conversationExists(id);
  if (!exists && !initial.items_verified) {
    throw new Error('Provider conversation absent before item deletion was verified');
  }
  const ids = initial.item_ids ?? (await journal.seal(await listIds(reader, id))).item_ids;
  if (ids === null) throw new Error('Native cleanup inventory was not durably recorded');
  if (exists) {
    for (const item of await listIds(reader, id)) {
      if (!ids.includes(item)) throw new Error('Native cleanup inventory changed');
    }
    for (const item of ids) {
      if (await reader.itemExists(id, item)) {
        await journal.read(); // Recheck the separately approved cleanup scope.
        await writer.deleteItem(id, item);
      }
      if (await reader.itemExists(id, item)) throw new Error('Item deletion readback failed');
    }
    if ((await listIds(reader, id)).length !== 0) throw new Error('Native conversation still has items');
    if (!(await journal.verifyItems(ids)).items_verified) {
      throw new Error('Item deletion readback was not durably recorded');
    }
    await writer.deleteConversation(id);
  }
  if (await reader.conversationExists(id)) throw new Error('Conversation deletion readback failed');
  await journal.finish(ids);
  return { provider_conversation_id: id, verified_item_ids: ids };
}
