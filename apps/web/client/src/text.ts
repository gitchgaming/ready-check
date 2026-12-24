// Every word the site shows people lives here, so wording stays consistent and
// can be reviewed in one place (phase 0c rule: user-facing text in one place).
export const text = {
  appName: "Ready Check",
  tagline: "Raid rosters and attendance for your guild.",
  rebuilding: "Ready Check is being rebuilt. Schedules and call-outs will be back soon.",
  loading: "Loading…",
  signIn: "Sign in with Discord",
  signedInAs: (name: string) => `Signed in as ${name}`,
  signOut: "Sign out",
  whatsNext: "Officer setup comes next. There's nothing more to see here yet.",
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
