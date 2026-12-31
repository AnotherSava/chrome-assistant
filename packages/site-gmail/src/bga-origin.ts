/** Board Game Arena's origin: an optional host permission in the store build and a required one in the unpacked build. scripts/package.ts moves it, and fails when manifest.json doesn't list it. */
export const BGA_ORIGIN = "https://boardgamearena.com/*";
