// Built-in chat wallpapers. Saved on the couple as "preset:<id>"; no wallpaper
// at all means the doodle pattern (the default, like WhatsApp's).
export const WALLPAPERS = [
  { id: "doodle", name: "Doodles" },
  { id: "blush", name: "Blush" },
  { id: "lavender", name: "Lavender" },
  { id: "ocean", name: "Ocean" },
  { id: "mint", name: "Mint" },
  { id: "sunset", name: "Sunset" },
  { id: "midnight", name: "Midnight" },
  { id: "plain", name: "Plain" },
] as const;

export type WallpaperId = (typeof WALLPAPERS)[number]["id"];

/** The built-in wallpaper to show, or null when the chat uses a photo. */
export function presetOf(wallpaperUrl?: string | null): WallpaperId | null {
  if (!wallpaperUrl) return "doodle";
  if (!wallpaperUrl.startsWith("preset:")) return null;
  const id = wallpaperUrl.slice(7);
  return (WALLPAPERS.find((item) => item.id === id)?.id) || "doodle";
}
