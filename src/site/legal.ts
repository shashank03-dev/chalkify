// The privacy policy and terms, as data the /privacy and /terms pages render. Written to match what the app does
// (what it keeps, which services see what). A change to what is collected or who processes it changes this file.
import { BRAND } from "@/config/brand";

export interface LegalDoc { title: string; updated: string; intro: string; sections: { heading: string; body: string[] }[] }

const contact = `Write to ${BRAND.contact}.`;

export const PRIVACY: LegalDoc = {
  title: "Privacy",
  updated: "2 December 2026",
  intro: `${BRAND.name} draws on a board while you talk. To do that it hears what you say and keeps what you make. This page says what that is, who else sees it, and how you take it back.`,
  sections: [
    { heading: "What we keep", body: [
      "Your Google account's name, email address and profile picture, when you sign in. We never see your Google password.",
      "What you make: your talks (the notes, outline and demo brief from setup), your boards, your recordings (your voice and everything the board did), and the drawings you save to your library.",
      "How much you used today (drawings asked for, voice sessions, look-ups), so the daily limits work.",
      "For sign-in: a session cookie, and the IP address and browser your session was started from.",
    ] },
    { heading: "Who else sees it", body: [
      "Google, to sign you in.",
      "Deepgram turns your voice into words. While the mic is on, your voice goes from your browser straight to Deepgram.",
      "An AI model provider (for example Google, an OpenAI-compatible provider such as DeepSeek, or Anthropic) reads the words you just said and what is on your board, and decides what to draw. It is sent only what that decision needs.",
      "Tavily, when a lesson topic is looked up: only the topic's name is sent. When Tavily is busy, the same name goes to a search service we run ourselves (SearXNG), which asks Google and DuckDuckGo.",
      "Vercel runs the app, Neon keeps the database, and Cloudflare keeps the files (boards and recordings).",
      "Vercel Web Analytics counts page visits: the page, where the visit came from, and the country, browser and device type. It uses no cookies and is not tied to your account.",
      "If we turn on error tracking (Sentry), it gets the technical details of an error, not your talks.",
      "Anyone you send a share link to. Sharing a talk makes a link that shows that talk's board and recording (your voice) to whoever has it, with no sign-in. It shows nothing else: not your name, your other talks, or what you prepared. Links aren't listed or searchable, and Stop sharing kills the link at once.",
      "We don't sell your data, show ads, or use tracking or analytics cookies.",
    ] },
    { heading: "How long we keep it", body: [
      "Until you delete it. Remove a talk or a recording on your home page (a talk takes its board and share link with it), or delete your account to remove everything: your account, your talks, boards, recordings and library.",
      "Download a copy of everything you keep from your Account page at any time.",
    ] },
    { heading: "Children", body: [
      `${BRAND.name} accounts are for teachers and presenters. Students don't sign in. If you teach children, you decide what you say on the board, as you would on any whiteboard.`,
    ] },
    { heading: "Changes and questions", body: [
      "If what we keep or who sees it changes, this page changes first, with its date.",
      contact,
    ] },
  ],
};

export const TERMS: LegalDoc = {
  title: "Terms",
  updated: "29 November 2026",
  intro: `These are the terms for using ${BRAND.name}. Using it means you agree to them.`,
  sections: [
    { heading: "Early access", body: [
      `${BRAND.name} is free while it's in early access. It may change, have daily limits, or stop, and it's offered as it is, without promises that it will always work or suit your purpose.`,
    ] },
    { heading: "Your content", body: [
      "What you say and make stays yours. You let us keep it and process it only to run the app for you, as the Privacy page says.",
      "Don't put anything on the board you don't have the right to share.",
    ] },
    { heading: "What the board draws", body: [
      "The drawings are made by AI from what it heard. They can be wrong or incomplete. Check what you show, as you would with any material you teach or present.",
    ] },
    { heading: "Fair use", body: [
      "Don't use it to break the law, to harm or harass anyone, or to get around its limits, access other people's data, or overload it. We may stop an account that does.",
    ] },
    { heading: "Ending", body: [
      "You can delete your account at any time on your Account page. We may end the service or an account, and will say so where we can.",
    ] },
    { heading: "Liability", body: [
      `To the extent the law allows, ${BRAND.name} isn't liable for indirect losses, or for losses from relying on what the board drew.`,
    ] },
    { heading: "Questions", body: [contact] },
  ],
};
