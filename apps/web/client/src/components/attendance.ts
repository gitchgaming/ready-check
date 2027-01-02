// The attendance card's shape (officers only), as core's nightMarks.ts sends it.
export type NightState = "THERE" | "CALLED_OUT" | "NO_SHOW" | "EXCUSED";
export type AttendanceData = {
  /** Mandatory nights held, and the Optional ones that count: a no-show from the lineup. */
  nights: { id: string; startsAt: string; kind: "MANDATORY" | "OFF_NIGHT"; state: NightState }[];
  there: number;
  calledOut: number;
  noShows: number;
  excused: number;
  showedUp: number | null;
  since: { from: string; nights: number; showedUp: number | null };
};
