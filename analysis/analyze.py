"""Phase 5 analysis: reads analysis/out/*.csv, writes paper/figures/*.pdf, paper/tables/*.tex and
paper/numbers.tex (one LaTeX macro per number quoted in the text, so no number is typed by hand).
Run from the repo root: .venv/bin/python analysis/analyze.py
"""
import json, pathlib, subprocess

import matplotlib
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from matplotlib.patches import Rectangle

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "analysis/out"
PAPER = ROOT / "paper"
(PAPER / "figures").mkdir(parents=True, exist_ok=True)
(PAPER / "tables").mkdir(parents=True, exist_ok=True)

plt.style.use(ROOT / "paper/paper.mplstyle")
lm = subprocess.run(["kpsewhich", "lmroman10-regular.otf"], capture_output=True, text=True).stdout.strip()
if lm:
    matplotlib.font_manager.fontManager.addfont(lm)
    plt.rcParams["font.serif"] = ["Latin Modern Roman"]

SEASONS = ["winter", "equinox", "summer"]
NAMES = {"winter": "December solstice", "equinox": "March equinox", "summer": "June solstice"}
OCC = 0.5  # headline occupancy

d = pd.read_csv(OUT / "trips.csv")
d["hour"] = d.dep_min // 60
side_ = d.rec_kind == "side"
d["sunny_pct"] = np.where(d.rec_side == "left", d.right_pct, d.left_pct)
d["shady_pct"] = np.where(d.rec_side == "left", d.left_pct, d.right_pct)
d["sunlit"] = d.max_pct >= 5  # the recommender's own "sun matters" threshold
h = d[d.occ == OCC]

N = {}  # macro name -> formatted string


def pct(x, nd=0):
    return f"{100 * x:.{nd}f}"


N["nTrips"] = f"{h.trip_id.nunique():,}"
N["nRoutes"] = str(h.route.nunique())
N["nPatterns"] = str(h.groupby(["route", "pattern"]).ngroups)
N["medDur"] = f"{h.dur_min.median():.0f}"

rows = []
for s in SEASONS:
    g = h[h.date == s]
    lit = g[g.sunlit]
    sd = g[g.rec_kind == "side"]
    r = {
        "Trips with the sun up (%)": 100 * (g.sun_up_frac > 0).mean(),
        "Trips with a seat lit $\\geq$5\\% of the ride (%)": 100 * g.sunlit.mean(),
        "\\quad of which: one side recommended (%)": 100 * (lit.rec_kind == "side").mean(),
        "\\quad of which: either side (%)": 100 * (lit.rec_kind == "either").mean(),
        "Mean seat, all trips (% of ride lit)": g.mean_pct.mean(),
        "Sunny side, mean seat (median %)": sd.sunny_pct.median(),
        "Shady side, mean seat (median %)": sd.shady_pct.median(),
        "Recommended seats (median %)": sd.rec_pct.median(),
        "Gap between sides (median pp)": (sd.sunny_pct - sd.shady_pct).median(),
        "Recommended position is the aisle (%)": 100 * (sd.rec_pos == "aisle").mean(),
        "Naive rule picks the same side (%)": 100 * (sd.heur_side == sd.rec_side).mean(),
        "Trips with a side recommendation ($N$)": len(sd),
    }
    rows.append(pd.Series(r, name=NAMES[s]))
    key = s.capitalize()
    N[f"sunUp{key}"] = pct((g.sun_up_frac > 0).mean())
    N[f"sunlit{key}"] = pct(g.sunlit.mean())
    N[f"side{key}"] = pct((lit.rec_kind == "side").mean())
    N[f"meanSeat{key}"] = f"{g.mean_pct.mean():.0f}"
    N[f"sunny{key}"] = f"{sd.sunny_pct.median():.0f}"
    N[f"shady{key}"] = f"{sd.shady_pct.median():.0f}"
    N[f"rec{key}"] = f"{sd.rec_pct.median():.1f}"
    N[f"gap{key}"] = f"{(sd.sunny_pct - sd.shady_pct).median():.0f}"
    N[f"aisle{key}"] = pct((sd.rec_pos == "aisle").mean())
    N[f"naive{key}"] = pct((sd.heur_side == sd.rec_side).mean())
t1 = pd.concat(rows, axis=1)


def fmt(v, name):
    return f"{v:,.0f}" if "$N$" in name else f"{v:.1f}"


body = "\n".join(
    name.replace("(%)", "(\\%)").replace("(% of", "(\\% of").replace("median %)", "median \\%)") +
    " & " + " & ".join(fmt(v, name) for v in t1.loc[name]) + r" \\" for name in t1.index
)
(PAPER / "tables/T1_seasons.tex").write_text(
    r"\begin{tabular}{l" + "r" * 3 + "}\n\\toprule\n & " + " & ".join(t1.columns) + r" \\" + "\n\\midrule\n"
    + body.replace(r"Trips with a side recommendation", r"\midrule" + "\nTrips with a side recommendation")
    + "\n\\bottomrule\n\\end{tabular}\n"
)

# naive rule: agreement by strength of the sun-side signal (all seasons pooled, headline occupancy)
sd = h[h.rec_kind == "side"].copy()
sd["agree"] = sd.heur_side == sd.rec_side
N["naiveAll"] = pct(sd.agree.mean())
weak = sd[sd.heur_strength <= 0.1]
N["naiveWeak"] = pct(weak.agree.mean())
N["weakShare"] = pct(len(weak) / len(sd))
N["naiveStrong"] = pct(sd[sd.heur_strength > 0.2].agree.mean(), 1)

# occupancy robustness: same trip and date, 0% vs 50%
w = d.pivot_table(index=["route", "pattern", "trip_id", "date"], columns="occ", values="rec_side", aggfunc="first").dropna()
N["occAgree"] = pct((w[0.0] == w[0.5]).mean(), 1)
k = d.pivot_table(index=["route", "pattern", "trip_id", "date"], columns="occ", values="rec_kind", aggfunc="first")
lit0 = k[0.0] != "negligible"
N["eitherEmpty"] = pct((k[0.0][lit0] == "either").mean())
N["eitherFull"] = pct((k[0.5][lit0] == "either").mean())

# season flips: same trip, same clock time, winter vs summer
f = h[h.rec_kind == "side"].pivot_table(index=["route", "pattern", "trip_id"], columns="date", values="rec_side", aggfunc="first")
both = f.dropna(subset=["winter", "summer"])
N["flipSeason"] = pct((both.winter != both.summer).mean())
N["nFlipSeason"] = f"{len(both):,}"

# morning vs afternoon: majority side per pattern-direction
am = h[h.rec_kind == "side"]
am = am.assign(half=np.where(am.hour < 12, "am", "pm"))
g = am.groupby(["route", "pattern", "date", "half"]).rec_side.agg(lambda x: (x == "left").mean()).unstack("half").dropna()
for s in SEASONS:
    gg = g.xs(s, level="date")
    N[f"amPmFlip{s.capitalize()}"] = pct(((gg.am > 0.5) != (gg.pm > 0.5)).mean())

# geometry sensitivity
base = h.set_index(["route", "pattern", "trip_id", "date"])
srows = []
for tag, label in [("top_lo", "Window tops $-$0.15 m"), ("top_hi", "Window tops $+$0.15 m"),
                   ("hp_lo", "Target height $-$0.10 m"), ("hp_hi", "Target height $+$0.10 m")]:
    p = OUT / f"trips_{tag}.csv"
    if not p.exists():
        continue
    v = pd.read_csv(p).set_index(["route", "pattern", "trip_id", "date"])
    j = base.join(v, rsuffix="_v", how="inner")
    both_side = j[(j.rec_kind == "side") & (j.rec_kind_v == "side")]
    row = {"Variant": label}
    for s in SEASONS:
        js = j.xs(s, level="date")
        row[f"{s}_mean"] = js.mean_pct_v.mean()
    row["side"] = 100 * (both_side.rec_side == both_side.rec_side_v).mean()
    row["pos"] = 100 * (both_side.rec_pos == both_side.rec_pos_v).mean()
    srows.append(row)
    N[f"sens{tag.replace('_', '').capitalize()}Side"] = f"{row['side']:.1f}"
    N[f"sens{tag.replace('_', '').capitalize()}Pos"] = f"{row['pos']:.0f}"
    N[f"sens{tag.replace('_', '').capitalize()}Summer"] = f"{row['summer_mean']:.0f}"
if srows:
    N["sensSideMin"], N["sensSideMax"] = f"{min(r['side'] for r in srows):.1f}", f"{max(r['side'] for r in srows):.1f}"
    N["sensPosMin"], N["sensPosMax"] = f"{min(r['pos'] for r in srows):.0f}", f"{max(r['pos'] for r in srows):.0f}"
    base_row = {"Variant": "Baseline geometry", "side": np.nan, "pos": np.nan,
                **{f"{s}_mean": h[h.date == s].mean_pct.mean() for s in SEASONS}}
    lines = []
    for r in [base_row] + srows:
        cells = [f"{r[f'{s}_mean']:.1f}" for s in SEASONS]
        cells += ["--" if np.isnan(r["side"]) else f"{r['side']:.1f}", "--" if np.isnan(r["pos"]) else f"{r['pos']:.1f}"]
        lines.append(r["Variant"] + " & " + " & ".join(cells) + r" \\")
    (PAPER / "tables/T2_sensitivity.tex").write_text(
        "\\begin{tabular}{lrrrrr}\n\\toprule\n"
        " & \\multicolumn{3}{c}{Mean seat, \\% of ride lit} & \\multicolumn{2}{c}{Agreement with baseline (\\%)} \\\\\n"
        "\\cmidrule(lr){2-4}\\cmidrule(lr){5-6}\n"
        " & Dec.\\ solstice & Mar.\\ equinox & June solstice & Side & Window/aisle \\\\\n"
        " & (1) & (2) & (3) & (4) & (5) \\\\\n\\midrule\n" + "\n".join(lines) + "\n\\bottomrule\n\\end{tabular}\n"
    )

mid = h[(h.date == "winter") & h.hour.between(8, 15)].groupby("hour").mean_pct.mean()
N["winterMidMin"], N["winterMidMax"] = f"{mid.min():.0f}", f"{mid.max():.0f}"

# ---------------------------------------------------------------- Figure 1: exposure by departure hour
fig, ax = plt.subplots()
labels = []
for s, ls, mk in zip(SEASONS, ["-", "--", ":"], ["o", "s", "^"]):
    g = h[h.date == s].groupby("hour").mean_pct.mean()
    g = g[(g.index >= 5) & (g.index <= 21)]
    line, = ax.plot(g.index, g.values, ls, marker=mk, ms=3.5, label=NAMES[s])
ax.set_xlabel("Scheduled departure from the first stop (local time, hour)")
ax.set_ylabel("Mean seat, % of ride in direct sun")
ax.set_xticks(range(5, 22, 2))
ax.set_xticklabels([f"{x}:00" for x in range(5, 22, 2)])
ax.set_ylim(0, None)
ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.17), ncol=3)
fig.savefig(PAPER / "figures/F1_by_hour.pdf")
fig.savefig(PAPER / "figures/F1_by_hour.png", dpi=300)
plt.close(fig)

# ---------------------------------------------------------------- Figure 2: average seat map per season
bus = json.loads((ROOT / "web/src/bus/generic40.json").read_text())
seats = pd.read_csv(OUT / "seats.csv")
seats = seats[seats.occ == OCC]
fig, axes = plt.subplots(1, 3, figsize=(5.5, 6.2))
vmax = seats.mean_pct.max()
for ax, s in zip(axes, SEASONS):
    m = seats[seats.date == s].set_index("seat").mean_pct
    W = bus["width"]
    ax.add_patch(Rectangle((0, 0), W, bus["length"], fill=False, lw=0.8, ec="black"))
    for st in bus["seats"]:
        w, l = st.get("w", 0.43), st.get("l", 0.45)
        y = st["d"] if st["side"] == "left" else W - st["d"]  # screen x: bus left on the left
        v = m[st["id"]]
        ax.add_patch(Rectangle((y - w / 2, st["x"] - l / 2), w, l, fc=plt.cm.Greys(0.08 + 0.85 * v / vmax), ec="black", lw=0.4))
        ax.text(y, st["x"], f"{v:.0f}", ha="center", va="center", fontsize=6.5, color="white" if v / vmax > 0.55 else "black")
    ax.set_xlim(-0.1, W + 0.1)
    ax.set_ylim(bus["length"] + 0.7, -0.4)  # front at the top
    ax.set_aspect("equal")
    ax.axis("off")
    ax.text(W / 2, -0.15, "front", ha="center", va="bottom", fontsize=8)
    ax.text(0.05, bus["length"] + 0.25, "left", ha="left", va="top", fontsize=8)
    ax.text(W - 0.05, bus["length"] + 0.25, "right", ha="right", va="top", fontsize=8)
    ax.set_title(f"({'abc'[SEASONS.index(s)]}) {NAMES[s]}", fontsize=9, pad=12)
fig.savefig(PAPER / "figures/F2_seat_maps.pdf")
fig.savefig(PAPER / "figures/F2_seat_maps.png", dpi=300)
plt.close(fig)

(PAPER / "numbers.tex").write_text(
    "% generated by analysis/analyze.py -- do not edit\n"
    + "\n".join(f"\\newcommand{{\\{k}}}{{{v}}}" for k, v in N.items()) + "\n"
)
assert all(k.isalpha() for k in N), [k for k in N if not k.isalpha()]  # LaTeX macro names: letters only
print(json.dumps(N, indent=1))
