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

// Class colors mode on a list of players (Roster, Who's coming): a 3 px
// class stripe and a 14% class tint in place of the role tint. The role
// badge and role words stay. Written out whole so Tailwind sees them.
export const CLASS_ROW: Record<string, string> = {
  DRUID: "bg-[image:linear-gradient(90deg,#ff7c0a_0_3px,transparent_3px)] bg-[#ff7c0a]/14",
  HUNTER: "bg-[image:linear-gradient(90deg,#aad372_0_3px,transparent_3px)] bg-[#aad372]/14",
  MAGE: "bg-[image:linear-gradient(90deg,#3fc7eb_0_3px,transparent_3px)] bg-[#3fc7eb]/14",
  PALADIN: "bg-[image:linear-gradient(90deg,#f48cba_0_3px,transparent_3px)] bg-[#f48cba]/14",
  PRIEST: "bg-[image:linear-gradient(90deg,#ffffff_0_3px,transparent_3px)] bg-[#ffffff]/14",
  ROGUE: "bg-[image:linear-gradient(90deg,#fff468_0_3px,transparent_3px)] bg-[#fff468]/14",
  SHAMAN: "bg-[image:linear-gradient(90deg,#0070dd_0_3px,transparent_3px)] bg-[#0070dd]/14",
  WARLOCK: "bg-[image:linear-gradient(90deg,#8788ee_0_3px,transparent_3px)] bg-[#8788ee]/14",
  WARRIOR: "bg-[image:linear-gradient(90deg,#c69b6d_0_3px,transparent_3px)] bg-[#c69b6d]/14",
};

