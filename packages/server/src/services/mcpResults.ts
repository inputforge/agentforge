export function text(value: unknown) {
  return { content: [{ text: JSON.stringify(value, null, 2), type: "text" as const }] };
}

/** A tool error the model can read and recover from, rather than a protocol failure. */
export function failure(message: string) {
  return { content: [{ text: message, type: "text" as const }], isError: true };
}
