/**
 * Tab-separated text for ⌘C in a sheet: one line per row, a tab between cells, so it pastes into Google Sheets or an email as a
 * table. A cell holding a tab, a line break or a double quote is quoted the way Sheets reads it back ("" for a quote inside).
 */
export function tsvCell(v: string): string {
  return /[\t\n\r"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toTsv(rows: readonly (readonly string[])[]): string {
  return rows.map((r) => r.map(tsvCell).join("\t")).join("\n");
}
