import { z } from "zod";

// Platform themes: how the platform's home page and module hall look. A theme is data, never
// code: a folder holding `theme.json` (this manifest) and the files it names (a stylesheet,
// images, fonts). The deployer installs one with AGENCY_THEMES; GET /themes serves the
// installed ones with their file paths turned into URLs. A theme changes the home page, the
// module hall or both. It picks one of the layouts the platform draws for each, sets its words,
// colours and type, and may add a stylesheet for the official Web client. Module cards keep the
// look their own rules module declares in every layout.

/** The manifest format this server reads (`format` in theme.json). */
export const themeFormat = 1;

const controls = /[\u0000-\u0009\u000b-\u001f\u007f]/u;
/** One line of text. */
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !controls.test(s) && !s.includes("\n"), "one line of text");
/** Text that may break into lines with \n. */
const lines = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !controls.test(s), "text without control characters");
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "a #RRGGBB colour");

const imageName = /^[a-z0-9][a-z0-9._-]{0,79}\.(?:avif|gif|jpe?g|png|svg|webp)$/i;
const styleName = /^[a-z0-9][a-z0-9._-]{0,79}\.css$/i;
/** The files a theme folder may hold besides theme.json, served as they are. */
export const themeFileName =
  /^[a-z0-9][a-z0-9._-]{0,79}\.(?:avif|css|gif|jpe?g|png|svg|webp|woff2?)$/i;

/**
 * The colours of a themed surface. `background` is behind everything, `surface` the paper or
 * panels on it, `ink` and `muted` its text, `accent` highlights and the main buttons, `line`
 * borders and rules. Each is optional; the layout's own colour stands in.
 */
const palette = z
  .object({
    background: color,
    surface: color,
    ink: color,
    muted: color,
    accent: color,
    line: color,
  })
  .partial()
  .strict();

/**
 * Type, from the families every client has: `sans`, `serif`, `mono`, `typewriter` and
 * `oldstyle` (an old-style serif, as in old books and letters).
 */
const font = z.enum(["sans", "serif", "mono", "typewriter", "oldstyle"]);
const typography = z.object({ heading: font, body: font }).partial().strict();

/**
 * A button to a platform page. `start` signs up, or opens the module hall when signed in;
 * `login` and `gm-login` sign in (hidden when signed in); `hall` opens the module hall; `about`
 * the page about the platform.
 */
const action = z
  .object({
    label: line(20),
    to: z.enum(["start", "login", "gm-login", "hall", "about"]),
    style: z.enum(["primary", "secondary"]).optional(),
  })
  .strict();

const surfaceLook = <F extends z.ZodType>(file: F) => ({
  palette: palette.optional(),
  /** Colours in night mode, over `palette`. */
  darkPalette: palette.optional(),
  typography: typography.optional(),
  /** An image behind the whole surface, repeated. */
  background: file.optional(),
});

/** What the manifest and GET /themes share; they differ only in how a file is named. */
function themeShape<I extends z.ZodType, S extends z.ZodType>(image: I, stylesheet: S) {
  const section = z.discriminatedUnion("type", [
    z
      .object({
        type: z.literal("hero"),
        kicker: line(40).optional(),
        title: lines(80),
        subtitle: lines(160).optional(),
        body: lines(600).optional(),
        image: image.optional(),
        actions: z.array(action).max(3).optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal("features"),
        title: lines(80).optional(),
        intro: lines(400).optional(),
        items: z
          .array(z.object({ title: line(40), text: lines(300), icon: image.optional() }).strict())
          .min(1)
          .max(9),
      })
      .strict(),
    z.object({ type: z.literal("quote"), text: lines(400), source: line(80).optional() }).strict(),
    z
      .object({
        type: z.literal("text"),
        title: lines(80).optional(),
        paragraphs: z.array(lines(1000)).min(1).max(8),
      })
      .strict(),
    z
      .object({
        type: z.literal("callout"),
        title: lines(80),
        text: lines(400).optional(),
        actions: z.array(action).min(1).max(3),
      })
      .strict(),
  ]);
  const home = z.discriminatedUnion("layout", [
    /** The platform's own home page. */
    z.object({ layout: z.literal("platform") }).strict(),
    z.object({ layout: z.literal("agency") }).strict(),
    /** A page of sections, top to bottom, between the platform's bar and footer. */
    z
      .object({
        layout: z.literal("sections"),
        /** The name in the page's top bar, next to the platform's. */
        brand: line(30).optional(),
        ...surfaceLook(image),
        sections: z.array(section).min(1).max(12),
      })
      .strict(),
  ]);
  const hallWords = {
    title: line(30).optional(),
    kicker: line(60).optional(),
    intro: lines(240).optional(),
    /**
     * The workspace's frame around the hall (its sidebar and top bar), on every page the frame
     * shows. Without it the frame takes the hall's `surface` as its background, with the hall's
     * other colours and type.
     */
    shell: z.object(surfaceLook(image)).strict().optional(),
  };
  const hall = z.discriminatedUnion("layout", [
    /** A plain grid of module cards. */
    z.object({ layout: z.literal("grid"), ...hallWords, ...surfaceLook(image) }).strict(),
    /** Clipped paper on a desk; each module in a folder with a tab and a pocket. */
    z
      .object({
        layout: z.literal("dossier"),
        ...hallWords,
        ...surfaceLook(image),
        /** The steps shown under the heading, in order. */
        steps: z.array(line(12)).max(6).optional(),
        folder: color.optional(),
      })
      .strict(),
    /**
     * A pin board: each module card pinned at its own angle, the pins joined by string, and
     * the theme's notes pinned among them.
     */
    z
      .object({
        layout: z.literal("board"),
        ...hallWords,
        ...surfaceLook(image),
        surface: z.enum(["cork", "felt"]).optional(),
        /** Pin head colours, used in turn. */
        pins: z.array(color).min(1).max(6).optional(),
        string: color.optional(),
        /** The largest angle a card is pinned at, in degrees; 0 pins every card straight. */
        tilt: z.number().min(0).max(8).optional(),
        notes: z
          .array(z.object({ text: lines(80) }).strict())
          .max(8)
          .optional(),
      })
      .strict(),
  ]);
  return {
    id: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
    name: line(24),
    version: z
      .string()
      .max(40)
      .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/),
    description: lines(240).optional(),
    author: line(60).optional(),
    /** A stylesheet for the official Web client, applied while the theme is shown. */
    stylesheet: stylesheet.optional(),
    home: home.optional(),
    hall: hall.optional(),
  };
}

const someSurface = (theme: { home?: unknown; hall?: unknown }) => !!(theme.home || theme.hall);
const surfaceMessage = "A theme changes the home page, the module hall or both";

/** theme.json. File names are names in the theme's folder, without folders. */
export const themeManifest = z
  .object({
    /** A JSON Schema for editors; ignored. */
    $schema: z.string().max(400).optional(),
    format: z.literal(themeFormat),
    ...themeShape(z.string().regex(imageName), z.string().regex(styleName)),
  })
  .strict()
  .refine(someSurface, surfaceMessage);

export type ThemeManifest = z.infer<typeof themeManifest>;

/** A theme as GET /themes serves it: each file is a URL on this server. */
export const servedTheme = z
  .object({
    ...themeShape(z.string(), z.string()),
    /** Whether the platform ships the theme (otherwise the deployer installed it). */
    bundled: z.boolean(),
  })
  .strict();

export type ServedTheme = z.infer<typeof servedTheme>;

/** Every file name a manifest uses: its stylesheet and images. */
export function themeFiles(theme: ThemeManifest) {
  const names = new Set<string>();
  const add = (name: string | undefined) => name && names.add(name);
  add(theme.stylesheet);
  add(theme.home?.layout === "sections" ? theme.home.background : undefined);
  add(theme.hall?.background);
  add(theme.hall?.shell?.background);
  if (theme.home?.layout === "sections")
    for (const section of theme.home.sections) {
      if (section.type === "hero") add(section.image);
      if (section.type === "features") for (const item of section.items) add(item.icon);
    }
  return [...names];
}

/** The manifest with each file name passed through `url`, for GET /themes. */
export function serveTheme(
  theme: ThemeManifest,
  bundled: boolean,
  url: (name: string) => string,
): ServedTheme {
  const { $schema: _schema, format: _format, ...rest } = theme;
  const file = <T extends string | undefined>(name: T) => (name ? url(name) : name) as T;
  const home =
    rest.home?.layout === "sections"
      ? {
          ...rest.home,
          background: file(rest.home.background),
          sections: rest.home.sections.map((section) =>
            section.type === "hero"
              ? { ...section, image: file(section.image) }
              : section.type === "features"
                ? {
                    ...section,
                    items: section.items.map((item) => ({ ...item, icon: file(item.icon) })),
                  }
                : section,
          ),
        }
      : rest.home;
  const hall = rest.hall && {
    ...rest.hall,
    background: file(rest.hall.background),
    shell: rest.hall.shell && { ...rest.hall.shell, background: file(rest.hall.shell.background) },
  };
  return stripUndefined({
    ...rest,
    stylesheet: file(rest.stylesheet),
    home,
    hall,
    bundled,
  }) as ServedTheme;
}

function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripUndefined);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, stripUndefined(v)]),
    );
  return value;
}
