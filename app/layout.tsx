import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { SentrixProvider } from "./lib/sentrix-store";
import { ThemeProvider } from "./lib/theme-context";
import { LanguageProvider } from "./lib/language-context";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

import { ConfirmProvider } from "./components/confirm-modal";
import { TutorialProvider } from "./components/quick-start-guide";

export const metadata: Metadata = {
  title: "Sentrix",
  description: "Sentrix - Commercial AC Electrical Monitoring and Predictive Maintenance",
  icons: {
    icon: "/favicon.ico",
    shortcut: "/favicon.ico",
    apple: "/images/logo-icon-dark.png",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-theme="dark"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[var(--canvas)] text-[var(--text-primary)]">
        <LanguageProvider><ThemeProvider>
          <SentrixProvider>
            <ConfirmProvider>
              <TutorialProvider>{children}</TutorialProvider>
            </ConfirmProvider>
          </SentrixProvider>
        </ThemeProvider></LanguageProvider>
      </body>
    </html>
  );
}
