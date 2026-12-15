/** Turtle string literals, shared by the OWL and SHACL writers. */

export const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')
/**
 * A string literal. Text with line breaks is written long-quoted ("""…""") with the breaks as they are: the OWL
 * API's own Turtle parser reads a \n escape as a plain "n".
 */
export const lit = (s: string) =>
  /[\r\n]/.test(s) ? `"""${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r')}"""` : `"${esc(s)}"`
