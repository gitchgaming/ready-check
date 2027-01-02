-- A sign-up may now be Excused (owner, 2027-01-02) when they were in the
-- published lineup at the start; core checks that (countedNoShows.ts
-- inStartLineup), as the lineup is beyond a row check. Rule
-- night_mark_sign_up goes.
ALTER TABLE "NightMark" DROP CONSTRAINT "night_mark_sign_up";
