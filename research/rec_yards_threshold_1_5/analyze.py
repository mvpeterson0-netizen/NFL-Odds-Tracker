#!/usr/bin/env python3
"""Research: receiving-yards line vs. 2+ receptions, conditional on a 1.5 rec prop."""
from __future__ import annotations
import argparse, csv, json, math, urllib.request
from pathlib import Path
from collections import defaultdict

import numpy as np
import pandas as pd
from scipy.stats import chi2
import statsmodels.api as sm
from patsy import dmatrix
from sklearn.metrics import roc_auc_score, brier_score_loss
from sklearn.linear_model import LogisticRegression
import matplotlib.pyplot as plt

BASE = Path(__file__).resolve().parent
OUT = BASE / "output"
CACHE = BASE / "cache"
BOOK_PRIORITY = ["draftkings", "fanduel", "pinnacle", "betmgm", "williamhill_us",
                 "fanatics", "betrivers", "espnbet", "hardrockbet", "ballybet", "fliff", "novig"]

def read_csv(path):
    return pd.read_csv(path, low_memory=False)

def download_stats(season, supplied=None):
    if supplied:
        return Path(supplied)
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / f"stats_player_week_{season}.csv"
    if not path.exists():
        url = f"https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_{season}.csv"
        print(f"Downloading {url}")
        urllib.request.urlretrieve(url, path)
    return path

def american_implied(price):
    try:
        p = float(price)
        if p == 0 or not np.isfinite(p): return np.nan
        return 100.0/(p+100.0) if p > 0 else -p/(-p+100.0)
    except (TypeError, ValueError):
        return np.nan

def novig(over, under):
    a, b = american_implied(over), american_implied(under)
    return a/(a+b) if np.isfinite(a) and np.isfinite(b) and a+b else np.nan

def normalize_book(book):
    return str(book or "").strip().lower()

def parse_2025_archive(root):
    rows=[]
    folder=root/"data/history_2025/odds"
    for path in sorted(folder.glob("*.json")):
        try: payload=json.loads(path.read_text(encoding="utf-8"))
        except Exception: continue
        gid=payload.get("game_id",path.stem)
        data=payload.get("response",{}).get("data",{})
        books=data.get("bookmakers",[])
        per_player=defaultdict(lambda: defaultdict(dict))
        for book in books:
            bk=normalize_book(book.get("key"))
            for market in book.get("markets",[]):
                key=market.get("key")
                if key not in ("player_receptions","player_reception_yds"): continue
                for outcome in market.get("outcomes",[]):
                    name=outcome.get("description")
                    side=str(outcome.get("name","")).lower()
                    if not name or side not in ("over","under"): continue
                    entry=per_player[(name,bk)][key]
                    entry[side]={"point":outcome.get("point"),"price":outcome.get("price")}
        for (name,bk),markets in per_player.items():
            rec=markets.get("player_receptions",{})
            yds=markets.get("player_reception_yds",{})
            if not rec or not yds: continue
            over=rec.get("over",{}); under=rec.get("under",{})
            if over.get("point") != 1.5 or under.get("point") != 1.5: continue
            yo=yds.get("over",{}); yu=yds.get("under",{})
            if yo.get("point") is None or yu.get("point") is None or yo.get("point") != yu.get("point"): continue
            rows.append({"season":2025,"game_id":gid,"book":bk,"player_name":name,
                         "yards_line":float(yo["point"]),"rec_line":1.5,
                         "rec_over_price":over.get("price"),"rec_under_price":under.get("price"),
                         "capture_utc":payload.get("requested_snapshot","")})
    return pd.DataFrame(rows)

def parse_2026_captures(root):
    path=root/"data/prop_captures.csv"
    if not path.exists(): return pd.DataFrame()
    c=read_csv(path)
    c=c[c["market"].isin(["player_receptions","player_reception_yds"])].copy()
    c["book"]=c["book"].map(normalize_book)
    c["minutes"]=pd.to_numeric(c["minutes_before_kickoff"],errors="coerce")
    c=c[(c["in_window"].astype(str).str.lower()=="yes") & c["minutes"].between(150,210)]
    c["distance"]=abs(c["minutes"]-180)
    # Same player-game-book-capture is used across both markets. Select the capture closest to 3h.
    c=c.sort_values(["distance","captured_utc"],ascending=[True,False])
    c=c.drop_duplicates(["game_id","gsis_id","book","market"],keep="first")
    grp={}
    for (gid,pid,bk),g in c.groupby(["game_id","gsis_id","book"]):
        by={}
        for _,r in g.iterrows():
            by[r["market"]]=r
        if not {"player_receptions","player_reception_yds"}.issubset(by): continue
        rr,yy=by["player_receptions"],by["player_reception_yds"]
        if rr["captured_utc"] != yy["captured_utc"]: continue
        if float(rr["line"]) != 1.5: continue
        grp[(gid,pid,bk)]={"season":2026,"game_id":gid,"player_id":pid,"book":bk,
             "player_name":rr["player_book_name"],"yards_line":float(yy["line"]),"rec_line":1.5,
             "rec_over_price":rr["over_price"],"rec_under_price":rr["under_price"],
             "capture_utc":rr["captured_utc"]}
    return pd.DataFrame(grp.values())

def dedupe_book(df):
    if df.empty: return df
    rank={b:i for i,b in enumerate(BOOK_PRIORITY)}
    df=df.copy()
    df["book_rank"]=df["book"].map(rank).fillna(999)
    # At most one book per player-game; prefer DK, then FD, then best available common book.
    df=df.sort_values(["book_rank","capture_utc"])
    df=df.drop_duplicates(["season","game_id","player_id"],keep="first") if "player_id" in df else df.drop_duplicates(["season","game_id","player_name"],keep="first")
    return df.drop(columns=["book_rank"])

def wilson(k,n,z=1.959963984540054):
    if n==0: return (np.nan,np.nan)
    p=k/n; den=1+z*z/n
    mid=(p+z*z/(2*n))/den
    half=z*math.sqrt(p*(1-p)/n+z*z/(4*n*n))/den
    return mid-half,mid+half

def threshold_table(df):
    out=[]
    for line,g in df.groupby("yards_line"):
        n=len(g); k=int(g["over2"].sum()); lo,hi=wilson(k,n)
        out.append({"receiving_yards_line":line,"n":n,"zero_one_receptions":n-k,
          "zero_one_pct":100*(n-k)/n,"two_plus_receptions":k,"two_plus_pct":100*k/n,
          "avg_receptions":g["receptions"].mean(),"avg_receiving_yards":g["receiving_yards"].mean(),
          "avg_receptions_over_odds":pd.to_numeric(g["rec_over_price"],errors="coerce").mean(),
          "avg_receptions_under_odds":pd.to_numeric(g["rec_under_price"],errors="coerce").mean(),
          "no_vig_2plus_probability":g["market_p"].mean(),"wilson_95_low":lo,"wilson_95_high":hi})
    return pd.DataFrame(out).sort_values("receiving_yards_line")

def fit_models(df):
    x=df["yards_line"].astype(float); y=df["over2"].astype(int)
    X=sm.add_constant(x)
    linear=sm.Logit(y,X).fit(disp=False,cov_type="cluster",cov_kwds={"groups":df["player_id"]})
    # Natural cubic regression spline; compare AIC to linear logistic.
    spline_basis=dmatrix("bs(x, df=4, degree=3, include_intercept=False)",{"x":x},return_type="dataframe")
    spline=sm.Logit(y,sm.add_constant(spline_basis,has_constant="add")).fit(disp=False)
    base_ll=linear.llf; best=None; tests=[]
    for knot in sorted(x.unique()):
        left=int((x<=knot).sum()); right=int((x>knot).sum())
        if left<40 or right<40: continue
        Xk=pd.DataFrame({"const":1.0,"x":x,"hinge":np.maximum(0,x-knot)})
        fit=sm.Logit(y,Xk).fit(disp=False,cov_type="cluster",cov_kwds={"groups":df["player_id"]})
        lr=max(0,2*(fit.llf-base_ll)); p=float(chi2.sf(lr,1))
        p_cluster=float(fit.pvalues["hinge"])
        tests.append({"breakpoint":float(knot),"n_below_or_equal":left,"n_above":right,
                      "lr_stat":lr,"p_value_uncorrected":p,"p_value_cluster_robust":p_cluster,"aic":fit.aic})
        if best is None or fit.aic<best["aic"]: best=tests[-1]
    # Calibration and market-only association, for descriptive diagnostics.
    market=sm.Logit(y,sm.add_constant(df["market_p"])).fit(disp=False,cov_type="cluster",cov_kwds={"groups":df["player_id"]})
    joint=sm.Logit(y,sm.add_constant(df[["market_p","yards_line"]])).fit(disp=False,cov_type="cluster",cov_kwds={"groups":df["player_id"]})
    metrics={"n":len(df),"linear_logit_slope":float(linear.params.iloc[1]),
      "linear_logit_p":float(linear.pvalues.iloc[1]),"linear_aic":float(linear.aic),
      "spline_aic":float(spline.aic),"best_breakpoint":best,
      "market_only_aic":float(market.aic),"market_plus_yards_aic":float(joint.aic),
      "market_probability_coefficient":float(joint.params.iloc[1]),
      "yards_line_incremental_p":float(joint.pvalues.iloc[2]),
      "breakpoint_scan":tests}
    return metrics,linear,spline

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--repo-root",default=".")
    ap.add_argument("--stats-2025")
    ap.add_argument("--stats-2026")
    args=ap.parse_args()
    root=Path(args.repo_root).resolve(); OUT.mkdir(parents=True,exist_ok=True)
    odds25=parse_2025_archive(root)
    captures26=parse_2026_captures(root)
    odds=pd.concat([odds25,captures26],ignore_index=True,sort=False)
    if odds.empty: raise SystemExit("No matched market-line observations were found.")
    # Player ID from the archived market payload is not always available; 2025 name matching is resolved via weekly roster.
    # For 2026 the append-only capture includes GSIS IDs.
    stats=[]
    for season,supplied in [(2025,args.stats_2025),(2026,args.stats_2026)]:
        p=download_stats(season,supplied)
        s=read_csv(p)
        need={"game_id","player_id","receptions","receiving_yards"}
        missing=need-set(s.columns)
        if missing: raise SystemExit(f"{p} missing required nflverse columns: {sorted(missing)}")
        s=s[s["season_type"].isin(["REG","POST"])].copy()
        s["season"]=season
        stats.append(s[["season","game_id","player_id","player_display_name","receptions","receiving_yards"]])
    stats=pd.concat(stats,ignore_index=True)
    # 2026 matches on GSIS ID. 2025 historical book payload has player names; resolve via the weekly stats player names
    # within the same game, with strict normalized-name uniqueness to avoid ambiguous joins.
    stats["name_key"]=stats["player_display_name"].fillna("").str.lower().str.replace(r"[^a-z0-9]","",regex=True)
    odds["name_key"]=odds["player_name"].fillna("").str.lower().str.replace(r"[^a-z0-9]","",regex=True)
    odds["player_id"]=odds.get("player_id",pd.Series(index=odds.index,dtype=object))
    joined=[]
    for (season,gid),g in odds.groupby(["season","game_id"]):
        st=stats[(stats.season==season)&(stats.game_id==gid)]
        by_name=defaultdict(list)
        for _,r in st.iterrows(): by_name[r["name_key"]].append(r)
        for _,r in g.iterrows():
            if pd.notna(r.get("player_id")) and str(r.get("player_id")):
                hit=st[st.player_id.astype(str)==str(r["player_id"])]
            else:
                cand=by_name.get(r["name_key"],[])
                hit=pd.DataFrame(cand)
            if len(hit)!=1: continue
            q=hit.iloc[0]
            if pd.isna(q.receptions) or pd.isna(q.receiving_yards): continue
            joined.append({**r.to_dict(),"player_id":q.player_id,"receptions":float(q.receptions),
                           "receiving_yards":float(q.receiving_yards)})
    df=pd.DataFrame(joined)
    if df.empty: raise SystemExit("No valid matched outcomes. Check season/game/player ID joins.")
    df=dedupe_book(df)
    df["over2"]=(df.receptions>=2).astype(int)
    df["market_p"]=[novig(o,u) for o,u in zip(df.rec_over_price,df.rec_under_price)]
    df=df[df.market_p.notna() & df.yards_line.notna()].copy()
    df.to_csv(OUT/"matched_observations.csv",index=False)
    tab=threshold_table(df); tab.to_csv(OUT/"threshold_table.csv",index=False)
    metrics,linear,spline=fit_models(df)
    # Temporal holdout: 2025 fit, 2026 test. Baseline is the no-vig reception market alone.
    train=df[df.season==2025]; test=df[df.season==2026]
    if len(train)>30 and len(test)>30:
        m0=LogisticRegression().fit(train[["market_p"]],train.over2)
        m1=LogisticRegression().fit(train[["market_p","yards_line"]],train.over2)
        metrics["temporal_holdout_2026"]={"n":len(test),
          "market_only_auc":float(roc_auc_score(test.over2,m0.predict_proba(test[["market_p"]])[:,1])),
          "market_plus_yards_auc":float(roc_auc_score(test.over2,m1.predict_proba(test[["market_p","yards_line"]])[:,1])),
          "market_only_brier":float(brier_score_loss(test.over2,m0.predict_proba(test[["market_p"]])[:,1])),
          "market_plus_yards_brier":float(brier_score_loss(test.over2,m1.predict_proba(test[["market_p","yards_line"]])[:,1]))}
    # Sensitivity summaries.
    metrics["sensitivity"]={}
    for min_n in (20,30):
        keep=set(tab.loc[tab.n>=min_n,"receiving_yards_line"])
        sub=df[df.yards_line.isin(keep)]
        metrics["sensitivity"][f"exact_line_n_ge_{min_n}"]={"n":len(sub),"over2_rate":float(sub.over2.mean()) if len(sub) else None}
    qlo,qhi=df.yards_line.quantile([.01,.99])
    trimmed=df[df.yards_line.between(qlo,qhi)]
    metrics["sensitivity"]["yards_line_1_99_trim"]={"n":len(trimmed),"over2_rate":float(trimmed.over2.mean())}
    (OUT/"model_metrics.json").write_text(json.dumps(metrics,indent=2),encoding="utf-8")
    # Chart 1: empirical line-level probability with Wilson intervals.
    fig,ax=plt.subplots(figsize=(10,6))
    good=tab[tab.n>=10]
    ax.errorbar(good.receiving_yards_line,good.two_plus_pct/100,
       yerr=[(good.two_plus_pct/100-good.wilson_95_low),(good.wilson_95_high-good.two_plus_pct/100)],
       fmt="o",capsize=3,label="Observed 2+ receptions (95% Wilson CI)")
    grid=np.linspace(float(df.yards_line.min()),float(df.yards_line.max()),200)
    sb=dmatrix("bs(x, df=4, degree=3, include_intercept=False)",{"x":grid},return_type="dataframe")
    ax.plot(grid,spline.predict(sm.add_constant(sb,has_constant="add")),label="Continuous spline fit")
    ax.set(xlabel="Receiving-yards prop line",ylabel="Actual probability of 2+ receptions",ylim=(0,1))
    ax.grid(alpha=.25);ax.legend();fig.tight_layout();fig.savefig(OUT/"receiving_yards_vs_actual_probability.png",dpi=180);plt.close(fig)
    # Chart 2: empirical outcome rate vs. mean no-vig probability at each line.
    fig,ax=plt.subplots(figsize=(10,6))
    ax.scatter(tab.no_vig_2plus_probability,tab.two_plus_pct/100,s=np.maximum(20,tab.n*1.5),alpha=.75)
    ax.plot([0,1],[0,1],linestyle="--",label="Perfect calibration")
    ax.set(xlabel="No-vig market probability of 2+ receptions",ylabel="Actual probability of 2+ receptions",xlim=(0,1),ylim=(0,1))
    ax.grid(alpha=.25);ax.legend();fig.tight_layout();fig.savefig(OUT/"actual_vs_market_probability.png",dpi=180);plt.close(fig)
    bp=metrics.get("best_breakpoint")
    report=["# Receiving-yards line vs. 1.5 receptions — results","",
      f"- Matched player-games: **{len(df)}**",
      f"- Seasons: **{', '.join(map(str,sorted(df.season.unique())))}**",
      f"- Overall 2+ reception rate: **{df.over2.mean():.1%}**",
      f"- Linear logistic yards-line slope p-value: **{metrics['linear_logit_p']:.4g}**",
      f"- Linear AIC: **{metrics['linear_aic']:.1f}**; spline AIC: **{metrics['spline_aic']:.1f}**",
      f"- Best exploratory breakpoint: **{bp['breakpoint'] if bp else 'not estimable'}**" ]
    if bp: report += [f"- Breakpoint scan uncorrected p-value: **{bp['p_value_uncorrected']:.4g}** (exploratory; multiple-knot search not corrected)."]
    report += ["","## Interpretation","",
      "A relationship is not automatically predictive or profitable. Use the 2026 temporal holdout metrics, calibration chart, confidence intervals, and bookmaker price comparison before treating a yards line as a decision rule.",
      "The breakpoint scan is exploratory. A statistically significant scan result is not evidence of positive expected value by itself.",
      "","## Data limitations","",
      "- Historical bookmaker player names are resolved only when they map uniquely to a player in the same game’s nflverse stats.",
      "- 2026 includes only captures that land in Stix’s documented pregame window and have both markets at the same book.",
      "- nflverse rows with missing actual stats are excluded; DNPs are not assigned zero.",
      "- Season coverage and the number of observations at individual half-yard lines are shown in the CSV output."]
    (OUT/"report.md").write_text("\n".join(report)+"\n",encoding="utf-8")
    print(f"Completed: {len(df)} matched player-games; outputs in {OUT}")

if __name__=="__main__": main()
