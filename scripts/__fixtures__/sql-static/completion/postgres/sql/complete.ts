/** The audited completion of a constant statement. */
export function completeSchema(text: string, schema: string): string {
  return text.replace('{schema}', schema)
}
