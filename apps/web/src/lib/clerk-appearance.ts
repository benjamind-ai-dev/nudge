import type { ComponentProps } from "react";
import type { SignIn } from "@clerk/clerk-react";

type Appearance = NonNullable<ComponentProps<typeof SignIn>["appearance"]>;

/**
 * Shared Clerk theming for <SignIn/> and <SignUp/>. Clerk reads the app's CSS
 * variables directly (light only), so there is no palette to keep in sync and
 * no forced baseTheme.
 *
 * Clerk injects unlayered CSS, which beats Tailwind's layered utilities, so the
 * `elements` classes that fight Clerk's own look use the important suffix (`!`).
 * That also removes Clerk's focus ring, so each field gets an explicit
 * `focus-visible` outline.
 */
const focusRing =
  "focus-visible:outline-solid! focus-visible:outline-2! focus-visible:-outline-offset-2! focus-visible:outline-primary!";

export const clerkAppearance = {
  layout: { unsafe_disableDevelopmentModeWarnings: import.meta.env.DEV },
  variables: {
    colorPrimary: "var(--primary)",
    colorForeground: "var(--foreground)",
    colorMutedForeground: "var(--muted-foreground)",
    colorBackground: "var(--background)",
    colorInput: "var(--field)",
    colorInputForeground: "var(--foreground)",
    colorNeutral: "var(--foreground)",
    colorDanger: "var(--destructive)",
    colorSuccess: "var(--success)",
    colorBorder: "var(--border)",
    colorRing: "var(--ring)",
    borderRadius: "var(--radius-md)",
    fontFamily: "var(--font-sans)",
    fontWeight: { normal: 400, medium: 500, semibold: 500, bold: 500 },
  },
  elements: {
    rootBox: "w-full",
    cardBox: "w-full rounded-none! border-none! bg-transparent! shadow-none!",
    card: "w-full gap-5 border-none! bg-transparent! p-0! shadow-none!",
    header: "hidden!",
    footer: "bg-none! bg-transparent! shadow-none!",
    socialButtonsBlockButton: `h-10 rounded-md! border! border-input! bg-field! shadow-none! hover:bg-selected! after:hidden! after:bg-none! ${focusRing}`,
    socialButtonsBlockButtonText: "font-medium! text-foreground!",
    dividerLine: "bg-border!",
    dividerText: "text-muted-foreground!",
    formFieldLabel: "font-medium! text-muted-foreground!",
    formFieldInput: `h-10 rounded-md! border! border-input! bg-field! text-foreground! shadow-none! ${focusRing}`,
    formButtonPrimary: `h-10 rounded-md! bg-none! bg-primary! font-medium! normal-case text-primary-foreground! shadow-none! hover:bg-primary/90! after:hidden! after:bg-none! ${focusRing}`,
    footerActionLink: "font-medium! text-primary! hover:text-primary/80!",
  },
} satisfies Appearance;
