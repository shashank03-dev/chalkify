// Checks Demo Packs the way the live board loads them, listing every problem (prep runs this before handing a
// pack over). Run: npm run pack:check   (PACK=<name> for one; default: every pack in demo-packs/)
import { expect, it } from "vitest";
import fs from "node:fs";
import { PackStore } from "@/server/packs";
import { pictureExists } from "@/demo/pack";

it("demo packs load clean", async () => {
  const names = process.env.PACK ? [process.env.PACK] : fs.readdirSync("demo-packs").filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
  const store = new PackStore();
  const report: string[] = [];
  let failed = 0;
  for (const name of names) {
    const r = await store.load(name);
    if (!r.ok) {
      failed++;
      report.push(`FAIL ${name}:\n${r.problems.map((p) => `  - ${p}`).join("\n")}`);
      continue;
    }
    const needed = r.pack.inventory.filter((i) => i.status === "needed").map((i) => i.picture);
    report.push(`OK ${name}: ${r.pack.system?.parts.length ?? 0} parts, ${r.pack.flows?.length ?? 0} flows, ${r.pack.topics.length} topics, ${r.keyterms.length} keyterms, brief ${r.brief.length} chars${needed.length ? `\n  pictures still needed (closest existing ones stand in): ${needed.join(", ")}` : ""}`);
    expect(r.pack.system?.parts.every((p) => pictureExists(p.picture)) ?? true).toBe(true);
  }
  process.stdout.write(report.join("\n") + "\n");
  expect(failed).toBe(0);
});
