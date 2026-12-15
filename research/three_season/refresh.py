"""Re-run the three-season research and write the ledger, without touching the committed 2026-11-22 ledger.

    python -m research.three_season.refresh [--max-wk26 N] [--seed 0|1] [--out DIR]

Steps: download the nflverse files into a cache -> data.py (pickle) -> rules.py (ledger csv) -> compare with out/ledger.csv.
Needs numpy and network access to github.com/nflverse. Inputs from the repo: data/history_graded/props_2024.csv and
props_2025.csv, and site/data/data.json (2026 graded lines). SEED2223=1 seeds career catches from 2022-23 play-by-play;
which setting the 11-22 run used is not recorded, so the comparison can be run with either.
Written by PR2a (2026-12-02). Not run end to end where it was written (no nflverse access there)."""
from __future__ import annotations

import argparse, csv, os, subprocess, sys, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASE = "https://github.com/nflverse/nflverse-data/releases/download"


def files(cache: Path, seed: Path):
    f = {cache / "games.csv": "schedules/games.csv"}
    for s in (2023, 2024, 2025, 2026):
        f[cache / f"snaps_{s}.csv"] = f"snap_counts/snap_counts_{s}.csv"
    for s in (2024, 2025, 2026):
        f[cache / f"roster_{s}.csv"] = f"weekly_rosters/roster_weekly_{s}.csv"
        f[cache / f"stats_{s}.csv"] = f"stats_player/stats_player_week_{s}.csv"
        f[cache / f"pbp_{s}.csv.gz"] = f"pbp/play_by_play_{s}.csv.gz"
    for s in (2022, 2023):
        f[seed / f"pbp_{s}.csv.gz"] = f"pbp/play_by_play_{s}.csv.gz"
    f[cache / "stats_2023.csv"] = "stats_player/stats_player_week_2023.csv"   # YAC-LD: yards-after-catch average since 2023
    return f


def fetch(dest: Path, rel: str):
    if dest.exists() and dest.stat().st_size > 0:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    tag = rel.split("/")[0]   # release tag = folder name (schedules, snap_counts, weekly_rosters, stats_player, pbp)
    url = f"{BASE}/{tag}/{rel.split('/')[1]}"
    print("fetch", url, flush=True)
    urllib.request.urlretrieve(url, dest)


def num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def compare(new: Path, old: Path, out: Path, label: str):
    N = {r["id"]: r for r in csv.DictReader(open(new))}
    O = {r["id"]: r for r in csv.DictReader(open(old))}
    same = diff = missing = 0
    lines = []
    for i, o in O.items():
        n = N.get(i)
        if n is None:
            missing += 1; lines.append(f"{i}: missing in new run"); continue
        ok = n["bets"] == o["bets"] and all(abs((num(n[k]) or 0) - (num(o[k]) or 0)) <= 0.05 for k in ("roi", "units"))
        if ok:
            same += 1
        else:
            diff += 1; lines.append(f"{i}: bets {o['bets']} -> {n['bets']}, roi {o['roi']} -> {n['roi']}, p1 {o['p1']} -> {n['p1']}")
    # diagnostics (added in PR2a-fix): where do the differences sit?
    import collections
    dbet = collections.Counter()
    seas = collections.Counter()
    for i, o in O.items():
        n = N.get(i)
        if n is None:
            continue
        try:
            dbet[int(n["bets"]) - int(o["bets"])] += 1
        except ValueError:
            pass
        for k in ("rec2024", "rec2025", "rec2026"):
            if n[k] != o[k]:
                seas[k] += 1
    diag = [f"bet-count change (new - old) across rules, most common: {dbet.most_common(8)}",
            f"rules whose season record differs: {dict(seas)} of {len(O)}"]
    for x in diag:
        print("DIAG", x)
    head = f"## {label}\n{len(O)} rules in the committed ledger: {same} reproduced (same bets, ROI and units within 0.05), {diff} differ, {missing} missing.\n"
    head += "\n".join(f"- {x}" for x in diag) + "\n"
    out.write_text(head + "\n".join(f"- {x}" for x in lines[:80]) + "\n")
    print(head)
    return same, diff, missing


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-wk26", type=int, default=0, help="stop 2026 at this week (11 reproduces the 2026-11-22 run)")
    ap.add_argument("--seed", default="1", choices=["0", "1"])
    ap.add_argument("--latest", action="store_true", help="also write out/ledger_latest.csv and out/ledger_latest_meta.json (what the Signal tests page reads)")
    ap.add_argument("--cache", default="/tmp/nfl_cache")
    ap.add_argument("--datajson", default="", help="2026 graded lines (default site/data/data.json); give an older copy to check a past run")
    ap.add_argument("--out", default=str(ROOT / "research" / "three_season" / "out"))
    a = ap.parse_args()
    cache, seed, out = Path(a.cache), Path(os.environ.get("SEED_DIR", "/tmp/nflverse_2223")), Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    for dest, rel in files(cache, seed).items():
        fetch(dest, rel)
    env = dict(os.environ, SEED2223=a.seed, SEED_DIR=str(seed), MAX_WK26=str(a.max_wk26))
    for mod, args in (("research.three_season.data", [str(cache)] + ([a.datajson] if a.datajson else [])), ("research.three_season.rules", [])):
        subprocess.run([sys.executable, "-m", mod, *args], cwd=ROOT, env=env, check=True)
    tag = f"seed{a.seed}" + (f"_wk{a.max_wk26}" if a.max_wk26 else "")
    if a.datajson:
        tag += "_" + Path(a.datajson).stem
    dst = out / f"ledger_refresh_{tag}.csv"
    dst.write_bytes(Path("/tmp/three_season_rules.csv").read_bytes())
    print("wrote", dst)
    if a.latest:
        import datetime, json, pickle
        d = pickle.load(open("/tmp/three_season.pkl", "rb"))
        wk = max((g["wk"] for g in d["games"].values() if g["season"] == 2026), default=None)
        (out / "ledger_latest.csv").write_bytes(dst.read_bytes())
        meta = {"run_date": datetime.date.today().isoformat(), "through_wk26": wk, "seed": a.seed, "props": len(d["props"]), "games": len(d["games"])}
        (out / "ledger_latest_meta.json").write_text(json.dumps(meta) + "\n")
        print("wrote ledger_latest.csv", meta)
    old = ROOT / "research" / "three_season" / "out" / "ledger.csv"
    if old.exists():
        compare(dst, old, out / f"refresh_check_{tag}.md", f"Run {tag} vs committed ledger.csv")


if __name__ == "__main__":
    main()
