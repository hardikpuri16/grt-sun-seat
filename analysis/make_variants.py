"""Write perturbed copies of generic40.json for the geometry sensitivity runs (estimated values only)."""
import copy, json, pathlib

root = pathlib.Path(__file__).resolve().parent
base = json.loads((root.parent / "web/src/bus/generic40.json").read_text())
out = root / "variants"
out.mkdir(exist_ok=True)


def variant(name, top=0.0, hp=0.0):
    b = copy.deepcopy(base)
    for segs in b["side_glazing"].values():
        for g in segs:
            if g.get("kind", "window") == "window":
                g["top_z"] = round(g["top_z"] + top, 3)
    for s in b["seats"]:
        s["h_p"] = round(s["h_p"] + hp, 3)
    (out / f"{name}.json").write_text(json.dumps(b))


variant("top_lo", top=-0.15)  # window tops 1.75 m instead of 1.90 m
variant("top_hi", top=+0.15)  # 2.05 m (still below the 2.36 m ceiling)
variant("hp_lo", hp=-0.10)  # shorter seated rider
variant("hp_hi", hp=+0.10)  # taller seated rider
