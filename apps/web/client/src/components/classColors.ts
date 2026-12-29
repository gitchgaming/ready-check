// The game's class colours, for a class bar or dot. Always beside the
// class name, so colour never carries meaning alone.
export const CLASS_BG: Record<string, string> = {
  DRUID: "bg-[#ff7c0a]",
  HUNTER: "bg-[#aad372]",
  MAGE: "bg-[#3fc7eb]",
  PALADIN: "bg-[#f48cba]",
  PRIEST: "bg-[#ffffff]",
  ROGUE: "bg-[#fff468]",
  SHAMAN: "bg-[#0070dd]",
  WARLOCK: "bg-[#8788ee]",
  WARRIOR: "bg-[#c69b6d]",
};
export const classBg = (wowClass: string | null) => (wowClass ? (CLASS_BG[wowClass] ?? "bg-zinc-600") : "bg-zinc-600");
