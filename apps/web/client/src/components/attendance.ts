// The attendance card's shape (officers only), as core's nightMarks.ts sends it.
export type NightState = "THERE" | "SAT" | "CALLED_OUT" | "NO_SHOW" | "EXCUSED";
export type AttendanceData = {
  nights: { id: string; startsAt: string; state: NightState }[];
  there: number;
  calledOut: number;
  noShows: number;
  excused: number;
  sat: number;
  sits: number;
  showedUp: number | null;
  since: { from: string; nights: number; showedUp: number | null };
};
