import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { ApiError } from "../domain.js";
const run = promisify(execFile);
export async function readImageText(
  buffer: Buffer,
  mime: string,
): Promise<{ text: string; language: string }> {
  if (process.platform !== "win32")
    throw new ApiError(
      503,
      "COC_OCR_UNAVAILABLE",
      "本机未配置离线 OCR，请使用粘贴文本导入。",
    );
  const directory = fileURLToPath(
    new URL("../../../../.runtime/coc7-ocr/", import.meta.url),
  );
  const script = fileURLToPath(
    new URL("../../../../scripts/coc7-ocr.ps1", import.meta.url),
  );
  await mkdir(directory, { recursive: true });
  const file = join(
    directory,
    randomUUID() + (mime === "image/png" ? ".png" : ".jpg"),
  );
  await writeFile(file, buffer, { flag: "wx" });
  try {
    const executable = join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    const { stdout } = await run(
      executable,
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        script,
        "-ImagePath",
        file,
      ],
      {
        encoding: "utf8",
        timeout: 25000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      },
    );
    const result = JSON.parse(stdout.replace(/^\uFEFF/, ""));
    if (typeof result.text !== "string" || typeof result.language !== "string")
      throw new Error("Invalid OCR output");
    return result;
  } catch {
    throw new ApiError(
      503,
      "COC_OCR_FAILED",
      "本机文字识别未能完成。请裁剪清晰的 NPC 区块（最长边不超过 2600 像素），或改用粘贴文本导入。",
    );
  } finally {
    await unlink(file).catch(() => {});
  }
}
