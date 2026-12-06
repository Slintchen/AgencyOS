/** Short archive code for a folder tab: the module id in capitals, without separators. */
export function dossierCode(moduleId: string | null, index: number) {
  const code = moduleId?.replace(/[^a-z0-9]+/gi, "").toUpperCase();
  return code ? code.slice(0, 10) : `#${index + 1}`;
}
