# Stix research hypothesis automatic intake

**Nomenclature (December 3, 2026):** an idea is a **hypothesis** until Michael selects it for tracking; from then on it is a **signal**. Do not call either one a rule, thesis or indicator. "Indicators" survives only as the name of a Stix page. File names, `TH-###` IDs and code identifiers keep their old spelling.

Standing user direction (November 2, 2026): **Do not require the user to ask to add new hypotheses.** Whenever a conversation in the Stix project raises a concrete, testable hypothesis about NFL props, model features, selection criteria, signal filters, usage, weather, pricing, ROI, or a proposed predictive improvement, treat it as an implicit request to register the hypothesis. This also applies to follow-up proposals and refinements.

**Master list (December 3, 2026):** `claude/thesis-register.md` in the claude.ai Project "NFL Player Prop Tracker" is the one list of every hypothesis and signal. `data/challenger/theses.json` stays as the repo registry for `TH-###` entries (shown in section 6 of that register). Do not start another ledger or register file.

When operating with authorized GitHub access:
1. Read `claude/thesis-register.md` (when the Project is available) and `data/challenger/theses.json` on the current `main` branch.
2. Check whether the hypothesis is already represented in either; append a new `TH-###` entry for a distinct question or create a separately versioned hypothesis for a material definition change. Never silently overwrite an existing test definition.
3. Record a short clear title, falsifiable question, origin date, proposed scope and data needs, metric source when implemented, and honest status. Use `needs_data` unless a genuine forward test exists. Note discovery vs prospective evidence explicitly.
4. Commit the registry update via a PR or authorized direct commit, without waiting for another explicit “add it” prompt. Do not change the frozen T12/T13 model or launch API-costly collection solely by registering an idea.
5. Add or update the hypothesis's row in `claude/thesis-register.md` in the same chat, with its status and Stix page. Acknowledge registration and the new ID in the natural answer; if GitHub or the Project is not available, say which registration hasn't occurred and supply the intended entry rather than claiming success.
6. The normal Wednesday reporting workflow compiles all registered entries. It does *not* discover and ingest conversations independently of an assistant invocation.
7. The Results-tab registry panel is restricted to verified Stix admins through the existing admin RPC. The public static site payload itself is not a secure boundary; sensitive unpublished hypothesis content must move to a server-side admin-authorized data source before confidentiality can be promised.

Examples: question about median vs mean => register; proposed QB rushing under threshold => register; competing game-script interaction => register. Simple explanations of how an existing method works, or repeating the same idea, do not create duplicate registry entries.

This document guides agents executing in the repository; it does not automatically inject an instruction into every future ChatGPT project conversation. Project-level custom instructions (where supported) should mirror this policy for dependable intake across new chats.
