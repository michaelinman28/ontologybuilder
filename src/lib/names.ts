/** Turn a free-text label into an IRI-safe local name (PascalCase or camelCase). */
export function toLocalName(label: string, upperFirst: boolean): string {
  const words = label
    .trim()
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
  if (words.length === 0) return upperFirst ? 'Unnamed' : 'unnamed'
  const joined = words
    .map((w, i) => {
      const first = i === 0 && !upperFirst ? w[0].toLowerCase() : w[0].toUpperCase()
      return first + w.slice(1)
    })
    .join('')
  return /^[0-9]/.test(joined) ? `_${joined}` : joined
}

export const uid = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`
