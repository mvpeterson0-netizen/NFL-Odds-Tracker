# Signal-mining factor list (draft for Michael's review)

143 yes/no conditions. Counts are how often each occurs in the 27,365 graded props (pushes and voids excluded, regular season 2023 to 2026 week 14). No outcomes were aggregated.
H = hindsight input (closing-type spread/total, or observed weather). At most one condition per family in a rule.

To change the list, reply with IDs: remove `id`, change `id` to a new cut-off, or add a condition in plain words.
How inputs are defined: see README.md in this folder.

**Search slices (also changeable):** receptions, receiving yards, and both pooled, each for WR, TE, RB and all three; rushing yards for RB, QB and all; passing yards for QB. Each is searched Over and Under.

## Game line

| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| tot_gt50 (H) | Game total over 50 | tot_hi | all | 2,711 | 91 | 268 | 581 | 847 | 1,015 |
| tot_gt47 (H) | Game total over 47 | tot_hi | all | 7,579 | 267 | 1,163 | 1,834 | 2,460 | 2,122 |
| tot_lt41 (H) | Game total under 41 | tot_hi | all | 5,271 | 209 | 1,526 | 1,200 | 1,049 | 1,496 |
| tot_lt38 (H) | Game total under 38 | tot_hi | all | 1,798 | 76 | 550 | 439 | 460 | 349 |
| fav3 (H) | Team favored by 3+ | spread | all | 10,580 | 770 | 2,092 | 2,910 | 2,838 | 2,740 |
| fav7 (H) | Team favored by 7+ | spread | all | 3,518 | 258 | 702 | 838 | 1,149 | 829 |
| dog3 (H) | Team underdog by 3+ | spread | all | 10,244 | 767 | 2,087 | 2,745 | 2,757 | 2,655 |
| dog7 (H) | Team underdog by 7+ | spread | all | 3,353 | 255 | 687 | 749 | 1,090 | 827 |
| close (H) | Spread 2.5 or smaller | spread | all | 6,541 | 243 | 1,466 | 1,673 | 1,999 | 1,403 |
| imp_ge26 (H) | Team implied points 26+ | implied | all | 4,574 | 309 | 731 | 1,158 | 1,410 | 1,275 |
| imp_ge24 (H) | Team implied points 24+ | implied | all | 9,625 | 626 | 1,596 | 2,570 | 3,011 | 2,448 |
| imp_le20 (H) | Team implied points 20 or less | implied | all | 7,872 | 565 | 1,967 | 2,097 | 1,958 | 1,850 |
| imp_le17 (H) | Team implied points 17.5 or less | implied | all | 3,142 | 245 | 837 | 798 | 772 | 735 |

## Line and price

| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| line_small | Small line (rec <=2.5, rec yds <=19.5, rush <=24.5, pass <=199.5) | line_size | all | 12,215 | 1012 | 2,391 | 3,334 | 3,153 | 3,337 |
| line_mid | Line at least mid (rec 3.5+, rec yds 29.5+, rush 39.5+, pass 219.5+) | line_size | all | 12,198 | 1015 | 2,705 | 3,261 | 3,553 | 2,679 |
| line_high | High line (rec 4.5+, rec yds 45.5+, rush 54.5+, pass 239.5+) | line_size | all | 6,545 | 1011 | 1,395 | 1,844 | 1,908 | 1,398 |
| line_vhigh | Very high line (rec 5.5+, rec yds 60.5+, rush 69.5+, pass 259.5+) | line_size | all | 2,827 | 902 | 582 | 815 | 814 | 616 |
| over_juiced | Over price -130 or worse | price_over | all | 3,988 | 998 | 1,235 | 1,108 | 872 | 773 |
| over_plus | Over price +100 or better | price_over | all | 4,843 | 1001 | 1,230 | 1,256 | 1,178 | 1,179 |
| under_juiced | Under price -130 or worse | price_under | all | 4,699 | 1001 | 1,227 | 1,252 | 1,108 | 1,112 |
| under_plus | Under price +100 or better | price_under | all | 4,099 | 1001 | 1,238 | 1,112 | 929 | 820 |

## Line movement

| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| lm_up10 | Line up 10%+ from his last game | line_chg | all | 6,099 | 929 | 1,200 | 1,689 | 1,646 | 1,564 |
| lm_up20 | Line up 20%+ from his last game | line_chg | all | 4,274 | 906 | 834 | 1,151 | 1,158 | 1,131 |
| lm_dn10 | Line down 10%+ from his last game | line_chg | all | 5,830 | 929 | 1,102 | 1,580 | 1,625 | 1,523 |
| lm_dn20 | Line down 20%+ from his last game | line_chg | all | 3,504 | 857 | 657 | 921 | 946 | 980 |
| lm_same | Line same as his last game | line_chg | all | 7,367 | 947 | 1,800 | 2,010 | 1,897 | 1,660 |
| lm3_up15 | Line 15%+ above his average of last 3 lines | line_chg3 | all | 4,135 | 789 | 827 | 1,274 | 1,041 | 993 |
| lm3_dn15 | Line 15%+ below his average of last 3 lines | line_chg3 | all | 4,116 | 779 | 797 | 1,068 | 1,189 | 1,062 |
| vs_avg_hi | Line 20%+ above his last-5-game average | vs_avg | all | 5,789 | 989 | 1,136 | 1,514 | 1,583 | 1,556 |
| vs_avg_lo | Line 20%+ below his last-5-game average | vs_avg | all | 7,861 | 1000 | 1,607 | 2,180 | 2,065 | 2,009 |
| vs_l3_above | Line above each of his last 3 games | vs_l3 | all | 3,262 | 910 | 599 | 881 | 911 | 871 |
| vs_l3_below | Line below each of his last 3 games | vs_l3 | all | 2,674 | 886 | 534 | 714 | 769 | 657 |

## QB

| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| qb_hi | Own QB pass line 249.5+ | own_qb | all | 2,399 | 135 | 0 | 0 | 1,116 | 1,283 |
| qb_lo | Own QB pass line 199.5 or lower | own_qb | all | 2,608 | 158 | 0 | 0 | 1,389 | 1,219 |
| oqb_hi | Opposing QB pass line 249.5+ | opp_qb | all | 2,413 | 135 | 0 | 0 | 1,089 | 1,324 |
| oqb_lo | Opposing QB pass line 199.5 or lower | opp_qb | all | 2,653 | 156 | 0 | 0 | 1,417 | 1,236 |
| qbgap30 | QB pass lines 30+ apart (either way) | qb_gap | all | 5,654 | 187 | 0 | 0 | 2,658 | 2,996 |
| qbgap_own30 | Own QB line 30+ higher than opposing QB | qb_gap | all | 2,847 | 187 | 0 | 0 | 1,351 | 1,496 |
| qbgap_opp30 | Own QB line 30+ lower than opposing QB | qb_gap | all | 2,807 | 187 | 0 | 0 | 1,307 | 1,500 |
| qbgap_small | QB pass lines within 10 | qb_gap | all | 3,268 | 108 | 0 | 0 | 1,841 | 1,427 |
| qb_up15 | Own QB line up 15+ yards from his last one | qb_chg | all | 2,141 | 119 | 0 | 0 | 967 | 1,174 |
| qb_dn15 | Own QB line down 15+ yards from his last one | qb_chg | all | 1,955 | 116 | 0 | 0 | 1,045 | 910 |
| qb_new | QB differs from team's previous game | qb_new | all | 2,497 | 185 | 550 | 561 | 651 | 735 |
| qb_green | QB has fewer than 8 career regular-season starts | qb_exp | all | 3,022 | 234 | 1,011 | 770 | 846 | 395 |
| qb_vet | QB has 48+ career regular-season starts | qb_exp | all | 16,070 | 818 | 2,649 | 4,705 | 4,518 | 4,198 |

## Usage

| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| snap_hi | Averaged 75%+ of snaps, last 3 games | snap | all | 9,902 | 1012 | 2,089 | 2,542 | 3,019 | 2,252 |
| snap_lo | Averaged under 50% of snaps, last 3 games | snap | all | 6,535 | 968 | 1,215 | 1,726 | 1,636 | 1,958 |
| snap_up | Snap share trend up 10+ points (last 2 vs earlier, this season) | snap_tr | all | 4,615 | 722 | 976 | 1,297 | 1,239 | 1,103 |
| snap_dn | Snap share trend down 10+ points (last 2 vs earlier, this season) | snap_tr | all | 2,859 | 644 | 619 | 747 | 906 | 587 |
| snap_drop | Last game snaps 20+ points under the 3 before | snap_last | all | 2,135 | 637 | 381 | 568 | 606 | 580 |
| tsh_hi | Target share 25%+, last 3 games | tshare | rec+rec_yds | 2,637 | 824 | 731 | 748 | 700 | 458 |
| tsh_lo | Target share 12% or less, last 3 games | tshare | rec+rec_yds | 9,268 | 1006 | 2,292 | 2,459 | 2,126 | 2,391 |
| tsh_up | Last-game target share 8+ points above the 3 before | tshare_tr | rec+rec_yds | 3,568 | 904 | 864 | 970 | 913 | 821 |
| tsh_dn | Last-game target share 8+ points below the 3 before | tshare_tr | rec+rec_yds | 3,201 | 848 | 784 | 849 | 861 | 707 |
| tgt_10 | 10+ targets last game | tgt_last | rec+rec_yds | 1,923 | 647 | 546 | 516 | 503 | 358 |
| tgt_2 | 2 or fewer targets last game | tgt_last | rec+rec_yds | 6,136 | 957 | 1,382 | 1,658 | 1,414 | 1,682 |
| car_hi | 15+ carries a game, last 3 | carries | rush_yds | 704 | 524 | 0 | 263 | 243 | 198 |
| car_lo | 7 or fewer carries a game, last 3 | carries | rush_yds | 2,057 | 730 | 0 | 715 | 689 | 653 |
| adot_hi | aDOT 12+ (last 8 games) | adot | rec+rec_yds | 4,267 | 953 | 1,098 | 1,103 | 1,003 | 1,063 |
| adot_lo | aDOT 7 or less (last 8 games) | adot | rec+rec_yds | 9,142 | 1011 | 2,191 | 2,417 | 2,324 | 2,210 |
| wopr_hi | WOPR 0.60+ (last 3 games) | wopr | rec+rec_yds | 2,689 | 849 | 755 | 737 | 683 | 514 |
| wopr_lo | WOPR 0.25 or less (last 3 games) | wopr | rec+rec_yds | 9,135 | 1006 | 2,300 | 2,426 | 2,093 | 2,316 |

## Player

| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| ypc_hi | Yards per catch 13+ (since 2022, 20+ catches) | ypc | rec+rec_yds | 4,913 | 987 | 1,207 | 1,399 | 1,196 | 1,111 |
| ypc_lo | Yards per catch 9 or less (since 2022, 20+ catches) | ypc | rec+rec_yds | 4,993 | 983 | 1,239 | 1,346 | 1,255 | 1,153 |
| cr_hi | Catch rate 75%+ (last 8 games) | catch_rate | rec+rec_yds | 6,607 | 981 | 1,523 | 1,863 | 1,793 | 1,428 |
| cr_lo | Catch rate 58% or less (last 8 games) | catch_rate | rec+rec_yds | 3,799 | 902 | 1,035 | 923 | 905 | 936 |

## Recent form

| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| zero5 | A 0-catch game in his last 5 games played | zero | rec+rec_yds | 7,971 | 995 | 1,863 | 2,072 | 1,884 | 2,152 |
| zero1 | 0 catches last game | zero_last | rec+rec_yds | 2,183 | 682 | 513 | 562 | 475 | 633 |
| last_2x | Last game was 2x today's line or more | last_vs_line | all | 3,863 | 955 | 815 | 1,065 | 952 | 1,031 |
| last_half | Last game was half today's line or less | last_vs_line | all | 6,078 | 995 | 1,228 | 1,683 | 1,586 | 1,581 |
| huge5 | Huge game in last 5 (8+ catches / 100+ yds / 300+ pass) | huge | all | 5,590 | 1003 | 1,124 | 1,520 | 1,683 | 1,263 |
| long1 | Caught a 20+ yard pass last game | long | rec+rec_yds | 7,641 | 1009 | 1,944 | 2,100 | 1,961 | 1,636 |
| nolong3 | No 20+ yard catch in last 3 games | long | rec+rec_yds | 7,660 | 995 | 1,922 | 1,883 | 1,843 | 2,012 |
| td1 | Scored a rushing or receiving TD last game | td | rec+rec_yds+rush_yds | 7,207 | 998 | 1,438 | 2,088 | 2,030 | 1,651 |
| notd5 | No rushing or receiving TD in last 5 games | td | rec+rec_yds+rush_yds | 7,068 | 987 | 1,576 | 1,909 | 1,747 | 1,836 |
| clear4 | Beat today's line in 4+ of last 5 games | clear5 | all | 4,089 | 961 | 802 | 1,060 | 1,184 | 1,043 |
| clear1 | Beat today's line in 1 or fewer of last 5 games | clear5 | all | 5,261 | 991 | 992 | 1,364 | 1,503 | 1,402 |
| over2 | Over his posted line 2 straight | streak | all | 5,041 | 878 | 1,097 | 1,416 | 1,387 | 1,141 |
| over3 | Over his posted line 3 straight | streak | all | 2,149 | 739 | 486 | 633 | 589 | 441 |
| under2 | Under his posted line 2 straight | streak | all | 5,589 | 875 | 1,119 | 1,512 | 1,615 | 1,343 |
| under3 | Under his posted line 3 straight | streak | all | 2,402 | 739 | 476 | 651 | 708 | 567 |
| lp_over | Went over his last posted line | last_prop | all | 11,724 | 948 | 2,500 | 3,162 | 3,225 | 2,837 |
| lp_under | Went under his last posted line | last_prop | all | 12,431 | 949 | 2,515 | 3,344 | 3,538 | 3,034 |
| lp_beat50 | Beat his last line by 50%+ | last_margin | all | 6,392 | 944 | 1,379 | 1,799 | 1,646 | 1,568 |
| lp_miss50 | Missed his last line by 50%+ | last_margin | all | 5,815 | 934 | 1,196 | 1,608 | 1,567 | 1,444 |

## Role

| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| slot1 | 1st at his position by recent snaps (among lined teammates) | slot | all | 15,326 | 1016 | 2,984 | 4,071 | 4,613 | 3,658 |
| slot2 | 2nd at his position by recent snaps | slot | all | 7,778 | 1011 | 1,622 | 2,159 | 1,979 | 2,018 |
| slot3 | 3rd or lower at his position by recent snaps | slot | all | 4,261 | 965 | 1,039 | 1,098 | 1,002 | 1,122 |
| rank1 | Team's highest line in this market | rank | rec+rec_yds+rush_yds | 7,665 | 1014 | 1,278 | 2,286 | 2,299 | 1,802 |
| rank2 | Team's 2nd-highest line in this market | rank | rec+rec_yds+rush_yds | 5,475 | 1014 | 1,123 | 1,541 | 1,521 | 1,290 |
| rank3 | Team's 3rd-highest line or lower | rank | rec+rec_yds+rush_yds | 13,280 | 1008 | 3,244 | 3,501 | 3,242 | 3,293 |

## Player

| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| rookie | Rookie | exp | all | 3,301 | 822 | 804 | 797 | 1,036 | 664 |
| vet7 | 7+ years of experience | exp | all | 5,537 | 937 | 859 | 1,407 | 1,652 | 1,619 |
| age_le23 | Age 23 or younger | age | all | 6,648 | 964 | 1,679 | 1,792 | 1,771 | 1,406 |
| age_ge30 | Age 30 or older | age | all | 3,639 | 855 | 617 | 749 | 1,106 | 1,167 |
| newteam | Different team than last season | newteam | all | 4,687 | 925 | 931 | 1,463 | 1,217 | 1,076 |
| back1 | Returning after missing 1+ team games | missed | all | 853 | 336 | 152 | 202 | 252 | 247 |
| back3 | Returning after missing 3+ team games | missed | all | 256 | 122 | 36 | 58 | 79 | 83 |

## Teammates

| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| mate_top_gone | Team's top receiver line from last game is missing today | mate_gone | rec+rec_yds+pass_yds | 1,248 | 113 | 228 | 252 | 370 | 398 |
| mate_any_gone | A teammate with a 39.5+ rec yds line last game has none today | mate_gone_any | rec+rec_yds+pass_yds | 2,083 | 186 | 427 | 561 | 554 | 541 |
| mate_rb_gone | Team's top rushing line from last game is missing today | rb_gone | all | 1,185 | 88 | 0 | 428 | 326 | 431 |
| mates_up | Other receivers' rec yds lines up 10+ combined vs last game | mate_lines | rec+rec_yds | 5,800 | 588 | 1,260 | 1,608 | 1,408 | 1,524 |
| mates_dn | Other receivers' rec yds lines down 10+ combined vs last game | mate_lines | rec+rec_yds | 4,873 | 511 | 1,027 | 1,154 | 1,299 | 1,393 |

## Opponent

| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| def_soft | Opponent top quarter in this stat allowed to his position | def_pos | all | 5,556 | 781 | 1,176 | 1,492 | 1,572 | 1,316 |
| def_tough | Opponent bottom quarter in this stat allowed to his position | def_pos | all | 5,495 | 781 | 1,148 | 1,467 | 1,570 | 1,310 |
| pd_soft | Opponent top quarter in pass yards allowed | def_pass | all | 5,566 | 369 | 1,186 | 1,508 | 1,593 | 1,279 |
| pd_tough | Opponent bottom quarter in pass yards allowed | def_pass | all | 5,574 | 379 | 1,135 | 1,504 | 1,583 | 1,352 |
| rd_soft | Opponent top quarter in rush yards allowed | def_rush | all | 5,341 | 360 | 1,117 | 1,433 | 1,484 | 1,307 |
| rd_tough | Opponent bottom quarter in rush yards allowed | def_rush | all | 5,612 | 363 | 1,203 | 1,511 | 1,595 | 1,303 |
| opp_pa_hi | Opponent allows 26+ points a game | opp_pts | all | 4,843 | 309 | 729 | 1,150 | 1,501 | 1,463 |
| opp_pa_lo | Opponent allows 19 or fewer points a game | opp_pts | all | 4,265 | 283 | 978 | 1,359 | 1,052 | 876 |

## Team

| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| tm_ps_hi | Team scores 26+ a game | tm_pts | all | 5,584 | 349 | 969 | 1,502 | 1,665 | 1,448 |
| tm_ps_lo | Team scores 19 or fewer a game | tm_pts | all | 5,180 | 356 | 1,363 | 1,641 | 1,103 | 1,073 |
| tm_pass_hi | Team throws 36+ passes a game | tm_pass | all | 4,773 | 315 | 1,325 | 870 | 1,111 | 1,467 |
| tm_pass_lo | Team throws 29 or fewer passes a game | tm_pass | all | 3,727 | 237 | 339 | 1,363 | 1,031 | 994 |
| won14 | Team won its last game by 14+ | prev_res | all | 4,616 | 297 | 993 | 1,178 | 1,304 | 1,141 |
| lost14 | Team lost its last game by 14+ | prev_res | all | 4,374 | 302 | 995 | 1,073 | 1,211 | 1,095 |
| cov_no | Team failed to cover last game | ats | all | 12,362 | 701 | 2,503 | 3,296 | 3,532 | 3,031 |
| cov_yes | Team covered last game | ats | all | 12,565 | 708 | 2,493 | 3,453 | 3,572 | 3,047 |

## Opponent

| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| ocov_no | Opponent failed to cover last game | opp_ats | all | 12,378 | 703 | 2,484 | 3,331 | 3,547 | 3,016 |
| ocov_yes | Opponent covered last game | opp_ats | all | 12,550 | 706 | 2,516 | 3,420 | 3,569 | 3,045 |

## Schedule

| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| home | Home | home | all | 13,282 | 986 | 2,730 | 3,589 | 3,738 | 3,225 |
| away | Away | home | all | 13,327 | 985 | 2,798 | 3,594 | 3,655 | 3,280 |
| neutral | Neutral site | home | all | 756 | 26 | 117 | 145 | 201 | 293 |
| rest_short | Short rest (6 days or fewer) | rest | all | 4,328 | 224 | 894 | 1,200 | 1,286 | 948 |
| rest_long | Long rest (10+ days) | rest | all | 3,730 | 249 | 702 | 944 | 1,030 | 1,054 |
| prime | Kickoff 7 PM ET or later | slot_time | all | 6,346 | 220 | 1,326 | 1,677 | 1,824 | 1,519 |
| thursday | Thursday game | day | all | 2,242 | 75 | 440 | 569 | 637 | 596 |
| monday | Monday game | day | all | 2,171 | 76 | 496 | 603 | 610 | 462 |
| division | Division game | div | all | 8,871 | 344 | 1,857 | 2,439 | 2,499 | 2,076 |
| wk1_4 | Weeks 1-4 | week | all | 7,003 | 256 | 1,355 | 1,857 | 1,783 | 2,008 |
| wk5_9 | Weeks 5-9 | week | all | 8,027 | 289 | 1,546 | 2,042 | 2,066 | 2,373 |
| wk10_14 | Weeks 10-14 | week | all | 8,060 | 286 | 1,557 | 1,934 | 2,152 | 2,417 |
| wk15_18 | Weeks 15-18 | week | all | 4,275 | 185 | 1,187 | 1,495 | 1,593 | 0 |

## Venue and weather

| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| indoors | Dome or closed roof | roof | all | 8,646 | 328 | 1,696 | 2,475 | 2,450 | 2,025 |
| outdoors | Outdoors or open roof | roof | all | 18,719 | 688 | 3,949 | 4,853 | 5,144 | 4,773 |
| grass | Grass field | surface | all | 14,796 | 547 | 3,060 | 3,874 | 4,176 | 3,686 |
| turf | Artificial turf | surface | all | 12,379 | 463 | 2,585 | 3,399 | 3,418 | 2,977 |
| wind10 (H) | Wind 10+ mph (outdoors) | wind | all | 5,084 | 189 | 986 | 1,446 | 1,405 | 1,247 |
| wind15 (H) | Wind 15+ mph (outdoors) | wind | all | 1,217 | 47 | 236 | 400 | 544 | 37 |
| cold40 (H) | Temperature 40F or lower (outdoors) | temp | all | 2,047 | 81 | 392 | 680 | 868 | 107 |
| cold32 (H) | Temperature 32F or lower (outdoors) | temp | all | 831 | 32 | 97 | 297 | 408 | 29 |
| warm75 (H) | Temperature 75F or higher (outdoors) | temp | all | 3,502 | 127 | 465 | 1,133 | 1,085 | 819 |
