/** Minimum length of a run's description (the agents read it). */
const MIN_DESCRIPTION = 10;

/**
 * What is wrong with the data of a new run, by field (`description` or an input's key); empty when it can be
 * created. The form shows it and the server enforces it.
 */
export function newRunErrors(inputs: string[], values: Record<string, string>, description: string): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const key of inputs) if (!values[key]?.trim()) errors[key] = 'Obligatorio';
  for (const key of Object.keys(values)) if (!inputs.includes(key)) errors[key] = `El workflow no lo usa (admite: ${inputs.join(', ') || 'ninguno'})`;
  if (description.trim().length < MIN_DESCRIPTION) errors.description = 'La descripción es obligatoria: escribe al menos una frase';
  return errors;
}
