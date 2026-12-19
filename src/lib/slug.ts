const RUST_ACCENTED = 'àáâãäåÀÁÂÃÄçÇèéêëîïÈÉÊËìíîïÌÍÎÏñÑòóôõöÒÓÔÕÖùúûüÙÚÛÜýÿÝ';

export function slugify(title: string): string {
  let output = '';
  let previousDash = false;

  for (const character of title.trim()) {
    const lower = character.toLowerCase();
    const mapped = RUST_ACCENTED.includes(character)
      ? lower.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      : lower;
    if (/^[a-z0-9]$/.test(mapped)) {
      output += mapped;
      previousDash = false;
    } else if (!previousDash && output.length > 0) {
      output += '-';
      previousDash = true;
    }
  }

  return output.replace(/^-+|-+$/g, '') || 'untitled';
}
