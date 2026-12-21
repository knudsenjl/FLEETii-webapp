import { TypingHeader } from "fleetii-webapp";

// The login page's welcome line. speed/startDelay are tiny here so the card
// settles on the full text; the app types it at the default 45 ms/char.
export function Welcome() {
  return (
    <TypingHeader
      as="h1"
      text="Velkommen til FLEETii"
      speed={1}
      startDelay={0}
      className="text-center text-xl font-semibold text-brand-800 sm:text-2xl"
    />
  );
}
