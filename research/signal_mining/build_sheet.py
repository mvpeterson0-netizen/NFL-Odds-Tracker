"""Chat 3 review pack: the sortable workbook and phone page from review.json and verify_top.json.

    python -m research.signal_mining.build_sheet      # writes /tmp/out/
"""
import json
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from research.signal_mining.build import OUT

R = json.load(open(OUT / "review.json"))
V = json.load(open(OUT / "verify_top.json"))

# Hand-written for the 25 re-checked rules. Guesses, not tested.
HAND = {
    "S5T001": "A team with the clearly better passing outlook, coming off a big home win, may keep its passing game productive.",
    "S1T001": "Strong wind makes passing harder.",
    "S1M001": "A stingy pass defense may also hold down running backs' catches and yards.",
    "S5M001": "A fringe receiver on a heavy road underdog, just shut out, may still be priced as if involved.",
    "S1T002": "none I can see",
    "S4M001": "Lines for veteran names may be set on reputation.",
    "S5T004": "A low game total may pull lines down more than a weak opposing defense warrants.",
    "S2T001": "none I can see",
    "S3T001": "Growing playing time against a weak pass defense, with lines possibly shaded down for cold.",
    "S2M001": "A one-game jump in target share may be chased into the line just as a tough pass defense arrives.",
    "S4T001": "A low total and wind may push receiver lines lower than needed.",
    "S4T002": "A No. 2 on a high-volume passing team may be priced on volume a low-scoring game will not give.",
    "S2T002": "A back's bump from a missing top receiver may be overpriced.",
    "S2M002": "The top receiver on a high-scoring offense may be underpriced.",
    "S4T003": "A downfield receiver on a rested big favorite can clear a line in one or two plays.",
    "S5T006": "none I can see",
    "S5T007": "A line cut after a bad miss may have gone too far.",
    "S1T004": "Lines for returning backs may be set low out of caution.",
    "S2T003": "A line raised well above recent levels may be too high (nothing for the neutral-site part).",
    "S3T002": "With the top target out and the weaker passing outlook, fill-in receivers' lines may be too high.",
    "S4M002": "none I can see",
    "S3T003": "A shrinking role the line has not fully caught up with.",
    "S2M003": "A starting tight end whose line was cut sharply may be underpriced.",
    "S5M002": "Rising snaps may push up a short-area receiver's line faster than his targets grow.",
    "S3T005": "none I can see",
}
# Template phrases: (condition, side) with a plausible direction. Anything not listed has no phrase.
U, O = "Under", "Over"
WHY = {}


def why(side, text, *ids):
    for i in ids:
        WHY[i, side] = text


why(U, "wind makes passing and catching harder", "wind10", "wind15")
why(O, "a high-scoring game gives more chances", "tot_gt50", "tot_gt47", "imp_ge26", "imp_ge24", "tm_ps_hi")
why(U, "a low-scoring game gives fewer chances", "tot_lt41", "tot_lt38", "imp_le20", "imp_le17", "tm_ps_lo")
why(U, "a tough defense in this area", "def_tough", "pd_tough", "rd_tough")
why(O, "a weak defense in this area", "def_soft", "pd_soft", "rd_soft", "opp_pa_hi")
why(O, "growing usage may not be in the line yet", "snap_up", "tsh_up")
why(U, "shrinking usage may not be in the line yet", "snap_dn", "snap_drop", "tsh_dn", "snap_lo", "tsh_lo", "zero5", "zero1", "tgt_2")
why(O, "a heavy role may be underpriced", "tsh_hi", "wopr_hi", "tgt_10", "slot1", "rank1", "snap_hi")
why(U, "a raised line may be chasing recent results", "lm_up10", "lm_up20", "lm3_up15", "vs_avg_hi", "vs_l3_above", "over2", "over3", "last_2x", "lp_beat50")
why(O, "a cut line may have gone too far", "lm_dn10", "lm_dn20", "lm3_dn15", "vs_avg_lo", "vs_l3_below", "under2", "under3", "lp_miss50", "last_half")
why(O, "the QB outlook supports receiving volume", "qb_hi", "qbgap_own30")
why(U, "a weak or unsettled QB limits receiving", "qb_lo", "qb_new", "qb_green", "qb_dn15")
why(O, "a missing teammate frees up work", "mate_top_gone", "mate_any_gone", "mate_rb_gone")
why(U, "caution after missed games", "back1", "back3")
why(U, "a short week limits preparation and recovery", "rest_short")
why(U, "an older player may be priced on past seasons", "age_ge30")


def reason(r):
    if r["id"] in HAND:
        return HAND[r["id"]], "hand-written"
    seen = []
    for f in r["rule"].split(" & "):
        t = WHY.get((f, r["side"]))
        if t and t not in seen:
            seen.append(t)
    if not seen:
        return "none I can see", "template"
    s = "; ".join(seen[:2])
    return s[0].upper() + s[1:] + ".", "template"


for r in R:
    r["reason"], r["reason_basis"] = reason(r)
    v = V.get(r["id"])
    r["recheck"] = "" if not v else "exact match" if v["status"] == "exact" else f"close: raw files give {v['wins']}-{v['losses']}, ROI {v['roi']}%"

# (key, header, width, kind)
COLS = [("rank", "Rank", 6, "i"), ("id", "ID", 9, "t"), ("tier", "Tier", 6, "t"), ("group", "Group", 7, "i"), ("group_size", "In group", 8, "i"),
        ("market_and_pos", "Market and position", 20, "t"), ("side", "Side", 7, "t"), ("conditions", "Conditions (all must be true)", 62, "t"),
        ("reason", "Possible reason (untested)", 58, "t"), ("bets", "Bets", 6, "i"), ("games", "Games", 7, "i"), ("wins", "W", 5, "i"),
        ("losses", "L", 5, "i"), ("win_pct", "Win %", 7, "p"), ("roi", "ROI", 8, "p"), ("excess_roi", "Excess ROI", 10, "p"),
        ("roi_lo", "ROI low (95%, weeks)", 12, "p"), ("roi_hi", "ROI high (95%, weeks)", 12, "p"), ("roi_10c_worse", "ROI at 10c worse", 10, "p"),
        ("p_shuffle", "Shuffle beat it (share)", 11, "p"), ("z", "z", 6, "f"),
        *[(k, h, w, t) for y in (2023, 2024, 2025, 2026) for k, h, w, t in ((f"n{y}", f"{y} bets", 9, "i"), (f"roi{y}", f"{y} ROI", 9, "p"))],
        ("positive_every_season", "Positive every season (15+)", 12, "b"), ("cutoffs_stable", "Nearby cut-offs stable", 12, "t"),
        ("cutoffs_held", "Cut-offs held", 14, "t"), ("cutoffs_detail", "Nearby cut-off results (ROI, bets; x = failed)", 50, "t"),
        ("weakest_factor_pts", "Weakest factor adds (excess pts)", 13, "f"), ("factor_adds_excess_pts", "What each factor adds (excess pts)", 60, "t"),
        ("signal_overlap_any", "Bets also in any existing signal", 13, "p"), ("top_signal", "Most-overlapping signal", 14, "t"),
        ("top_signal_share", "Share in that signal", 10, "p"), ("most_bets_one_game", "Most bets in one game", 9, "i"),
        ("hindsight", "Uses hindsight input", 9, "b"), ("group_lead", "Group lead", 10, "t"), ("reason_basis", "Reason written", 12, "t"),
        ("recheck", "Second-script re-check", 30, "t"), ("rule", "Rule (factor IDs)", 45, "t")]
HEAD, FONT = PatternFill("solid", fgColor="1F3A5F"), "Arial"


def cell(r, k, kind):
    v = r.get(k, "")
    if v == "":
        return None
    if kind == "p":
        return v if k == "p_shuffle" else v / 100
    if kind == "b":
        return "yes" if v else "no"
    return v


def sheet(wb, title, data):
    ws = wb.create_sheet(title)
    ws.append([c[1] for c in COLS])
    for r in data:
        ws.append([cell(r, k, t) for k, _, _, t in COLS])
    for j, (k, h, w, t) in enumerate(COLS, 1):
        L = get_column_letter(j)
        ws.column_dimensions[L].width = w
        c = ws.cell(1, j)
        c.font, c.fill, c.alignment = Font(name=FONT, bold=True, color="FFFFFF"), HEAD, Alignment(wrap_text=True, vertical="top")
        for x in ws[L][1:]:
            x.font = Font(name=FONT, size=10)
            if t in "pf":
                x.number_format = "0.0%" if t == "p" else "0.00"
    ws.freeze_panes = "C2"
    ws.auto_filter.ref = ws.dimensions


leads = [r for r in R if r["id"] == r["group_lead"]]
n = lambda t: sum(r["tier"] == t for r in R)
NOTES = [
    ("Signal mining review pack, 2026-12-14", ""),
    ("Data", "27,365 graded props, 2023 to 2026 week 14. All figures computed by script, in-sample. Nothing here is a forward result."),
    ("Read this first", "No rule beat the shuffled search (no Tier A). Rules found on earlier seasons earned about -6% to +3% excess ROI in the next one."),
    ("Tier A (0 rules)", "Beat the 95% line of the best shuffled results."),
    (f"Tier B ({n('B'):,} rules)", "60+ bets, 30+ games, 2+ seasons; ROI above 0 in every season with 15+ bets; every testable nearby cut-off keeps ROI above 0 and half the excess. In-sample, so it is a filter, not proof."),
    (f"Thin ({n('Thin'):,} rules)", "Under 60 bets, 30 games or 2 seasons."),
    (f"Other ({n('Other'):,} rules)", "Meets the minimums but fails a Tier B test."),
    ("Groups", f"{len(leads):,}. Same side and shared bets are at least half of BOTH rules (against the group's best-ranked rule)."),
    ("Rank", "Lowest 'shuffle beat it' first, then z. Sort any column with its header arrow."),
    ("Excess ROI", "Profit above betting the same side on every prop of that season, position and market."),
    ("Interval", "Weeks resampled 10,000 times. It ignores that the rule was picked from 171 million, so it is far too favorable."),
    ("Shuffle beat it", "Share of 200 shuffled searches whose BEST rule of the same size scored as high or higher."),
    ("Hindsight", "Spread and total are closing-type numbers; wind and temperature were recorded after the game."),
    ("Signal overlap", "34 Signal check signals plus WX-W, same prop and side, including their forward-week bets. WX-R (rain) has no history."),
    ("Reasons", "Guesses, hand-written for the 25 re-checked rules and built from a phrase list for the rest. They do not affect rank."),
    ("Re-check", "The 25 best-ranked groups were rebuilt from raw odds, captures, nflverse and play-by-play: 22 exact, 3 short by 1-2 bets (my second script could not match two same-named players)."),
]
wb = Workbook()
ws = wb.active
ws.title = "Read me"
for a, b in NOTES:
    ws.append([a, b])
for row in ws.iter_rows():
    for c in row:
        c.font, c.alignment = Font(name=FONT, bold=c.column == 1), Alignment(wrap_text=True, vertical="top")
ws.column_dimensions["A"].width, ws.column_dimensions["B"].width = 28, 110
sheet(wb, "Top 25 re-checked", [r for r in leads if r["id"] in V])
sheet(wb, "Groups", leads)
sheet(wb, "All rules", R)
wb.save("/tmp/out/Signal mining candidates 2026-12-14.xlsx")

# ---- phone page ----
import html as H
KEYS = ["rank", "id", "tier", "group", "group_size", "group_lead", "market_and_pos", "side", "conditions", "reason", "bets", "games", "wins",
        "losses", "roi", "excess_roi", "roi_lo", "roi_hi", "roi_10c_worse", "p_shuffle", "n2023", "roi2023", "n2024", "roi2024", "n2025",
        "roi2025", "n2026", "roi2026", "cutoffs_stable", "cutoffs_held", "factor_adds_excess_pts", "signal_overlap_any", "top_signal",
        "top_signal_share", "hindsight", "recheck"]
data = json.dumps([[r.get(k, "") for k in KEYS] for r in R], separators=(",", ":")).replace("</", "<\\/")
notes = "".join(f"<p><b>{H.escape(a)}</b> {H.escape(b)}</p>" for a, b in NOTES[1:])
page = """<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Signal mining candidates</title><style>
:root{color-scheme:light dark;--b:#fff;--t:#17212b;--m:#5d6b78;--l:#d8dee4;--c:#f4f6f8}
@media(prefers-color-scheme:dark){:root{--b:#10161d;--t:#e8edf2;--m:#98a6b3;--l:#2b3743;--c:#18212a}}
body{margin:0;background:var(--b);color:var(--t);font:14px/1.45 system-ui,sans-serif;padding:12px;max-width:760px;margin:auto}
h1{font-size:18px;margin:4px 0}select,input,button{font:inherit;color:var(--t);background:var(--c);border:1px solid var(--l);border-radius:8px;padding:7px 9px}
.bar{display:flex;flex-wrap:wrap;gap:6px;position:sticky;top:0;background:var(--b);padding:8px 0}
.card{border:1px solid var(--l);border-radius:10px;padding:10px;margin:8px 0}.m{color:var(--m)}.n{display:flex;flex-wrap:wrap;gap:4px 14px;margin:6px 0;font-variant-numeric:tabular-nums}
summary{cursor:pointer;color:var(--m)}table{border-collapse:collapse;font-variant-numeric:tabular-nums}td,th{padding:2px 10px 2px 0;text-align:right}p{margin:6px 0}
</style><h1>Signal mining candidates</h1><p class="m">No Tier A. Everything here is in-sample.</p>
<details><summary>How to read this</summary>__NOTES__</details>
<div class="bar"><select id="view"><option value="g">One per group</option><option value="a">All rules</option></select>
<select id="tier"><option value="">All tiers</option><option>B</option><option>Thin</option><option>Other</option></select>
<select id="side"><option value="">Both sides</option><option>Over</option><option>Under</option></select>
<select id="sort"><option value="rank">Sort: rank</option><option value="roi">ROI</option><option value="excess_roi">Excess ROI</option>
<option value="roi_lo">ROI low end</option><option value="bets">Bets</option><option value="p_shuffle">Shuffle share</option><option value="signal_overlap_any">Signal overlap</option></select>
<button id="dir">&#8595;&#8593;</button><input id="q" placeholder="Search text or ID" size="16"></div>
<div id="count" class="m"></div><div id="list"></div><button id="more">Show more</button>
<script>
const K=__KEYS__,D=__DATA__.map(a=>Object.fromEntries(a.map((v,i)=>[K[i],v])));
const $=i=>document.getElementById(i),esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
let shown=40,flip=false,group=0;
const pc=v=>v===""?"-":(v>0?"+":"")+v+"%";
function card(r){return `<div class="card"><div><b>#${r.rank} ${r.id}</b> · Tier ${r.tier} · <b>${r.side}</b> · ${esc(r.market_and_pos)}</div>
<p>${esc(r.conditions)}</p><div class="n"><span><b>${r.wins}-${r.losses}</b></span><span>ROI <b>${pc(r.roi)}</b></span><span>excess ${pc(r.excess_roi)}</span><span>${r.bets} bets, ${r.games} games</span></div>
<p class="m">Possible reason: ${esc(r.reason)}</p>${r.recheck?`<p class="m">Re-check: ${esc(r.recheck)}</p>`:""}
<details><summary>Full scorecard</summary><p>95% range by week: ${pc(r.roi_lo)} to ${pc(r.roi_hi)}<br>At 10 cents worse: ${pc(r.roi_10c_worse)}<br>
Shuffled searches that beat it: ${Math.round(r.p_shuffle*100)}%</p><table><tr><th>Season</th><th>Bets</th><th>ROI</th></tr>
${[2023,2024,2025,2026].map(y=>`<tr><td>${y}</td><td>${r["n"+y]}</td><td>${pc(r["roi"+y])}</td></tr>`).join("")}</table>
<p>Nearby cut-offs: ${r.cutoffs_stable} (${r.cutoffs_held})<br>Factor adds (excess points): ${esc(r.factor_adds_excess_pts||"single factor")}<br>
In any existing signal: ${r.signal_overlap_any}%${r.top_signal?` (most: ${esc(r.top_signal)} ${r.top_signal_share}%)`:""}<br>Hindsight input: ${r.hindsight?"yes":"no"}</p></details>
${r.group_size>1?`<button data-g="${r.group}">Group ${r.group}: ${r.group_size} near-duplicates</button>`:""}</div>`}
function draw(){const v=$("view").value,t=$("tier").value,s=$("side").value,k=$("sort").value,q=$("q").value.toLowerCase();
let x=D.filter(r=>group?r.group===group:(v==="a"||r.id===r.group_lead)&&(!t||r.tier===t)&&(!s||r.side===s)&&(!q||(r.id+" "+r.conditions+" "+r.market_and_pos).toLowerCase().includes(q)));
const up=(k==="rank"||k==="p_shuffle")!==flip;x.sort((a,b)=>(up?a[k]-b[k]:b[k]-a[k])||a.rank-b.rank);
$("count").innerHTML=`${x.length.toLocaleString()} shown`+(group?` in group ${group} · <button id="back">Back to list</button>`:"");
$("list").innerHTML=x.slice(0,shown).map(card).join("");$("more").hidden=x.length<=shown;
if(group)$("back").onclick=()=>{group=0;draw()}}
for(const i of ["view","tier","side","sort","q"])$(i).oninput=()=>{shown=40;group=0;draw()};
$("dir").onclick=()=>{flip=!flip;draw()};$("more").onclick=()=>{shown+=40;draw()};
$("list").onclick=e=>{const g=e.target.dataset.g;if(g){group=+g;shown=60;draw();scrollTo(0,0)}};draw();
</script>"""
open("/tmp/out/signal-mining-candidates.html", "w").write(page.replace("__NOTES__", notes).replace("__KEYS__", json.dumps(KEYS)).replace("__DATA__", data))
import collections
print(collections.Counter(r["reason"] == "none I can see" for r in R), len(leads))
