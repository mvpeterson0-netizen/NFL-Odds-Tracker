# Signals on the 2027-01-01 lines: plan locked before any of these lines was graded or scored

Written 2027-01-01 (CT). Lines bought today: 2023 rushing + passing yards, 2024 passing yards (DraftKings main line, FanDuel
fallback, 3 hours before kickoff). Michael: "any signal that can be evaluated with our new data, do it ... did anything change?"

- Definitions: research/three_season/rules.py and site/research.js, unchanged. No threshold, freeze date or forward record changes.
- Grading: research/history_2024/graded.py unchanged except that it also reads the new folders.
- 1 unit at the saved price; push 0; regular season only (as every published figure). Playoffs left out.
- Every signal is run twice on the same code: without and with the new lines. Anything that differs is "changed".
- History = 2023 + 2024 + 2025 + 2026 up to the signal's forward window. Unseen = bets not in the data it was found on
  (research/three_season/found.py); for signals not listed there, 2023 and 2024 passing are unseen.
- Verdict on the NEW unseen bets alone (history_2023/score.py words): under 30 decided = Too few bets; ROI > 0 and p < .05 =
  Held up; ROI > +2 = Positive, not proven; interval wholly below 0 = Failed; ROI >= -2 = About break even; else Lost money.
  95% interval and p by resampling whole weeks, 20,000 times.
- Each is shown beside betting the same side on every prop of the same market and season (the baseline).
- Rushing / passing player signals (PS rows in site/research.js): tested on 2023 (passing also 2024), each and pooled.
- Many signals are tested at once, so a few will look good by chance.
- Hindsight inputs, as before: spread is nflverse's closing-type number, wind is observed after the game.
- Not testable with these lines: CQ-CRIT, CQ-RBPLAY (need coach quotes for those seasons), anything needing rush attempts.
