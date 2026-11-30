# Run a project cycle

Use a public GitHub repository, a public Project owned by the same user or
organization, and a milestone for the delivery. Add the repository to the
Project. In a fork, change the Project identifier in the
[task form](../.github/ISSUE_TEMPLATE/task.yml). Keep the Project's Status
field visible on a board. The [v0.1 parent issue](https://github.com/niikei/agentic-pm/issues/5)
shows the live work breakdown.

## Start with one outcome

In the browser, search the Project for the result you need. Open the matching
issue or choose **Issues → New issue → Project task** in the repository.
Describe who will use the result and how they can tell it works. Check the
Project and Status in the issue sidebar. Reading the board takes a browser;
creating an issue or changing its Project needs the corresponding GitHub access.

For example, a workshop needs a public schedule and a volunteer check-in
guide. With one owner and one review, both can be checkboxes on one issue.
Give each document its own issue when different people can deliver and
verify them independently. Keep drafting and proofreading as steps inside
each issue. Add a dependency when finishing one outcome really requires another.

If the morning room becomes unavailable, the schedule owner can prepare an
afternoon option while the guide owner rehearses check-in. Record one question on the schedule issue and link it from the
guide issue. “The afternoon room is available. May we change the advertised
time, and which accessibility contact may both documents use?”
The sponsor decides. On return, read the reply, check the approved time and
contact in both drafts, then publish through the usual review. The schedule
owner links the sponsor’s dated decision and the published schedule. If the
guide is still a draft, its owner records publication as the next action.

## Generate and review the work breakdown

Give the agent the [project-cycle skill](../.agents/skills/github-project-cycle/SKILL.md), the parent issue, the approved outcome and the constraints. Ask it to identify existing issues, propose independently verifiable deliverables and explain which can start now. Review the proposal against the existing tree before creating records.

In the browser, use **Add sub-issue** on the parent for accepted work. Attach each child to the milestone and Project. In the dependent issue's **Relationships** menu, choose **Blocked by** for a real prerequisite. The same records are available through `gh`. Verify each child's parent, milestone and board status after publication. Record corrections on the parent. [Worked example](https://github.com/niikei/agentic-pm/issues/15)

## Deliver and replan

1. Select an unblocked issue and move it to **In Progress**. For repository changes,
   create a branch, link the issue in the PR, and attach the check result.
2. If evidence changes the sequence, record the observation, decision,
   affected issue links and condition for reconsideration on the parent.
   Change the dependency relationship only when the actual prerequisite changes.
   Keep independent work moving. [Example decision](https://github.com/niikei/agentic-pm/issues/5#issuecomment-7205444551)
3. Verify the criteria before closing the issue. Check its Project status,
   the parent's sub-issue count and the dependent issue's open blockers. Follow the
   repository’s merge policy. The maintainer approves releases. [Contributor workflow](../CONTRIBUTING.md#public-review-workflow)

## Maintain the schedule

Use the [Roadmap](https://github.com/users/niikei/projects/1/views/3) during planning. It shows Project items with a **Schedule basis**. Open an issue to read the supporting decision. Work with no known date stays in [Issue triage](https://github.com/users/niikei/projects/1/views/2). Dependencies still determine what can start.

| Schedule basis | What belongs on the timeline                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Forecast       | A provisional window. Record the assumption on the issue, including when an agent proposed the estimate.                             |
| Confirmed      | An agreed meeting, deadline or delivery window. Link the decision. Changing an approved date requires the relevant owner's approval. |
| Check-in       | The date someone should look again, such as checking an upstream release. The delivery date can remain unknown.                      |

Set **Start date** and **Target date** for a window. For a single meeting or check-in, set only **Target date**. Keep distinct events on their own items when they have separate outcomes. Leave unknown endpoints empty. In an adopting Project, create the two Date fields and the single-select **Schedule basis**, add a Roadmap view filtered to `has:schedule-basis`, choose both axes under **Date fields**, then save the view. Verify a dated bar after reopening it. [GitHub's roadmap settings](https://docs.github.com/en/issues/planning-and-tracking-with-projects/customizing-views-in-your-project/customizing-the-roadmap-layout).

At intake or when the plan changes, update the existing item's fields in the Project sidebar. Record what changed and why on the issue. Clear a withdrawn date, and clear **Schedule basis** when both dates are unknown. At the next planning review, inspect elapsed forecasts and check-ins, record the outcome, and set another date only if the evidence supports it.

### When work finishes early

Verify the issue's acceptance criteria, record when the work finished and recheck the issues it unblocks. Start the next authorized, ready task in priority order, even if its forecast start is next week. Update the affected forecasts while the reason for the change is fresh.

For example, if an upstream fix arrives on Tuesday ahead of Friday's check-in, verify it on Tuesday and clear the check-in once its question is answered. If publication needs a manager's decision, leave publication pending, record the decision needed and continue with independent work. Keep any agreed release window for the release itself.

### Edit the schedule from the CLI

An agent with Project write access can make the same edits with GitHub CLI. Set `issue_url` to the issue being scheduled and `review_date` to its agreed check-in in `YYYY-MM-DD` format. Substitute the adopting Project's owner and number.

```sh
gh project item-edit 1 --owner niikei --url "$issue_url" --field "Target date" --value "$review_date"
gh project item-edit 1 --owner niikei --url "$issue_url" --field "Schedule basis" --value "Check-in"
gh project item-list 1 --owner niikei --query 'has:schedule-basis' --limit 100 --format json \
  --jq '.items[] | [.content.number, .title, .["start date"], .["target date"], .["schedule basis"]] | @tsv'
```

To withdraw a date, use the same edit command with `--clear` in place of `--value "$review_date"`. Re-read the issue's fields after a partial edit or retry. The [rollout issue](https://github.com/niikei/agentic-pm/issues/152) records a withdrawn forecast and the public-view verification.

## Generate a progress report

For a routine update, open the Project, read the issue titles and Status, and
open the relevant issue for its acceptance criteria, dependencies and latest
decision. An issue can show **In Progress** while it waits for a person.
For the total number of issues and pull requests, open the milestone. For
a dated handoff, link the evidence for each outcome. Identify the next
action, its owner and any decision needed from an approving role. Record an
unknown owner or approver when the issue and its evidence leave that open.

### Verify a milestone snapshot

Use an authenticated GitHub CLI with read access to the Project. From the
repository root, provide the repository, Project number and milestone number.

```sh
mise exec -- node scripts/milestone-report.mjs niikei/agentic-pm 1 2
```

The command reads live GitHub data and writes Markdown to standard output.
Each milestone issue appears once with its number and title, including issues
missing from the board. Follow the title to read the decision or acceptance criteria.
The Project status, open dependency count and sub-issue counts come from
GitHub. Closed totals cover every closure. Each closed row shows the reason GitHub supplies, or **reason unreported**. For a decision at an earlier date, use the [timestamped issue timeline](../.agents/skills/github-project-cycle/SKILL.md#recover-a-decision-at-a-past-date). External blockers such
as a pending login belong in the accompanying decision or handoff.

In planning mode, each PR link includes GitHub's aggregate check state for its current head commit and its review decision. Follow the PR to inspect failures, individual reviews and merge requirements. An unreported value means the API supplied no matching evidence.

The **Open PRs** column links implementation PRs in the same repository
and marks drafts. The report reads up to ten linked PRs per issue. Follow
**See issue** when GitHub has more links. Review and CI status are on the PR.

Review the output before sharing it. Include a dated snapshot when the reader
needs to reconstruct a decision, and link the verified PR, check run, blocker
and next action. [Published example](https://github.com/niikei/agentic-pm/issues/5#issuecomment-7199354981)

### Generate an executable work plan

You can run the plan against an existing public Project. For ranked work, use a single-select **Priority** field and order its options from highest to lowest. Without that field, the plan marks issues **Unranked** and orders them by issue number within each section. This Project uses High, Normal and Low. Put each deliverable's verifiable criteria under an **Acceptance criteria** heading on its issue, and use **Blocked by** for prerequisites.

```sh
mise exec -- node scripts/milestone-report.mjs niikei/agentic-pm 1 3 --plan
```

The plan reads open milestone issues. Within each section it uses the Project's option order, places unranked items last and breaks ties by issue number. The implementation queue gives a pickup or continuation step and quotes the issue's criteria. The other sections identify linked PRs, unresolved prerequisites, parent outcomes and issues that need triage. The child progress fraction counts closed sub-issues, including those closed as not planned. When all children have closed, review their closure reasons and verify the parent outcome against its acceptance criteria.

The queue recognizes the board's **Todo** and **In Progress** statuses. Review custom statuses, missing memberships and missing or complex acceptance criteria on the issue. The plan shows links to open PRs and blockers in the selected public repository. If the only open implementation PR is in another public repository, follow the issue to inspect it before starting work. Operators confirm decisions and permissions before acting.

For parent coordination, the plan reads the first ten child relationships in GitHub's order. Open children in the same repository are linked with their recorded blocker counts, including children assigned to another milestone or to none. Follow a child to confirm its outcome and scope before picking it up. Follow the parent for the complete list.

Change a priority or dependency on GitHub and rerun the command to replan. The [roadmap milestone](https://github.com/niikei/agentic-pm/milestone/3) and its [worked example](https://github.com/niikei/agentic-pm/issues/24) use the same records.

### Identify the next operator

The plan shows issue assignee counts and outstanding review request counts for each linked PR. Open the issue's **Assignees** or the PR's **Reviewers** to identify people and teams. An unassigned issue needs an owner for delivery. A PR with zero outstanding requests may already have reviews. Consult its review decision and requirements. These counts are omitted from the progress snapshot.

When work actually awaits a human decision, record the specific question and who has authority on the issue. Apply the optional `needs decision` label. The plan routes the issue to **Human decisions**, including when implementation checks have passed. An open prerequisite takes precedence and the decision remains visible. Remove the label after the authorized person records the outcome. Assignment and review requests do not grant merge or release authority.
