export type Row = Record<string, string>;
export function rows(text: string): Row[] {
  // Preserve empty trailing columns and IDs that exceed JS number precision.
  const [header, ...lines] = text.replace(/[\r\n]+$/, "").split(/\r?\n/);
  const keys = header.split("\t");
  return lines.map((line) => {
    const values = line.split("\t");
    if (values.length !== keys.length) throw Error("Invalid gift directory row");
    return Object.fromEntries(keys.map((key, index) => [key, values[index]]));
  });
}
