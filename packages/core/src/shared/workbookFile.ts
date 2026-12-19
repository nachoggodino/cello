const workbookExtensionPattern = /\.cel(?:lo)?$/i;

export function workbookExtension(fileName: string): string {
  return workbookExtensionPattern.exec(fileName)?.[0] ?? "";
}

export function workbookStem(fileName: string): string {
  return fileName.replace(workbookExtensionPattern, "");
}
