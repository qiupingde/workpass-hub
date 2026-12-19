import { sql, type SQL } from 'drizzle-orm';

/** Whether an attachment is actually linked to a submitted receipt. Historical
 * malformed snapshots cannot safely disprove a match, so conservatively treat
 * them as possible matches. Both inputs are trusted SQL column expressions. */
export function claimReceiptReferencesOrUnknown(
  draft: SQL,
  attachmentId: SQL
): SQL {
  return sql`(case
    when json_valid(${draft}) = 0 then 1
    when coalesce(json_type(${draft}, '$.receipts'), '') <> 'array' then 1
    when json_array_length(${draft}, '$.receipts') > 10 then 1
    when exists (select 1 from json_each(${draft}, '$.receipts') receipt
      where case when receipt.type = 'object'
        then case when coalesce(json_type(receipt.value, '$.attachmentIds'), '') <> 'array' then 1
          else json_array_length(receipt.value, '$.attachmentIds') > 5 end
        else 1 end) then 1
    when exists (select 1 from json_each(${draft}, '$.receipts') receipt,
      json_each(receipt.value, '$.attachmentIds') file where file.type <> 'text' or length(file.value) < 1 or length(file.value) > 120 or file.value glob '*[^-a-zA-Z0-9_.:]*') then 1
    when exists (select 1 from json_each(${draft}, '$.receipts') receipt,
      json_each(receipt.value, '$.attachmentIds') file where file.value = ${attachmentId}) then 1
    else 0 end) = 1`;
}
