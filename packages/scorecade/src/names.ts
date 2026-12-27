// Every name is 2 to 16 plain characters, with a letter, and too few digits for a phone number.
// Returns it with its spaces tidied, or null.
export function tidyName(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const name = input.trim().replace(/ +/g, ' ')
  return /^(?=.*[A-Za-z])[A-Za-z0-9 _-]{2,16}$/.test(name) && name.replace(/\D/g, '').length <= 6 ? name : null
}

// The same for two spellings of one name.
export const foldName = (name: string) => name.trim().replace(/ +/g, ' ').toLowerCase()

export const tagOf = (id: string | number) => String(id).slice(-3).toUpperCase()
