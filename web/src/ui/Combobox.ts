// Accessible autocomplete for stop names (ARIA 1.2 combobox + listbox). Replaces <datalist>, whose native
// popup can't be positioned or styled: this list is anchored in a position:relative wrapper directly under
// its input, so it always opens in the right place.

import type { PlaceOption } from "./find";

let uid = 0;

export class Combobox {
  readonly wrap: HTMLElement;
  private list: HTMLUListElement;
  private options: PlaceOption[] = [];
  private active = -1;

  constructor(
    readonly input: HTMLInputElement,
    private suggest: (query: string) => PlaceOption[],
    private onChoose: (value: string) => void,
  ) {
    const id = `cb${++uid}`;
    this.wrap = document.createElement("div");
    this.wrap.className = "combo";
    input.replaceWith(this.wrap);
    this.list = document.createElement("ul");
    this.list.id = `${id}-list`;
    this.list.className = "combo-list";
    this.list.setAttribute("role", "listbox");
    this.list.setAttribute("aria-label", "Matching stops");
    this.list.hidden = true;
    this.wrap.append(input, this.list);

    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("aria-controls", this.list.id);
    input.autocomplete = "off";

    input.addEventListener("input", () => this.refresh());
    input.addEventListener("focus", () => this.input.value && this.refresh());
    input.addEventListener("blur", () => this.close());
    input.addEventListener("keydown", (e) => this.key(e));
    // keep focus in the input while clicking an option
    this.list.addEventListener("pointerdown", (e) => e.preventDefault());
    this.list.addEventListener("click", (e) => {
      const li = (e.target as Element).closest<HTMLElement>("[role=option]");
      if (li) this.choose(Number(li.dataset.i));
    });
  }

  /** Re-run suggestions after the data behind them changed (e.g. routes finished loading), if the user is
   *  in this field. Leaves the list alone when the options are unchanged, so a highlighted option stays. */
  resync(): void {
    if (document.activeElement !== this.input || !this.input.value) return;
    const next = this.suggest(this.input.value);
    const same = next.length === this.options.length && next.every((o, i) => o.value === this.options[i]!.value);
    if (!same) this.refresh();
  }

  private refresh(): void {
    this.options = this.suggest(this.input.value);
    // keep the list closed when the text already is exactly the only match
    const exact = this.options.length === 1 && this.options[0]!.value === this.input.value;
    this.active = -1;
    this.render(this.options.length > 0 && !exact);
  }

  private render(open: boolean): void {
    const q = this.input.value;
    this.list.replaceChildren(
      ...this.options.map((o, i) => {
        const li = document.createElement("li");
        li.id = `${this.list.id}-${i}`;
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", String(i === this.active));
        li.dataset.i = String(i);
        li.innerHTML = `<span class="o-label">${highlight(o.label, q)}</span><span class="o-detail">${esc(o.detail)}</span>`;
        return li;
      }),
    );
    this.list.hidden = !open;
    this.input.setAttribute("aria-expanded", String(open));
    this.syncActive();
  }

  private syncActive(): void {
    const items = this.list.children;
    for (let i = 0; i < items.length; i++) items[i]!.setAttribute("aria-selected", String(i === this.active));
    const cur = items[this.active] as HTMLElement | undefined;
    if (cur) {
      this.input.setAttribute("aria-activedescendant", cur.id);
      cur.scrollIntoView({ block: "nearest" });
    } else this.input.removeAttribute("aria-activedescendant");
  }

  private key(e: KeyboardEvent): void {
    const open = !this.list.hidden;
    const n = this.options.length;
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp": {
        e.preventDefault();
        if (!open) {
          this.refresh();
          if (this.list.hidden) return;
        }
        const step = e.key === "ArrowDown" ? 1 : -1;
        this.active = this.active < 0 ? (step > 0 ? 0 : n - 1) : (this.active + step + n) % n;
        this.syncActive();
        break;
      }
      case "Enter":
        if (open && this.active >= 0) {
          e.preventDefault();
          this.choose(this.active);
        } else if (open && n > 0) {
          e.preventDefault();
          this.choose(0);
        }
        break;
      case "Escape":
        if (open) {
          e.preventDefault();
          this.close();
        }
        break;
    }
  }

  private choose(i: number): void {
    const o = this.options[i];
    if (!o) return;
    this.input.value = o.value;
    this.close();
    this.onChoose(o.value);
  }

  close(): void {
    this.list.hidden = true;
    this.active = -1;
    this.input.setAttribute("aria-expanded", "false");
    this.input.removeAttribute("aria-activedescendant");
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/** Wrap each query word's matches in <mark>, escaping everything else. */
export function highlight(label: string, query: string): string {
  const words = query.toLocaleLowerCase("en-CA").replace(/^#/, "").split(/\s+/).filter(Boolean);
  const lower = label.toLocaleLowerCase("en-CA");
  const hit = new Array<boolean>(label.length).fill(false);
  for (const w of words) {
    for (let at = lower.indexOf(w); at >= 0; at = lower.indexOf(w, at + 1)) hit.fill(true, at, at + w.length);
  }
  let out = "";
  let open = false;
  for (let i = 0; i < label.length; i++) {
    if (hit[i] !== open) {
      out += hit[i] ? "<mark>" : "</mark>";
      open = hit[i]!;
    }
    out += esc(label[i]!);
  }
  return open ? out + "</mark>" : out;
}
