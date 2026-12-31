import { useEffect, useRef, useState } from "react";

type Detector = {
  detect(image: ImageBitmap): Promise<{ rawValue: string; format: string }[]>;
};
type DetectorClass = {
  getSupportedFormats(): Promise<string[]>;
  new (options: { formats: string[] }): Detector;
};

async function qrDetector() {
  // WebView 110 exposes BarcodeDetector even without its Play Services host setup.
  // Probing formats can abort the native process before a Promise can reject.
  if (
    document.documentElement.classList.contains("agency-android") ||
    /; wv\)/.test(navigator.userAgent)
  )
    return null;
  const Detector = (window as Window & { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  if (!Detector || typeof createImageBitmap !== "function") return null;
  if (!(await Detector.getSupportedFormats()).includes("qr_code")) return null;
  return new Detector({ formats: ["qr_code"] });
}

export default function PairImage({ onCode }: { onCode: (value: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [detector, setDetector] = useState<Detector | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void qrDetector()
      .catch(() => null)
      .then((reader) => {
        if (active) setDetector(reader);
      });
    return () => {
      active = false;
    };
  }, []);

  if (!detector) return null;

  async function scan(field: HTMLInputElement) {
    const file = field.files?.[0];
    field.value = "";
    if (!file || !detector || busy) return;
    if (!file.type.startsWith("image/") || !file.size || file.size > 10 * 1024 * 1024) {
      setError("请选择大小不超过 10 MB 的图片。");
      return;
    }
    setBusy(true);
    setError("");
    let image: ImageBitmap | undefined;
    let code: string | undefined;
    try {
      image = await createImageBitmap(file);
      if (input.current !== field) return;
      if (image.width * image.height > 16_000_000) {
        setError("图片分辨率过高，请裁剪到二维码附近再试。");
        return;
      }
      const results = await detector.detect(image);
      if (input.current !== field) return;
      // Only pass a single candidate to the parent's validation and confirmation step.
      const codes = results.filter(
        ({ format, rawValue }) =>
          format === "qr_code" && /^agencyos:\/\/companion\/v1#[^#\s]+$/.test(rawValue),
      );
      if (!codes.length) setError("未找到副屏配对码，请选择清晰的二维码图片。");
      else if (codes.length > 1) setError("发现多个配对码，请裁剪到只保留一个。");
      else code = codes[0].rawValue;
    } catch {
      if (input.current === field) setError("图片识别失败，请换一张图片或手动粘贴配对码。");
    } finally {
      image?.close();
      if (input.current === field) setBusy(false);
    }
    if (code) onCode(code);
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        disabled={busy}
        onChange={(event) => void scan(event.currentTarget)}
      />
      <button type="button" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? "正在识别…" : "拍照或选择图片识别配对码"}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
