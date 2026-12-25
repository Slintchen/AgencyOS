// Keep the images alive for this document, including across editor unmounts. The board,
// palette and costume composer use these same URLs; never rewrite a project's sheets.
export function mapAssetLoader(
  urls: string[],
  loadPack: () => Promise<unknown>,
  loadImage = decodeImage,
) {
  const images = new Map<string, HTMLImageElement>();
  const sources = [...new Set(urls)];
  let pending: Promise<string[]> | undefined;

  async function prepare() {
    const queue = sources.filter((url) => !images.has(url));
    async function worker() {
      while (queue.length) {
        const url = queue.pop()!;
        if (!url) continue;
        try {
          images.set(url, await loadImage(url));
        } catch {
          // Other images can still be used. Leave only missing URLs for the next attempt.
        }
      }
    }
    const [packReady] = await Promise.all([
      loadPack().then(
        () => true,
        () => false,
      ),
      ...Array.from({ length: 4 }, worker),
    ]);
    const missing = [];
    if (!packReady) missing.push("AgencyOS-64px 角色包");
    if (images.size < sources.length) missing.push(`${sources.length - images.size} 张内置图片`);
    return missing;
  }

  return () => {
    pending ??= prepare().finally(() => {
      pending = undefined;
    });
    return pending;
  };
}

async function decodeImage(url: string) {
  const image = new Image();
  image.fetchPriority = "low";
  image.src = url;
  const timeout = setTimeout(() => image.removeAttribute("src"), 30_000);
  try {
    await image.decode();
    return image;
  } finally {
    clearTimeout(timeout);
  }
}
