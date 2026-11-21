// JSON in the repository's (Prettier) style: objects expanded, short arrays of primitives
// kept on one line when they fit in 80 columns. Keeps generated data diffs small.
export function formatJson(value) {
  const print = (v, indent, prefix) => {
    const pad = " ".repeat(indent);
    if (Array.isArray(v)) {
      if (!v.length) return "[]";
      if (v.every((x) => x === null || typeof x !== "object")) {
        const flat = "[" + v.map((x) => JSON.stringify(x)).join(", ") + "]";
        if (pad.length + prefix.length + flat.length + 1 <= 80) return flat;
      }
      return (
        "[\n" + v.map((x) => pad + "  " + print(x, indent + 2, "")).join(",\n") + "\n" + pad + "]"
      );
    }
    if (v && typeof v === "object") {
      const keys = Object.keys(v);
      if (!keys.length) return "{}";
      return (
        "{\n" +
        keys
          .map((k) => {
            const key = JSON.stringify(k) + ": ";
            return pad + "  " + key + print(v[k], indent + 2, key);
          })
          .join(",\n") +
        "\n" +
        pad +
        "}"
      );
    }
    return JSON.stringify(v);
  };
  return print(value, 0, "") + "\n";
}
