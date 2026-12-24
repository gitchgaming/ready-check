// Every word the site shows people lives here, so wording stays consistent and
// can be reviewed in one place (phase 0c rule: user-facing text in one place).
export const text = {
  appName: "Ready Check",
  tagline: "Raid rosters and attendance for your guild.",
  loading: "Loading…",
  signIn: "Sign in with Discord",
  signedInAs: (name: string) => `Signed in as ${name}`,
  signOut: "Sign out",
  // After a session ends (expired, or access changed and it was ended).
  ended: "You've been signed out. Sign in again to continue.",
  switchAccount: "To use a different account, sign out of Discord in this browser first.",
  // The officer home page (D4).
  nextPages: "Raider and officer pages come next.",
  ownerNext: "Next: set up your guild here. That page is coming in the next update.",
  noGuild: "No guild set up yet.",
  serverLabel: (name: string) => `Server: ${name}`,
  unknownServer: "Server: unknown. Check the bot is still in that server.",
  leaderRoles: "Guild Leader roles",
  officerRoles: "Officer roles",
  noRoles: "None mapped yet",
  unknownRole: "Unknown role",
  // D5 (guild setup) should reword this to point at its page.
  unknownRoleNote: "Deleted, or the bot can't see it. Map a new role when guild setup arrives.",
  // The page for everyone the allowlist doesn't let in yet (D4).
  closedTitle: "Ready Check isn't open yet",
  // Phase 2 brings commands back: change this line then, or it goes stale.
  closedRebuilding: "Ready Check is being rebuilt. Until it's back, keep calling out the way your guild does now.",
  raiders: "Raiders: there's nothing to do here yet. Your officers will announce it in Discord when it opens.",
  officerHint: "Officer? Ask your guild leader to map the Officer role.",
  starting: "Ready Check is starting up. Try again in a minute.",
  busy: (seconds: number) => `Ready Check is busy. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`,
  stillBusy: "Ready Check is still busy. Try again in a moment.",
  unreachable: "Couldn't reach Ready Check. Check your connection and reload.",
  signInFailedTitle: "Sign-in didn't finish",
  tryAgain: "Try again",
  backHome: "Back to the front page",
  signInFailed: {
    cancelled: "You chose Cancel on Discord's screen, so you're not signed in.",
    expired: "That sign-in took too long or was started in another browser. Please try again.",
    mismatch: "That sign-in link didn't match this browser, so it was stopped for your safety. Please try again.",
    discord_error: "Discord didn't answer as expected. Please try again in a moment.",
    refused:
      "This Discord account can't sign in to Ready Check. To use a different account, sign out of Discord in this browser, then sign in again. Ask an officer if that seems wrong.",
    rate_limited: "Too many sign-in attempts. Please wait a minute and try again.",
    server_error: "Something went wrong on our side. Please try again in a moment.",
    unavailable: "Sign-in isn't set up here yet.",
    unknown: "Something went wrong while signing in. Please try again.",
  },
} as const;

export type SignInFailureReason = Exclude<keyof typeof text.signInFailed, "unknown">;
