function isPromise(value: unknown): value is Promise<string> {
  return typeof (value as Promise<string> | null)?.then === "function";
}

// The async Clipboard API is missing on plain-HTTP origins.
function copyWithExecCommand(text: string): boolean {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute("aria-hidden", "true");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  try {
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return typeof document.execCommand === "function" && document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

async function succeeds(write: () => Promise<void>): Promise<boolean> {
  try {
    await write();
    return true;
  } catch {
    return false;
  }
}

// Safari keeps user activation only if clipboard.write starts before the value resolves.
export async function copyText(value: string | Promise<string>): Promise<boolean> {
  try {
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    if (isPromise(value) && typeof ClipboardItem !== "undefined" && clipboard?.write) {
      const blob = value.then((text) => new Blob([text], { type: "text/plain" }));
      const item = () => new ClipboardItem({ "text/plain": blob });
      if (await succeeds(() => clipboard.write([item()]))) return true;
    }
    const text = await value;
    if (clipboard?.writeText && (await succeeds(() => clipboard.writeText(text)))) return true;
    return copyWithExecCommand(text);
  } catch {
    return false;
  }
}
