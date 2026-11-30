import { randomUUID } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { renderDesk } from "../reports/desk/html.mjs";
import { buildDesk } from "../reports/desk/model.mjs";
import { markdownText as md } from "../reports/writers/markdown.mjs";
import { forecastLabel, labels, meetingTime } from "./fields.mjs";
import { sourceStatus } from "./sources.mjs";
import {
  fieldSources,
  history,
  items,
  projects,
  transaction,
} from "./store.mjs";

function readField(db, record, field, sources, files) {
  if (!record[field]) return {};
  const event = sources.get(field);
  const citation = `${event.observed} · ${event.source}`;
  const status = event.file
    ? sourceStatus(db, record.project, event.file, files)
    : "current";
  if (status === "current") return { value: record[field], citation };
  const name = basename(event.file.path);
  const review =
    status === "changed"
      ? `「${name}」が更新されています。内容を再確認してから次の行動を決める。`
      : `「${name}」を参照できません。次の行動の根拠を確認する。`;
  return { review, citation };
}

export function workDesk(db, project, asOf) {
  const files = new Map();
  const names = new Map(projects(db).map((entry) => [entry.id, entry.name]));
  const records = items(db, project).filter(
    (record) => record.status !== "done" && record.status !== "reference",
  );
  const tasks = records.map((record) => {
    const target = `record-${record.project}_${record.item}`;
    const events = history(db, record.project, record.item);
    const sources = fieldSources(events);
    const action = readField(db, record, "nextAction", sources, files);
    const focus = readField(db, record, "focusDate", sources, files);
    const question = readField(db, record, "question", sources, files);
    const evidence = events.map((event) => ({
      date: event.observed,
      source: event.source,
      permalink: event.permalink,
      path: event.file?.path,
      changes: Object.keys(event.changes).map((key) => labels[key] ?? "件名"),
    }));
    return {
      id: `${names.get(record.project)} · ${record.project}/${record.item}`,
      title: record.title,
      target,
      url: `#${target}`,
      stage: record.status,
      owners: [],
      dueDate: record.dueDate,
      nextAction: action.value ?? action.review,
      actionSource: action.citation,
      focusDate: focus.value,
      focusSource: focus.citation,
      focusReview: focus.review && {
        date: record.focusDate,
        note: focus.review,
      },
      question: question.value?.text ?? question.value ?? question.review,
      questionOwner: question.value?.owner,
      questionSource: question.citation,
      needsDecision: Boolean(record.question),
      // A newer question can invalidate an earlier step. An explicit action
      // recorded with or after that question can proceed while it stays open.
      decisionBlocksAction:
        Boolean(record.question) &&
        events.findLastIndex(({ changes }) =>
          Object.hasOwn(changes, "question"),
        ) > events.findLastIndex(({ changes }) => changes.nextAction),
      meeting: record.meeting,
      meetingLabel: record.meeting && meetingTime(record.meeting),
      forecast: record.forecast && forecastLabel(record.forecast),
      estimate: record.estimate,
      followUp: record.followUp,
      hypothesis: record.hypothesis,
      evidence,
      unassignedProject: record.project === "inbox",
    };
  });
  const desk = buildDesk({
    project: project ? names.get(project) : "全案件",
    asOf,
    items: tasks,
  });
  desk.followUps = desk.tasks
    .filter((task) => task.followUp)
    .sort((a, b) => a.followUp.localeCompare(b.followUp));
  desk.meetings = desk.tasks
    .filter(
      (task) =>
        task.meeting &&
        Date.parse(task.meeting.end ?? task.meeting.start) >= Date.parse(asOf),
    )
    .sort((a, b) => Date.parse(a.meeting.start) - Date.parse(b.meeting.start));
  return desk;
}

export function agenda(desk, all = false, hasBoards = false) {
  const lines = [
    `# ${md(desk.project)}の仕事メモ`,
    "",
    `基準日 · ${desk.today} JST`,
    "",
  ];
  const describe = (task, value) =>
    `- **${md(task.title)}** （${md(task.id)}） · ${md(value)}`;
  let shortened = false;
  function actionRow(task) {
    const sources = new Set([task.actionSource]);
    if (task.focusDate === desk.today) sources.add(task.focusSource);
    const why = [...sources].filter(Boolean).join(" ／ ");
    return describe(
      task,
      [task.nextAction, task.dueDate && `期限 ${task.dueDate}`, why]
        .filter(Boolean)
        .join(" · "),
    );
  }
  function section(title, rows, empty) {
    const visible = all ? rows : rows.slice(0, 3);
    lines.push(`## ${title}`, "", ...(rows.length ? visible : [empty]), "");
    if (rows.length > visible.length) {
      shortened = true;
      lines.push(`ほか${rows.length - visible.length}件`, "");
    }
  }
  section(
    hasBoards ? "私用デスクに記録した次の行動" : "次にやること",
    desk.next ? [actionRow(desk.next)] : [],
    "着手できる次の行動は未記録です。",
  );
  if (desk.nextReason) lines.push(desk.nextReason, "");
  const reviewFocus = desk.tasks.filter(
    (t) => t.focusReview?.date === desk.today,
  );
  if (reviewFocus.length)
    section(
      "本日の優先指定を再確認",
      reviewFocus.map((t) =>
        describe(t, `${t.focusReview.note} · ${t.focusSource}`),
      ),
    );
  if (desk.actionable.length > 1)
    section("ほかに着手できる作業", desk.actionable.slice(1).map(actionRow));
  const datedReminders = [];
  const undatedIntake = [];
  for (const task of desk.tasks) {
    const [date] = [task.followUp, task.dueDate]
      .filter((value) => value && value <= desk.today)
      .sort();
    if (date) datedReminders.push({ task, date });
    else if (task.unassignedProject) undatedIntake.push(task);
  }
  datedReminders.sort((a, b) => a.date.localeCompare(b.date));
  section(
    "忘れそうな確認",
    [...datedReminders.map(({ task }) => task), ...undatedIntake].map((t) =>
      describe(
        t,
        [
          t.followUp && `確認日 ${t.followUp}`,
          t.dueDate && `期限 ${t.dueDate}`,
          t.unassignedProject && "案件未整理",
          t.question,
        ]
          .filter(Boolean)
          .join(" ／ "),
      ),
    ),
    "確認日や確定期限を迎えた作業、案件未整理の作業はありません。",
  );
  section(
    "時間の見積もり",
    desk.tasks.filter((t) => t.estimate).map((t) => describe(t, t.estimate)),
    "作業時間の見積もりは未記録です。",
  );
  const forecasts = desk.tasks.filter((task) => task.forecast);
  if (forecasts.length)
    section(
      "仮の見通し",
      forecasts.map((task) => describe(task, task.forecast)),
    );
  section(
    "会議の予定",
    desk.meetings.map((task) => describe(task, task.meetingLabel)),
    "今後の会議時刻は未記録です。",
  );
  section(
    "確認事項",
    desk.questions.map((t) =>
      describe(
        t,
        [
          t.question,
          `確認先 · ${t.questionOwner ?? "未記録"}`,
          t.followUp && `確認日 ${t.followUp}`,
          t.questionSource,
        ]
          .filter(Boolean)
          .join(" ／ "),
      ),
    ),
    "確認事項は未記録です。",
  );
  const waiting = desk.tasks.filter(
    (t) => t.stage === "waiting" && !t.question,
  );
  if (waiting.length)
    section(
      "待機中の作業",
      waiting.map((t) =>
        describe(
          t,
          t.followUp ? `確認日 ${t.followUp}` : "確認事項・確認先は未記録",
        ),
      ),
    );
  section(
    "関係者についての仮説",
    desk.tasks
      .filter((t) => t.hypothesis)
      .map((t) => describe(t, t.hypothesis)),
    "根拠をたどれる仮説は未記録です。",
  );
  if (shortened)
    lines.push(
      "全件は `agenda --all`、案件別は `agenda PROJECT` で確認できます。",
      "",
    );
  return lines.join("\n");
}

export function managerBrief(db, project, asOf, onWithhold = () => {}) {
  const files = new Map();
  const lines = [
    "# 進捗報告",
    "",
    `作成日 · ${new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date(asOf))}`,
    "",
  ];
  const updates = [];
  for (const record of items(db, project)) {
    if (record.project === "inbox" || !record.managerUpdate) continue;
    const events = history(db, record.project, record.item);
    // Later changes can invalidate an earlier reader-ready statement.
    const last = events.at(-1);
    const status = last.changes.managerUpdate
      ? last.file
        ? sourceStatus(db, record.project, last.file, files)
        : "current"
      : "later item update";
    if (status !== "current") {
      onWithhold({
        project: record.project,
        item: record.item,
        reason: status,
      });
      continue;
    }
    updates.push({ date: last.observed, text: last.changes.managerUpdate });
  }
  updates.sort((a, b) => b.date.localeCompare(a.date));
  for (const { date, text } of updates) lines.push(`- ${date} · ${md(text)}`);
  if (!updates.length) lines.push("今回の報告に掲載する更新はありません。");
  return `${lines.join("\n")}\n`;
}

export function publishView(
  db,
  directory,
  edition,
  project,
  asOf = new Date().toISOString(),
  onWithhold,
) {
  return transaction(db, () => {
    const contents =
      edition === "manager"
        ? managerBrief(db, project, asOf, onWithhold)
        : renderDesk(workDesk(db, project, asOf));
    const extension = edition === "manager" ? "md" : "html";
    const destination = join(
      directory,
      `${edition}${project ? `-p-${project}` : ""}.${extension}`,
    );
    const temp = join(directory, `.${randomUUID()}.tmp`);
    try {
      writeFileSync(temp, contents, { flag: "wx", mode: 0o600 });
      renameSync(temp, destination);
    } finally {
      rmSync(temp, { force: true });
    }
    return destination;
  });
}
