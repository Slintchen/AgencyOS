/** Keep the visible code selected for manual copying if the WebView lacks clipboard access. */
export async function copyCode(element: HTMLElement) {
  const code = element.textContent;
  if (!code || !element.isConnected) return false;
  let legacy = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(code);
      return true;
    }
    legacy = true;
  } catch {
    // Permission denied: offer manual selection, do not retry the write.
  }
  if (!element.isConnected || element.textContent !== code) return false;
  try {
    const selection = window.getSelection();
    if (!selection) return false;
    selection.selectAllChildren(element);
    if (legacy && selection.toString() === code && document.execCommand?.("copy")) {
      selection.removeAllRanges();
      return true;
    }
  } catch {
    // Some WebViews also disable programmatic selection.
  }
  return false;
}
