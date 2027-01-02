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

// A class chip shaded in its class's colour (the Roster's class filters, with
// the tiles' tints): a faint wash and outline, picked a stronger wash with a
// bright edge. The picked wash stays light enough that the name and the muted
// count keep 4.5:1 (Shaman's blue is the closest).
export const CLASS_TINT: Record<string, { rest: string; on: string }> = {
  DRUID: { rest: "border-[#693b15] bg-[#281f1a] hover:bg-[#2f2219]", on: "border-[#ff7c0a] bg-[#342419] ring-1 ring-[#ff7c0a] ring-inset" },
  HUNTER: { rest: "border-[#4b5939] bg-[#222521] hover:bg-[#272b24]", on: "border-[#aad372] bg-[#2a2e25] ring-1 ring-[#aad372] ring-inset" },
  MAGE: { rest: "border-[#265564] bg-[#1b242a] hover:bg-[#1c2a30]", on: "border-[#3fc7eb] bg-[#1d2d34] ring-1 ring-[#3fc7eb] ring-inset" },
  PALADIN: { rest: "border-[#654153] bg-[#272026] hover:bg-[#2e242b]", on: "border-[#f48cba] bg-[#32262e] ring-1 ring-[#f48cba] ring-inset" },
  PRIEST: { rest: "border-[#69696b] bg-[#28282b] hover:bg-[#2f2f32]", on: "border-[#ffffff] bg-[#343436] ring-1 ring-[#ffffff] ring-inset" },
  ROGUE: { rest: "border-[#696536] bg-[#282720] hover:bg-[#2f2e23]", on: "border-[#fff468] bg-[#343224] ring-1 ring-[#fff468] ring-inset" },
  SHAMAN: { rest: "border-[#1f416b] bg-[#19202b] hover:bg-[#1a2432]", on: "border-[#2b8cff] bg-[#1a2636] ring-1 ring-[#2b8cff] ring-inset" },
  WARLOCK: { rest: "border-[#3f3f65] bg-[#20202a] hover:bg-[#232330]", on: "border-[#8788ee] bg-[#252534] ring-1 ring-[#8788ee] ring-inset" },
  WARRIOR: { rest: "border-[#554638] bg-[#242121] hover:bg-[#292523]", on: "border-[#c69b6d] bg-[#2d2825] ring-1 ring-[#c69b6d] ring-inset" },
};
