// The game's class colours, for a class bar or dot. Always beside the
// class name, so colour never carries meaning alone.
export const CLASS_BG: Record<string, string> = {
  DRUID: "bg-[#ff7c0a]",
  HUNTER: "bg-[#aad372]",
  MAGE: "bg-[#3fc7eb]",
  PALADIN: "bg-[#f48cba]",
  PRIEST: "bg-[#ffffff]",
  ROGUE: "bg-[#fff468]",
  // One value per class for dots and names (UX, 2026-12-30): the game's #0070dd is lost on the dark ground.
  SHAMAN: "bg-[#2b8cff]",
  WARLOCK: "bg-[#8788ee]",
  WARRIOR: "bg-[#c69b6d]",
};
export const classBg = (wowClass: string | null) => (wowClass ? (CLASS_BG[wowClass] ?? "bg-zinc-600") : "bg-zinc-600");

// A name in its class's colour (Priest stays white, as the game shows it).
// Every value keeps at least 4.5:1 on the surface and the picked row.
export const CLASS_TEXT: Record<string, string> = {
  DRUID: "text-[#ff7c0a]",
  HUNTER: "text-[#aad372]",
  MAGE: "text-[#3fc7eb]",
  PALADIN: "text-[#f48cba]",
  PRIEST: "text-[#ffffff]",
  ROGUE: "text-[#fff468]",
  // The game's #0070dd is 3.7:1 on the dark ground; this lighter blue reads at 5.3:1.
  SHAMAN: "text-[#2b8cff]",
  WARLOCK: "text-[#8788ee]",
  WARRIOR: "text-[#c69b6d]",
};
export const classText = (wowClass: string | null | undefined) => (wowClass ? (CLASS_TEXT[wowClass] ?? "text-zinc-100") : "text-zinc-100");
