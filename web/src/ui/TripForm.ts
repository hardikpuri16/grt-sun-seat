// Stop-first trip form: From, optional To, When, route filter chips, and options.
// Built once; update() changes values and option lists in place so focus and typing are never lost.

import { Combobox } from "./Combobox";
import type { PlaceOption } from "./find";

export interface RouteChip {
  id: string;
  label: string;
  title: string;
}

export interface TripFormModel {
  fromText: string;
  toText: string;
  /** Problems with what was typed (shown under the field), or "". */
  fromHint: string;
  toHint: string;
  mode: "now" | "at";
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  dateMin: string;
  dateMax: string;
  chips: RouteChip[];
  selectedRoutes: Set<string>;
  occ: number;
  scale: "buckets" | "continuous";
}

export type TripFormEvent =
  | { kind: "from"; text: string }
  | { kind: "to"; text: string }
  | { kind: "when"; mode: "now" | "at"; date: string; time: string }
  | { kind: "routes"; selected: string[] }
  | { kind: "occ"; value: number }
  | { kind: "scale"; value: "buckets" | "continuous" };

export class TripForm {
  readonly el: HTMLElement;
  private from: HTMLInputElement;
  private to: HTMLInputElement;
  private fromHint: HTMLElement;
  private toHint: HTMLElement;
  private modeRadios: HTMLInputElement[];
  private date: HTMLInputElement;
  private time: HTMLInputElement;
  private atBox: HTMLElement;
  private chips: HTMLFieldSetElement;
  private chipBox: HTMLElement;
  private occ: HTMLInputElement;
  private occOut: HTMLOutputElement;
  private scale: HTMLInputElement[];
  private chipKey = "";
  private combos: Combobox[];

  constructor(emit: (e: TripFormEvent) => void, suggest: (field: "from" | "to", query: string) => PlaceOption[]) {
    this.el = document.createElement("search");
    this.el.innerHTML = `
      <form class="trip card" aria-labelledby="trip-h" novalidate>
        <h2 id="trip-h" class="vh">Your ride</h2>
        <div class="field">
          <label for="from">From</label>
          <input id="from" name="from" type="text" autocapitalize="words"
            spellcheck="false" enterkeyhint="next" placeholder="Stop name or number" aria-describedby="from-hint">
          <p id="from-hint" class="field-hint"></p>
        </div>
        <div class="field">
          <label for="to">To <span class="opt">(optional)</span></label>
          <input id="to" name="to" type="text" autocapitalize="words"
            spellcheck="false" enterkeyhint="done" placeholder="Where you get off" aria-describedby="to-hint">
          <p id="to-hint" class="field-hint"></p>
        </div>
        <fieldset class="when">
          <legend>When</legend>
          <div class="seg">
            <label><input type="radio" name="when" value="now"> Leave now</label>
            <label><input type="radio" name="when" value="at"> Pick a time</label>
          </div>
          <div class="at" hidden>
            <label><span class="vh">Date</span><input type="date" name="date"></label>
            <label><span class="vh">Time</span><input type="time" name="time" step="60"></label>
          </div>
        </fieldset>
        <fieldset class="routes" hidden>
          <legend>Routes at this stop</legend>
          <div class="chips"></div>
        </fieldset>
        <details class="options">
          <summary>Options</summary>
          <div class="options-body">
            <label class="occ"><span>How full is the bus? <output name="occOut" for="occ"></output></span>
              <input id="occ" type="range" name="occ" min="0" max="100" step="5"></label>
            <fieldset class="scale">
              <legend>Seat colours</legend>
              <label><input type="radio" name="scale" value="buckets"> Low / medium / high</label>
              <label><input type="radio" name="scale" value="continuous"> Continuous</label>
            </fieldset>
          </div>
        </details>
      </form>`;
    const q = <T extends Element>(s: string) => this.el.querySelector<T>(s)!;
    this.from = q("#from");
    this.to = q("#to");
    this.fromHint = q("#from-hint");
    this.toHint = q("#to-hint");
    this.modeRadios = [...this.el.querySelectorAll<HTMLInputElement>("input[name=when]")];
    this.date = q("input[name=date]");
    this.time = q("input[name=time]");
    this.atBox = q(".at");
    this.chips = q("fieldset.routes");
    this.chipBox = q(".chips");
    this.occ = q("#occ");
    this.occOut = q("output[name=occOut]");
    this.scale = [...this.el.querySelectorAll<HTMLInputElement>("input[name=scale]")];

    const form = q<HTMLFormElement>("form");
    form.addEventListener("submit", (e) => e.preventDefault());
    // input: live updates; blur: re-render so hints held back while typing can show; choosing a suggestion
    // sets the value without an input event, so it emits too
    this.combos = [
      new Combobox(this.from, (t) => suggest("from", t), (v) => emit({ kind: "from", text: v })),
      new Combobox(this.to, (t) => suggest("to", t), (v) => emit({ kind: "to", text: v })),
    ];
    for (const ev of ["input", "blur"]) {
      this.from.addEventListener(ev, () => emit({ kind: "from", text: this.from.value }));
      this.to.addEventListener(ev, () => emit({ kind: "to", text: this.to.value }));
    }
    const when = () => {
      const mode = this.modeRadios.find((r) => r.checked)?.value === "at" ? "at" : "now";
      this.atBox.hidden = mode !== "at";
      emit({ kind: "when", mode, date: this.date.value, time: this.time.value });
    };
    for (const r of this.modeRadios) r.addEventListener("change", when);
    this.date.addEventListener("change", () => this.date.value && when());
    this.time.addEventListener("change", () => this.time.value && when());
    this.chipBox.addEventListener("change", () => {
      const selected = [...this.chipBox.querySelectorAll<HTMLInputElement>("input:checked")].map((c) => c.value);
      emit({ kind: "routes", selected });
    });
    this.occ.addEventListener("input", () => {
      this.occOut.value = `${this.occ.value}%`;
      emit({ kind: "occ", value: Number(this.occ.value) });
    });
    for (const r of this.scale)
      r.addEventListener("change", () => r.checked && emit({ kind: "scale", value: r.value === "continuous" ? "continuous" : "buckets" }));
  }

  update(m: TripFormModel): void {
    for (const c of this.combos) c.resync();
    if (document.activeElement !== this.from && this.from.value !== m.fromText) this.from.value = m.fromText;
    if (document.activeElement !== this.to && this.to.value !== m.toText) this.to.value = m.toText;
    this.setHint(this.from, this.fromHint, m.fromHint);
    this.setHint(this.to, this.toHint, m.toHint);

    for (const r of this.modeRadios) r.checked = r.value === m.mode;
    this.atBox.hidden = m.mode !== "at";
    this.date.min = m.dateMin;
    this.date.max = m.dateMax;
    if (this.date.value !== m.date) this.date.value = m.date;
    if (this.time.value !== m.time) this.time.value = m.time;

    const chipKey = m.chips.map((c) => c.id).join(",");
    if (chipKey !== this.chipKey) {
      this.chipKey = chipKey;
      this.chipBox.replaceChildren(
        ...m.chips.map((c) => {
          const label = document.createElement("label");
          label.className = "chip";
          label.title = c.title;
          const box = document.createElement("input");
          box.type = "checkbox";
          box.value = c.id;
          label.append(box, c.label);
          return label;
        }),
      );
    }
    for (const box of this.chipBox.querySelectorAll<HTMLInputElement>("input")) box.checked = m.selectedRoutes.has(box.value);
    this.chips.hidden = m.chips.length === 0;

    if (this.occ.value !== String(m.occ)) this.occ.value = String(m.occ);
    this.occOut.value = `${m.occ}%`;
    for (const r of this.scale) r.checked = r.value === m.scale;
  }

  private setHint(input: HTMLInputElement, el: HTMLElement, text: string): void {
    // don't nag mid-word: hold "choose from the list" back until the field loses focus
    if (document.activeElement === input && text.startsWith("Choose")) text = "";
    el.textContent = text;
    input.setAttribute("aria-invalid", text ? "true" : "false");
  }
}
