/** One-off legacy chat cleanup. Dry run by default; --apply guards each row against concurrent edits. */
import { eq, sql } from 'drizzle-orm';

import { hrAgentConversation as conversation } from '../src/config/db/hr-agent-schema';
import { db } from '../src/core/db';
import { atomic, guard } from '../src/core/db/atomic';
import { redactAgentContacts } from '../src/lib/hr-agent-privacy';

const apply = process.argv.includes('--apply');
let affected = 0,
  skippedRunning = 0;
for (const row of await db().select().from(conversation)) {
  const title = redactAgentContacts(row.title);
  const messages = JSON.parse(row.messagesJson).map((m: { text: string }) => ({
    ...m,
    text: redactAgentContacts(m.text),
  }));
  const messagesJson = JSON.stringify(messages);
  if (title === row.title && messagesJson === row.messagesJson) continue;
  if (row.status === 'running') {
    skippedRunning++;
    continue;
  }
  if (apply)
    await atomic((q) => [
      guard({
        table: conversation,
        column: 'companyId',
        where: eq(conversation.id, row.id),
        require: eq(conversation.version, row.version),
        message: 'Conversation changed; rerun cleanup.',
      }),
      q
        .update(conversation)
        .set({ title, messagesJson, version: sql`${conversation.version}+1` })
        .where(eq(conversation.id, row.id)),
    ]);
  affected++;
}
console.log(
  JSON.stringify({
    mode: apply ? 'applied' : 'dry-run',
    affected,
    skippedRunning,
  })
);
