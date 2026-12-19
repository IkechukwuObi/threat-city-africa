/**
 * Switches for things that are on now and come off at launch. Each is read at build time from a
 * Vercel environment variable, so turning one off is a setting change and a redeploy, no code.
 */

/** "Watch the intro" on the SOC desk. Set NEXT_PUBLIC_SHOW_INTRO_BUTTON=false in Vercel to hide it. */
export const SHOW_INTRO_BUTTON = process.env.NEXT_PUBLIC_SHOW_INTRO_BUTTON !== "false";
