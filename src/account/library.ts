// The board's library: drawings a person saved ("Yours", in their account) and a starter set picked for what they use
// Chalkify for. Starter items are the built-in drawings the AI uses (components, doodles, icons), so they are in the
// house style; yours are their own board drawings, saved and placed the way tldraw copies and pastes.

export type Kind = "teacher" | "presenter" | "demo";

/** A starter item: what the board's buildShape draws (src/board/tldrawPort.ts). */
export type Starter =
  | { key: string; title: string; kind: "component"; component: string }
  | { key: string; title: string; kind: "doodle"; doodle: string }
  | { key: string; title: string; kind: "icon"; icon: string };

const c = (component: string, title: string): Starter => ({ key: `c:${component}`, title, kind: "component", component });
const d = (doodle: string, title: string): Starter => ({ key: `d:${doodle}`, title, kind: "doodle", doodle });
const i = (icon: string, title: string): Starter => ({ key: `i:${icon}`, title, kind: "icon", icon });

/** Teachers: the subject drawings. Presenters: people, places and ideas. Demo makers: the parts of a product. */
export const STARTERS: Record<Kind, Starter[]> = {
  teacher: [
    d("plant-cell", "Plant cell"), d("animal-cell", "Animal cell"), d("heart", "Human heart"), d("lungs", "Lungs"), d("dna", "DNA"), d("atom", "Atom"),
    d("water-cycle", "Water cycle"), d("volcano", "Volcano"), d("solar-system", "Solar system"), d("earth-layers", "Earth's layers"), d("circuit", "Simple circuit"),
    d("lens-rays", "Lens and rays"), d("pendulum", "Pendulum"), d("beaker", "Beaker"), d("microscope", "Microscope"),
    c("cmp_number_line", "Number line"), c("cmp_coordinate_plane", "Graph"), c("cmp_triangle_angles", "Triangle"), c("cmp_free_body_block", "Free-body diagram"),
    c("cmp_bohr_atom", "Bohr atom"), c("cmp_titration", "Titration"), c("cmp_binary_tree", "Binary tree"), c("cmp_flowchart", "Flowchart"),
  ],
  presenter: [
    d("people-talking", "People talking"), d("person-teaching", "At the board"), d("arrow-callout", "Note with arrow"), d("house", "House"), d("star", "Star"),
    d("sun", "Sun"), d("rain-cloud", "Rain cloud"), d("tree", "Tree"), d("mountain", "Mountains"),
    i("person", "Person"), i("people", "People"), i("chart", "Chart"), i("target", "Goal"), i("clock", "Time"), i("globe", "World"), i("book", "Book"),
    i("chat", "Conversation"), i("check", "Done"), i("warning", "Warning"), i("coin", "Money"), i("rocket", "Launch"), i("brain", "Idea"),
  ],
  demo: [
    i("browser", "Browser"), i("phone", "Phone app"), i("computer", "Computer"), i("server", "Server"), i("database", "Database"), i("queue", "Queue"),
    i("chip", "AI model"), i("terminal", "Terminal"), i("lock", "Sign-in"), i("shield", "Security"), i("chart", "Dashboard"), i("mail", "Email"),
    i("card", "Payment"), i("cart", "Cart"), i("search", "Search"), i("file", "File"), i("plug", "Integration"), i("wifi", "Network"), i("bell", "Notification"),
    i("people", "Users"), c("cmp_flowchart", "Flowchart"), d("arrow-callout", "Note with arrow"),
  ],
};

/**
 * The starter sets for what they use Chalkify for (any mix, in that order; before they say, the teaching set). A
 * drawing in two sets is shown once, in the first.
 */
export function starterGroups(kinds: readonly string[] | null | undefined): { kind: Kind; starters: Starter[] }[] {
  const picked = (Object.keys(STARTERS) as Kind[]).filter((k) => kinds?.includes(k));
  const seen = new Set<string>();
  return (picked.length ? picked : (["teacher"] as Kind[])).map((kind) => ({
    kind,
    starters: STARTERS[kind].filter((s) => !seen.has(s.key) && seen.add(s.key)),
  }));
}

export interface Mine { id: string; name: string; aliases: string[]; version: number; preview: string | null; updatedAt: string }
/** tldraw's copy of a selection (editor.getContentFromCurrentPage), as it pastes it back. */
export interface Content { shapes: unknown[]; rootShapeIds: string[]; bindings?: unknown[]; assets?: unknown[]; schema: unknown }

/** An SVG preview as an image source: shown with <img>, so nothing in it can run. */
export const previewSrc = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** A new component id (letters and digits, as the API takes). */
export const newComponentId = (make: () => string = () => crypto.randomUUID()) => `c${make().replace(/[^A-Za-z0-9]/g, "").slice(0, 24)}`;

export class LibraryApi {
  constructor(private readonly owner: string, private readonly f: typeof fetch = (u, i) => fetch(u, i)) {}

  private async json<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await this.f(url, init);
    const body = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw Object.assign(new Error(body.error ?? `library ${res.status}`), { code: body.error ?? "failed", status: res.status });
    return body;
  }

  private write(method: string, body?: unknown): RequestInit {
    return { method, headers: { "content-type": "application/json", "x-chalkify-owner": this.owner }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) };
  }

  async list(): Promise<Mine[]> {
    return (await this.json<{ components: Mine[] }>("/api/components")).components;
  }

  async get(id: string): Promise<Mine & { content: Content }> {
    return this.json(`/api/components/${encodeURIComponent(id)}`);
  }

  async save(id: string, item: { name: string; aliases?: string[]; content: Content; preview?: string }): Promise<{ id: string; version: number }> {
    return this.json(`/api/components/${encodeURIComponent(id)}`, this.write("PUT", item));
  }

  async versions(id: string): Promise<{ version: number; name: string; createdAt: string }[]> {
    return (await this.json<{ versions: { version: number; name: string; createdAt: string }[] }>(`/api/components/${encodeURIComponent(id)}/versions`)).versions;
  }

  async restore(id: string, version: number): Promise<{ id: string; version: number }> {
    return this.json(`/api/components/${encodeURIComponent(id)}/restore`, this.write("POST", { version }));
  }

  async remove(id: string): Promise<void> {
    await this.json(`/api/components/${encodeURIComponent(id)}`, this.write("DELETE"));
  }
}
