// Bus cards: one choice card per direct departure (label + radio, styled with :has(:checked)).
// Seat tips arrive later via setTip() so the list shows immediately.

export interface BusCard {
  key: string;
  route: string;
  headsign: string;
  /** e.g. "3:30 pm · in 7 min" */
  when: string;
  /** e.g. "20 min ride" or "" */
  ride: string;
}

export class BusList {
  readonly el: HTMLElement;
  private status: HTMLElement;
  private group: HTMLFieldSetElement;
  private list: HTMLElement;
  private more: HTMLButtonElement;
  private keys = "";

  constructor(onPick: (key: string) => void, onMore: () => void) {
    this.el = document.createElement("section");
    this.el.className = "buses card";
    this.el.setAttribute("aria-labelledby", "buses-h");
    this.el.innerHTML = `
      <h2 id="buses-h">Buses</h2>
      <p class="bus-status" role="status"></p>
      <fieldset class="bus-group" hidden>
        <legend class="vh">Choose a bus</legend>
        <div class="bus-list"></div>
      </fieldset>
      <button type="button" class="more" hidden>Later buses</button>`;
    this.status = this.el.querySelector(".bus-status")!;
    this.group = this.el.querySelector(".bus-group")!;
    this.list = this.el.querySelector(".bus-list")!;
    this.more = this.el.querySelector(".more")!;
    this.list.addEventListener("change", (e) => {
      const t = e.target as HTMLInputElement;
      if (t.name === "bus" && t.checked) onPick(t.value);
    });
    this.more.addEventListener("click", onMore);
  }

  render(status: string, cards: BusCard[], selected: string | null, hasMore: boolean): void {
    if (this.status.textContent !== status) this.status.textContent = status;
    const keys = cards.map((c) => c.key + c.when + c.ride).join("|");
    if (keys !== this.keys) {
      this.keys = keys;
      this.list.replaceChildren(
        ...cards.map((c) => {
          const label = document.createElement("label");
          label.className = "bus-card";
          label.dataset.key = c.key;
          label.innerHTML = `
            <input type="radio" name="bus">
            <span class="badge" aria-label="Route ${esc(c.route)}">${esc(c.route)}</span>
            <span class="bc-head"><span class="vh">to </span>${esc(c.headsign)}</span>
            <span class="bc-when">${esc(c.when)}${c.ride ? ` · ${esc(c.ride)}` : ""}</span>
            <span class="bc-tip" aria-live="off">Working out seats…</span>`;
          label.querySelector("input")!.value = c.key;
          return label;
        }),
      );
    }
    for (const r of this.list.querySelectorAll<HTMLInputElement>("input[name=bus]")) r.checked = r.value === selected;
    this.group.hidden = cards.length === 0;
    this.more.hidden = !hasMore;
  }

  setTip(key: string, tip: string, kind: string): void {
    const card = [...this.list.querySelectorAll<HTMLElement>(".bus-card")].find((c) => c.dataset.key === key);
    const el = card?.querySelector<HTMLElement>(".bc-tip");
    if (el && el.textContent !== tip) {
      el.textContent = tip;
      el.dataset.kind = kind;
    }
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}
