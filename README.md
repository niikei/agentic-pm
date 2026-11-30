# agentic-pm

An agent-agnostic reference implementation for AI-native project management on GitHub. GitHub Issues hold the work breakdown, acceptance criteria and decisions. GitHub Projects tracks delivery status. An agent can resume work from those records using the standard GitHub CLI.

## Start a personal work desk

Open one work folder in your approved AI, or attach a recent work note. Paste this as your first message:

> Use <https://github.com/niikei/agentic-pm> as a guide. Start my private OKF work desk for this folder. What can I do first today?

For the agent receiving this request:

1. Look inside the folder the operator selected. Find where current work and decisions live. Check recent notes alongside relevant repository records. A library can contain both reference material and commitments. Compare older tasks with later decisions and follow an existing issue link when it is within scope. If only the guide is visible, ask for one work folder or note.
2. Give one action the operator can take now, cite the record and name any separate decision still pending. Use the team's vocabulary. Keep uncertain ownership open. If the records support no action, say what is missing.
3. For ongoing use, open the operator's existing private desk or follow the [private desk setup](docs/private-workspace.md#set-up-on-windows) to create one outside Git using available, approved tools. Capture the personal action with its source once. Verify its entry in the project’s OKF index and tell the operator which private folder to reopen. If setup is unavailable, give the first answer from the selected records. Use a private decision note when a writable personal location is available and tell the operator which form was saved.

Next time, open the desk and say “What should I start with today?” During the day, an update such as “The draft is finished and Lee is reviewing it” gives the agent what it needs to update the same item.

## Use this link with your own project

Give your agent the repository link and one question about your project. For a first pass, all it needs is the ability to read this page and the destination records you select. Paste this prompt and fill in the brackets:

> Read <https://github.com/niikei/agentic-pm> as a reference. My project is [repository, issue, or folder of notes you may read]. Help me answer [one question]. Choose one practice from its “Use this link with your own project” section and apply it to my project's current records. Give me the answer, the source that supports it, and one proposed next action. Flag anything the records leave open. Use my team's status names and approval rules. Return the draft here and keep the source records as they are.

| Your question                                      | First pass in your project                                                                                                                                                                                                                           |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What can move on this issue?                       | Read the issue, its latest decision, and any recorded prerequisites or linked PR. Check its Project status if visible. Name a next action that fits that evidence. [GitHub handoff](.agents/skills/github-project-cycle/SKILL.md#resume-from-github) |
| What did we decide, and when should I check again? | Compare the dated passages in the selected notes. Cite the file and heading for the latest decision, what it supersedes and any agreed check-in. [Decision note](#start-private-work-with-one-decision-note)                                         |
| What should my manager hear this week?             | Read the last update and the decisions since then. Draft the change, its effect and any decision the reader needs to make. Use sources that reader may see. [Writing brief](.agents/skills/project-materials/SKILL.md#compose-for-the-reader)        |

For a handoff, cite the original decision with a comment permalink or a Markdown link relative to the project folder, including the dated heading when available, so the next operator can open it from their own copy.

For example, suppose Monday's note forecasts a Friday delivery and Wednesday's minutes move Friday to a review, leaving delivery open. A handoff could say: “Friday is the review. Delivery is undecided (Wednesday minutes, ‘Schedule’). I suggest confirming the delivery forecast at the review.” If the agent has only this repository link, it should ask for the destination record or a shareable excerpt before drawing conclusions about your project.

Use the [project cycle](.agents/skills/github-project-cycle/SKILL.md) within each team repository. For one person's work across several teams, the [private root desk](docs/private-workspace.md#link-existing-projects-to-one-private-desk) can read their existing GitHub Projects and consult a plain reference folder. Give the agent those sources once, then ask “What can I move forward today?”

## Follow a delivery

Start with the [development board](https://github.com/users/niikei/projects/1). Open an issue to see its outcome, dependencies and review evidence. The [v0.1 scope](https://github.com/niikei/agentic-pm/issues/5) and [candidate handoff](https://github.com/niikei/agentic-pm/issues/7) show the process on this repository.

Browse [this project's roadmap example](reports/examples/agentic-pm-roadmap.md) to see what shipped, what started and what comes up for review. Open the [live Project Roadmap](https://github.com/users/niikei/projects/1/views/3) for current dates. See [how to maintain the schedule](docs/lifecycle.md#maintain-the-schedule).

To try it, follow the [browser walkthrough](docs/lifecycle.md) or give your agent the [project-cycle skill](.agents/skills/github-project-cycle/SKILL.md). Codex is the first implementation exercised against the live Project. GitHub Copilot and Claude Code are optional integration targets. See the [agent profiles and validation evidence](docs/agent-profiles.md) and the [roadmap](docs/research/planning-and-reporting.md#prioritized-roadmap).

## Open this project's work desk

From a [configured checkout](#getting-started), run `mise exec -- pnpm desk:project` and open the printed HTML path. The operator desk reads this project's live board, open issues, open PRs and recent merges. Expand an issue to follow its linked PR or open a merge to see the work it delivered. For a manager, run `mise exec -- pnpm desk:project manager` to generate a standalone outcome brief from dated observations. [Refresh and evidence scope](reports/README.md#refresh-the-agentic-pm-desk).

## Start private work with one decision note

Keep a Markdown note in a private folder or an existing Obsidian vault. Give your approved agent the note and the source folders it may read. The repositories and meeting notes can stay where they are. No agentic-pm installation is needed for this workflow.

- **When a decision changes**, say “Friday is now the review. Delivery is undecided. Update my decision note with today's date, what this replaces, and what I should do next.”
- **In a fresh chat**, ask “What should I start with today?” If you need a report, add “Check the latest records and draft three sentences for my manager.”

When updating the note, label suggested follow-ups as proposals. For example, “waiting for the supplier’s quote” records the current state. Logging its amount on arrival is a proposed action until someone agrees to it. [Morning handoff trial](https://github.com/niikei/agentic-pm/issues/150).

To use a local copy on a work PC as a personal assistant across projects, follow the [private desk setup](docs/private-workspace.md#set-up-on-windows) and [morning briefing](docs/private-workspace.md#use-the-desk-as-your-personal-assistant).

Choose the [private work desk](docs/private-workspace.md) when you want to flag changes to cited files on refresh or regenerate a separate manager brief and a personal agenda from the same records. [Decision note and desk comparison](https://github.com/niikei/agentic-pm/issues/148).

## Try a daily plan in your own checkout

Use Node.js 26 and an authenticated GitHub CLI with read access to the public Project. The v0.1.0 release ships the instructions. The following reviewed revision also includes the daily planner and its GraphQL query. Preview the instructions and inspect the [files at the pinned revision](https://github.com/niikei/agentic-pm/tree/8dde0e0de64a8ad12d0ddb098b63c45877845270/.agents/skills/github-project-cycle) before installation.

```sh
revision=8dde0e0de64a8ad12d0ddb098b63c45877845270
gh skill preview niikei/agentic-pm "github-project-cycle@$revision" --allow-hidden-dirs
gh skill install niikei/agentic-pm github-project-cycle --pin "$revision" --allow-hidden-dirs --agent codex --scope project
mise exec node@26.13.1 -- node .agents/skills/github-project-cycle/scripts/milestone-report.mjs vitejs/vite 1 36 --plan
```

Mise selects Node.js for this command. If Node.js 26 is already active, run the reporter directly with `node`. Look for the **Milestone work plan** heading, then follow an issue link and check it against [Vite’s milestone](https://github.com/vitejs/vite/milestone/36). A milestone with no open issues prints an explicit message. For your own roadmap, substitute its repository and numbers. For work without a milestone, start with the [Project query](.agents/skills/github-project-cycle/SKILL.md#generate-a-daily-plan). If the skill is already installed, follow the [update and rollback procedure](docs/agent-profiles.md#update-or-roll-back).

## Make project materials

Open the [personal task desk](reports/README.md#open-a-personal-task-desk) for next actions, deadlines, and pending questions. Browse the [report catalog](reports/README.md) for ready-to-run editions in English and Japanese, including a standalone outcomes brief for managers. Choose an HTML dashboard or a Markdown brief, preview them from the same offline sample, and fork a JSON definition to set the reader, language and sections.

Ask for a one-off deliverable or save a brief for the team's recurring work. The standalone [project-materials skill](.agents/skills/project-materials/SKILL.md) uses the same project records for different audiences and formats. For example, refresh a manager's Markdown note and a workbook WBS while preserving the chair's comments and formulas. Follow the [installation and two-meeting walkthrough](docs/project-materials.md).

Use the [design defaults](DESIGN.md) when adapting a dashboard or report for another reader.

## Getting started

Install [mise](https://mise.jdx.dev/getting-started.html) and clone this repository.
Review `mise.toml`, then run these commands from the repository root.

```sh
mise trust
mise install --locked
mise exec -- pnpm install --frozen-lockfile
mise exec -- pnpm check
```

See the [contributor guide](CONTRIBUTING.md) for tool decisions, commands, and the public review workflow.

To choose the next roadmap issue, [generate a prioritized work plan](docs/lifecycle.md#generate-an-executable-work-plan) from the milestone and Project.
