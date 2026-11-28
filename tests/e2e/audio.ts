// Spoken lecture for the live e2e: macOS `say` -> 16 kHz mono WAV, fed to Chromium as the microphone.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export const LECTURE = [
  "Good morning everyone, please settle down.",
  "Today we will learn Newton's second law.",
  "The net force on an object equals its mass times its acceleration. F equals m a.",
  "Now picture a block resting on an inclined plane at thirty degrees, with gravity pulling it down and the normal force pushing up from the surface.",
  "Okay, does anyone have a question?",
];

export const canSay = process.platform === "darwin";

/** Generates the WAV once (cached under test-results, which git ignores) and returns its path. */
export function lectureWav(): string {
  const dir = join(process.cwd(), "test-results", "audio");
  const file = join(dir, "lecture.wav");
  if (existsSync(file)) return file;
  mkdirSync(dir, { recursive: true });
  // 1 s of lead-in silence so the socket is open before the first word; 2 s pauses between sentences.
  const script = "[[slnc 1000]] " + LECTURE.join(" [[slnc 2000]] ") + " [[slnc 4000]]";
  execFileSync("say", ["-o", file, "--data-format=LEI16@16000", script]);
  return file;
}

/** One sentence, 36 s of silence (the socket goes to sleep after 30 s), then another sentence. */
export function idleWav(): string {
  const dir = join(process.cwd(), "test-results", "audio");
  const file = join(dir, "idle.wav");
  if (existsSync(file)) return file;
  mkdirSync(dir, { recursive: true });
  const script = "[[slnc 1000]] Today we will learn about speed. [[slnc 36000]] Speed is distance divided by time. [[slnc 4000]]";
  execFileSync("say", ["-o", file, "--data-format=LEI16@16000", script]);
  return file;
}

/** A spoken talk from these lines (cached by name): 1 s lead-in, 2 s pauses, 4 s at the end. */
export function talkWav(name: string, lines: string[]): string {
  const dir = join(process.cwd(), "test-results", "audio");
  const file = join(dir, `${name}.wav`);
  if (existsSync(file)) return file;
  mkdirSync(dir, { recursive: true });
  execFileSync("say", ["-o", file, "--data-format=LEI16@16000", "[[slnc 1000]] " + lines.join(" [[slnc 2000]] ") + " [[slnc 4000]]"]);
  return file;
}
