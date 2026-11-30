import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  boardAgenda,
  linkBoard,
  linkedBoards,
  unlinkBoard,
} from "../workspace/boards.mjs";
import { confirmMove, noteChanges } from "../workspace/changes.mjs";
import { capture, publishCaptured, scanNotes } from "../workspace/intake.mjs";
import { exportBundle } from "../workspace/okf.mjs";
import { inspectSource, locate, reviewSources } from "../workspace/sources.mjs";
import {
  applyEvents,
  history,
  init,
  items,
  openWorkspace,
  projects,
  register,
} from "../workspace/store.mjs";
import { refreshBundle } from "../workspace/vault.mjs";
import {
  agenda,
  managerBrief,
  publishView,
  workDesk,
} from "../workspace/views.mjs";

const meeting = new URL("../workspace/examples/meeting.json", import.meta.url);
const events = JSON.parse(readFileSync(meeting, "utf8"));
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "agentic-pm-"));
  const desk = join(dir, "Private desk");
  init(desk);
  const db = openWorkspace(desk);
  t.after(() => {
    db.close();
    rmSync(dir, { force: true, recursive: true });
  });
  return { dir, desk, db };
}

test("register scattered folders and preserve shared vault ambiguity", (t) => {
  const { dir, desk, db } = fixture(t);
  const repo = join(dir, "Code");
  const vault = join(dir, "会議 notes");
  const ordinary = join(dir, "Delivery");
  for (const path of [
    repo,
    vault,
    ordinary,
    join(repo, ".git"),
    join(vault, ".obsidian"),
  ])
    mkdirSync(path);
  register(db, "pilot", "試行", [repo, vault]);
  register(db, "ops", "運用", [ordinary, vault]);
  register(db, "ops", "運用", [ordinary]);
  const note = join(vault, "朝会.md");
  const original = "---\ntags: [daily]\n---\n\n# 朝会\n\n[[手書き]]\n";
  writeFileSync(note, original);
  assert.deepEqual(locate(db, note), ["ops", "pilot"]);
  assert.deepEqual(locate(db, ordinary), ["ops"]);
  assert.deepEqual(locate(db, desk), []);
  assert.equal(
    projects(db).find((project) => project.id === "ops").roots.length,
    2,
  );
  assert.equal(readFileSync(note, "utf8"), original);
  assert.throws(() => init(join(repo, "private")), /Git checkout/);
  assert.throws(() => init(vault), /EEXIST/);
});

test("apply a private batch once, reject stale revisions and roll back partial batches", (t) => {
  const { db } = fixture(t);
  register(db, "pilot", "試行", []);
  assert.equal(applyEvents(db, events)[0].revision, 1);
  assert.ok(applyEvents(db, events).every((result) => result.replay));
  const next = {
    ...events[0],
    event: "revised-date",
    base: 1,
    changes: { dueDate: null, question: "再調整日は？" },
  };
  assert.throws(
    () => applyEvents(db, [next, { ...events[0], event: "stale-write" }]),
    /reconcile/,
  );
  assert.equal(history(db, "pilot", "reader-test").length, 1);
  assert.throws(
    () => applyEvents(db, [{ ...next, changes: { dueDate: "2026-02-30" } }]),
    /date/,
  );
  assert.throws(
    () => applyEvents(db, [{ ...events[0], source: "other" }]),
    /already used/,
  );
  applyEvents(db, [next]);
  const [item] = items(db, "pilot");
  assert.equal(item.dueDate, null);
  assert.equal(item.estimate, events[0].changes.estimate);
  assert.equal(item.revision, 2);
  assert.equal(history(db, "pilot", "reader-test").length, 2);
});

test("PowerShell-compatible CLI opens a BOM-encoded update and exports scoped notes alongside an existing vault", (t) => {
  const { dir, desk } = fixture(t);
  const cli = fileURLToPath(new URL("../workspace/cli.mjs", import.meta.url));
  const run = (...args) => {
    const result = spawnSync(process.execPath, [cli, desk, ...args], {
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const file = join(dir, "会議 copy.json");
  writeFileSync(file, `\uFEFF${JSON.stringify(events)}`);
  run("register", "pilot", "試行", dir);
  run("apply", file);
  assert.equal(JSON.parse(run("items", "pilot")).length, 1);
  const bundle = join(dir, "作業記録");
  run("okf", bundle, "pilot");
  const page = readFileSync(join(bundle, "p-pilot_i-reader-test.md"), "utf8");
  assert.match(page, /^---\ntype: Work Item/);
  assert.match(page, /\[\^review-request\]/);
  assert.match(page, /urn:agentic-pm:event:review-request/);
  assert.doesNotMatch(page, /unassigned-question/);
  assert.match(
    readFileSync(join(bundle, "index.md"), "utf8"),
    /okf_version: "0.3"/,
  );
  const db = openWorkspace(desk);
  try {
    assert.throws(() => exportBundle(db, bundle), /EEXIST/);
  } finally {
    db.close();
  }
});

test("desk, agenda, and manager views respect evidence, audience and project scope", (t) => {
  const { dir, db } = fixture(t);
  register(db, "pilot", "試行", []);
  applyEvents(db, events);
  const asOf = "2026-12-01T00:00:00Z";
  const desk = workDesk(db, undefined, asOf);
  assert.equal(desk.tasks.length, 2);
  assert.equal(desk.next.title, events[0].changes.title);
  assert.equal(desk.followUps[0].followUp, "2026-11-30");
  const memo = agenda(desk);
  assert.match(memo, /案件未整理/);
  assert.match(memo, /約半日/);
  assert.doesNotMatch(memo, /上司.*(欲しい|期待している)/);
  const scoped = workDesk(db, "pilot", asOf);
  assert.equal(scoped.tasks.length, 1);
  const html = readFileSync(
    publishView(db, dir, "desk", "pilot", asOf),
    "utf8",
  );
  assert.ok(html.includes(`href="#${scoped.next.target}"`));
  assert.ok(html.includes(`<details id="${scoped.next.target}">`));
  assert.match(html, /根拠と変更履歴/);
  assert.match(html, /定例会議事録、決定事項2/);
  assert.doesNotMatch(html, /金曜の打合せ/);
  const brief = managerBrief(db, undefined, asOf);
  assert.match(brief, /対象を初回利用者に絞った/);
  assert.doesNotMatch(
    brief,
    /架空の|約半日|reader-test|案件未整理|打合せ|https?:/,
  );
  applyEvents(db, [
    {
      ...events[0],
      event: "postponed",
      base: 1,
      changes: {
        dueDate: null,
        question: "日程を再確認する",
        hypothesis: "仮説のみ",
      },
    },
  ]);
  assert.doesNotMatch(managerBrief(db, "pilot", asOf), /12月2日|仮説のみ/);
  assert.equal(workDesk(db, "pilot", asOf).next, undefined);
  assert.match(agenda(workDesk(db, "pilot", asOf)), /仮説のみ/);
  const nextAction = "回答を待つ間に初稿を作る";
  applyEvents(db, [
    {
      ...events[0],
      event: "draft-while-waiting",
      base: 2,
      changes: { nextAction },
    },
  ]);
  const resumed = workDesk(db, "pilot", asOf);
  assert.equal(resumed.next.nextAction, nextAction);
  assert.equal(resumed.questions[0].question, "日程を再確認する");
  assert.match(
    agenda(resumed),
    /次にやること\n\n[^\n]*回答を待つ間に初稿を作る/,
  );
  assert.ok(
    readFileSync(publishView(db, dir, "desk", "pilot", asOf), "utf8").includes(
      `<h3>${nextAction}</h3>`,
    ),
  );
  applyEvents(db, [
    {
      ...events[0],
      event: "result",
      base: 3,
      changes: { status: "done", managerUpdate: "読み合わせが完了した。" },
    },
  ]);
  assert.equal(workDesk(db, "pilot", asOf).tasks.length, 0);
  assert.match(managerBrief(db, "pilot", asOf), /読み合わせが完了した/);
});

test("review only selected evidence, retain independent item revisions and reject stale intake", (t) => {
  const { db, dir } = fixture(t);
  const vault = join(dir, "vault");
  mkdirSync(vault);
  register(db, "pilot", "試行", [vault]);
  register(db, "ops", "運用", [vault]);
  register(db, "other", "別件", []);
  const note = join(vault, "会議.md");
  writeFileSync(note, "First meeting");
  const one = inspectSource(db, note);
  assert.deepEqual(one.candidates, ["ops", "pilot"]);
  const a = { ...events[0], file: one.file };
  const b = { ...events[0], project: "ops", event: "ops-cites" };
  applyEvents(db, [a, { ...b, file: one.file }]);
  assert.deepEqual(reviewSources(db), { checkedFiles: 1, attention: [] });
  assert.throws(
    () => applyEvents(db, [{ ...a, project: "other", event: "wrong-project" }]),
    /registered roots/,
  );
  writeFileSync(note, "New meeting");
  assert.equal(reviewSources(db).attention.length, 2);
  assert.throws(
    () => applyEvents(db, [{ ...a, event: "stale-input", base: 1 }]),
    /changed since/,
  );
  assert.ok(applyEvents(db, [a])[0].replay);
  const two = inspectSource(db, note);
  const revised = {
    ...a,
    event: "new-minutes",
    base: 1,
    file: two.file,
    changes: { title: "Revised task", question: "Date confirmed?" },
  };
  applyEvents(db, [revised]);
  const staleFields = reviewSources(db, "pilot").attention[0].fields;
  assert.ok(staleFields.includes("dueDate"));
  assert.ok(!staleFields.includes("title"));
  applyEvents(db, [
    {
      ...revised,
      event: "reviewed-rest",
      base: 2,
      changes: { ...a.changes, title: "Revised task" },
    },
  ]);
  assert.deepEqual(
    reviewSources(db).attention.map((row) => [row.project, row.status]),
    [["ops", "changed"]],
  );
  assert.equal(reviewSources(db, "pilot").attention.length, 0);
  rmSync(note);
  assert.equal(reviewSources(db, "pilot").attention[0].status, "missing");
  assert.equal(history(db, "pilot", a.item).length, 3);
  assert.doesNotMatch(
    managerBrief(db, undefined, "2026-12-01T00:00:00Z"),
    /会議\.md|sha256/,
  );
});

test("a fresh session can recover from a closed workspace copy using its private entry point", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agentic-resume-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const cli = fileURLToPath(new URL("../workspace/cli.mjs", import.meta.url));
  const original = join(dir, "work desk");
  const restored = join(dir, "restored desk");
  const run = (entry, desk, ...args) =>
    spawnSync(process.execPath, [entry, desk, ...args], { encoding: "utf8" });
  assert.equal(run(cli, original, "init").status, 0);
  assert.equal(run(cli, original, "register", "pilot", "試行").status, 0);
  assert.equal(run(cli, original, "apply", fileURLToPath(meeting)).status, 0);
  cpSync(original, restored, { recursive: true });
  const guide = readFileSync(join(restored, "AGENTS.md"), "utf8");
  const recovered = JSON.parse(guide.match(/```json\n([^\n]+)\n```/)[1]);
  assert.equal(recovered, cli);
  assert.match(run(recovered, restored, "agenda").stdout, /案内文の読み合わせ/);
  assert.match(
    run(recovered, restored, "history", "pilot", "reader-test").stdout,
    /review-request/,
  );
  writeFileSync(join(restored, "AGENTS.md"), "My hand-edited guide.");
  assert.equal(run(cli, restored, "guide").status, 1);
  assert.equal(
    readFileSync(join(restored, "AGENTS.md"), "utf8"),
    "My hand-edited guide.",
  );
});

test("hosted Windows routes a selected Unicode file on another drive", {
  skip:
    process.platform !== "win32" || process.env.AGENTIC_PM_CROSS_DRIVE !== "1",
}, (t) => {
  const local = mkdtempSync(join(process.env.LOCALAPPDATA, "agentic-local-"));
  const remote = mkdtempSync(join(process.env.RUNNER_TEMP, "agentic-other-"));
  t.after(() => {
    rmSync(local, { force: true, recursive: true });
    rmSync(remote, { force: true, recursive: true });
  });
  assert.notEqual(
    parse(local).root.toLowerCase(),
    parse(remote).root.toLowerCase(),
    "The hosted trial needs two drive letters.",
  );
  const desk = join(local, "Private desk");
  init(desk);
  const db = openWorkspace(desk);
  try {
    const vault = join(remote, "共有 ノート");
    mkdirSync(vault);
    const note = join(vault, "定例.md");
    writeFileSync(note, "# 定例\n\nReading session confirmed.\n");
    register(db, "pilot", "試行", [local, vault]);
    const receipt = inspectSource(db, note);
    assert.deepEqual(receipt.candidates, ["pilot"]);
    applyEvents(db, [{ ...events[0], file: receipt.file }]);
    assert.equal(reviewSources(db).checkedFiles, 1);
    assert.deepEqual(reviewSources(db).attention, []);
    assert.ok(
      readFileSync(publishView(db, desk, "desk", "pilot"), "utf8").includes(
        events[0].changes.title,
      ),
    );
  } finally {
    db.close();
  }
});

test("a shared calendar supplies a zoned meeting without assigning a deadline or guessing the project", (t) => {
  const { db, dir } = fixture(t);
  const root = join(dir, "calendar");
  mkdirSync(root);
  const file = join(root, "appointment.txt");
  writeFileSync(file, "10:30 to 11:00 JST on December 2");
  register(db, "inbox", "未整理", [root]);
  register(db, "pilot", "試行", []);
  const receipt = inspectSource(db, file);
  assert.equal(receipt.shared, true);
  assert.deepEqual(receipt.candidates, []);
  const meeting = {
    start: "2026-12-02T01:30:00Z",
    end: "2026-12-02T11:00:00+09:00",
  };
  const entry = {
    ...events[1],
    file: receipt.file,
    changes: { ...events[1].changes, meeting },
  };
  applyEvents(db, [entry]);
  const asOf = "2026-12-02T01:40:00Z";
  const scene = workDesk(db, undefined, asOf);
  assert.equal(scene.meetings.length, 1);
  assert.equal(scene.meetings[0].offset, null);
  assert.ok(scene.datesUnknown);
  assert.match(agenda(scene), /10[:時]30.*11[:時]00.*JST/);
  assert.equal(
    workDesk(db, undefined, "2026-12-02T02:01:00Z").meetings.length,
    0,
  );
  assert.throws(
    () =>
      applyEvents(db, [
        {
          ...entry,
          event: "invalid-end",
          base: 1,
          changes: { meeting: { start: meeting.start, end: meeting.start } },
        },
      ]),
    /follow/,
  );
  assert.throws(
    () =>
      applyEvents(db, [
        {
          ...entry,
          event: "unknown-zone",
          base: 1,
          changes: { meeting: { start: "2026-12-02T10:30:00" } },
        },
      ]),
    /instant/,
  );
  const assigned = { ...entry, project: "pilot", event: "assign-meeting" };
  applyEvents(db, [
    assigned,
    { ...entry, event: "close-inbox", base: 1, changes: { status: "done" } },
  ]);
  assert.equal(workDesk(db, undefined, asOf).meetings.length, 1);
  assert.deepEqual(reviewSources(db).attention, []);
  assert.doesNotMatch(managerBrief(db, undefined, asOf), /10:30/);
});

test("the personal desk checks the source of the next action independently of later updates", (t) => {
  const { db, dir, desk } = fixture(t);
  const source = join(dir, "Retry-check.csv");
  register(db, "pilot", "Pilot", [dir]);
  writeFileSync(source, "2,1,0");
  const original = {
    ...events[0],
    file: inspectSource(db, source).file,
    changes: {
      title: "Review preparation",
      status: "ready",
      nextAction: "Report zero duplicates.",
    },
  };
  applyEvents(db, [
    original,
    {
      ...events[0],
      event: "meeting-set",
      base: 1,
      changes: { summary: "Review tomorrow." },
    },
  ]);
  const view = () => workDesk(db, "pilot", "2026-12-03T10:00:00Z");
  assert.equal(view().next.nextAction, original.changes.nextAction);
  writeFileSync(source, "2,2,1");
  assert.match(agenda(view()), /Retry-check\.csv.*再確認/);
  const html = readFileSync(publishView(db, desk, "desk", "pilot"), "utf8");
  assert.ok(html.includes(`<h3>${view().next.nextAction}</h3>`));
  assert.doesNotMatch(agenda(view()), /Report zero duplicates/);
  rmSync(source);
  assert.match(view().next.nextAction, /参照できません/);
  writeFileSync(source, "2,1,0");
  assert.equal(view().next.nextAction, original.changes.nextAction);
  applyEvents(db, [
    {
      ...events[0],
      event: "operator-action",
      base: 2,
      changes: { nextAction: "Ask the reviewer." },
    },
  ]);
  rmSync(source);
  assert.equal(view().next.nextAction, "Ask the reviewer.");
  assert.equal(history(db, "pilot", original.item).length, 3);
});

test("manager regeneration withholds stale or missing evidence and lists affected items only to the operator", (t) => {
  const { dir, db } = fixture(t);
  register(db, "pilot", "試行", [dir]);
  const note = join(dir, "minutes.md");
  writeFileSync(note, "Confirmed draft one");
  const source = inspectSource(db, note);
  const first = { ...events[0], file: source.file };
  const other = {
    ...events[0],
    event: "independent",
    item: "other",
    changes: {
      title: "Internal only",
      status: "done",
      managerUpdate: "Another verified outcome",
    },
  };
  applyEvents(db, [first, other]);
  const asOf = "2026-11-28T04:00:00Z";
  assert.match(managerBrief(db, "pilot", asOf), /初回利用者/);
  writeFileSync(note, "Decision changed");
  const held = [];
  const brief = managerBrief(db, "pilot", asOf, (row) => held.push(row));
  assert.deepEqual(held, [
    { project: "pilot", item: first.item, reason: "changed" },
  ]);
  assert.match(brief, /Another verified outcome/);
  assert.doesNotMatch(
    brief,
    /初回利用者|minutes\.md|reader-test|changed|Internal only/,
  );
  applyEvents(db, [
    {
      ...first,
      base: 1,
      event: "rechecked",
      file: inspectSource(db, note).file,
      changes: { managerUpdate: "Rechecked outcome" },
    },
  ]);
  assert.match(managerBrief(db, "pilot", asOf), /Rechecked outcome/);
  rmSync(note);
  const path = publishView(db, dir, "manager", "pilot", asOf, (row) =>
    held.push(row),
  );
  assert.equal(held.at(-1).reason, "missing");
  assert.doesNotMatch(readFileSync(path, "utf8"), /Rechecked outcome|missing/);
});

test("refresh a bound OKF project in place, preserve material outside generated text and isolate conflicts", (t) => {
  const { dir, db } = fixture(t);
  register(db, "pilot", "試行", []);
  applyEvents(db, events);
  const target = join(dir, "Knowledge");
  const filename = "p-pilot_i-reader-test.md";
  const page = join(target, filename);
  const first = refreshBundle(db, target, "pilot");
  assert.deepEqual(first.written, [filename, "index.md"]);
  assert.deepEqual(refreshBundle(db, target, "pilot").written, []);
  const personal = "\n## 手書きメモ\n\n[[Original wording]]\n";
  appendFileSync(page, personal);
  writeFileSync(join(target, "Daily.md"), "Private daily note");
  const revise = (event, base, title) =>
    applyEvents(db, [{ ...events[0], event, base, changes: { title } }]);
  revise("new-title", 1, "Revised title");
  assert.deepEqual(refreshBundle(db, target, "pilot").conflicts, []);
  const revised = readFileSync(page, "utf8");
  assert.ok(revised.endsWith(personal));
  assert.match(revised, /# Revised title/);
  assert.equal(
    readFileSync(join(target, "Daily.md"), "utf8"),
    "Private daily note",
  );
  const withProperty = revised.replace(
    "type: Work Item",
    "x-team-tag: Review\ntype: Work Item",
  );
  writeFileSync(page, withProperty);
  revise("newer-title", 2, "Later title");
  assert.deepEqual(refreshBundle(db, target, "pilot").conflicts, [
    { name: filename, reason: "edited" },
  ]);
  assert.equal(readFileSync(page, "utf8"), withProperty);
  assert.doesNotMatch(readFileSync(first.index, "utf8"), /Later title/);
  rmSync(page);
  assert.equal(
    refreshBundle(db, target, "pilot").conflicts[0].reason,
    "removed",
  );
  assert.throws(() => refreshBundle(db, target, "inbox"), /project changed/);
  const ordinary = join(dir, "Existing notes");
  mkdirSync(ordinary);
  assert.throws(() => refreshBundle(db, ordinary, "pilot"), /EEXIST/);
});

test("the private morning agenda honors a dated choice across projects and keeps the decision with its question", (t) => {
  const { db, dir, desk } = fixture(t);
  register(db, "pilot", "試行", []);
  register(db, "ops", "運営", []);
  const intake = [
    events[0],
    {
      ...events[0],
      project: "ops",
      item: "map",
      event: "draft-map",
      changes: {
        title: "雨天配置図",
        status: "ready",
        nextAction: "動線を描く",
      },
    },
    {
      ...events[0],
      project: "ops",
      item: "send",
      event: "send-map",
      changes: {
        title: "配置図配布",
        status: "waiting",
        focusDate: "2026-12-01",
        question: { text: "配ってよいか", owner: "会場係" },
      },
    },
  ];
  applyEvents(db, intake);
  const priority = {
    ...intake[1],
    event: "priority-today",
    base: 1,
    observed: "2026-12-01",
    source: "朝会・本日の優先",
    changes: { focusDate: "2026-12-01" },
  };
  applyEvents(db, [priority]);
  assert.equal(applyEvents(db, [priority])[0].replay, true);
  const during = workDesk(db, undefined, "2026-12-01T14:59:59Z");
  assert.equal(during.next.title, "雨天配置図");
  assert.match(during.nextReason, /本日の優先/);
  const memo = agenda(during);
  for (const phrase of [
    "朝会・本日の優先",
    "動線を描く",
    "ほかに着手できる作業",
    "期限 2026-12-02",
    "確認先 · 会場係",
  ])
    assert.ok(memo.includes(phrase));
  assert.doesNotMatch(
    managerBrief(db, undefined, "2026-12-01T14:59:59Z"),
    /会場係|朝会・本日の優先/,
  );
  const html = readFileSync(
    publishView(db, desk, "desk", undefined, "2026-12-01T14:59:59Z"),
    "utf8",
  );
  assert.match(html, /<h3>動線を描く<\/h3>/);
  assert.match(html, /確認先 会場係/);
  const target = join(dir, "export");
  exportBundle(db, target, "ops");
  assert.match(
    readFileSync(join(target, "p-ops_i-send.md"), "utf8"),
    /配ってよいか（確認先 · 会場係）/,
  );
  const tomorrow = workDesk(db, undefined, "2026-12-01T15:00:00Z");
  assert.equal(tomorrow.next.title, intake[0].changes.title);
  assert.ok(tomorrow.actionable.some((t) => t.title === "雨天配置図"));
  applyEvents(db, [
    {
      ...intake[2],
      event: "new-question",
      base: 1,
      changes: { question: "会場はどこか" },
    },
  ]);
  const updated = agenda(workDesk(db, "ops", "2026-12-02T00:00:00Z"));
  assert.match(updated, /会場はどこか.*確認先 · 未記録/);
  assert.doesNotMatch(updated, /会場係/);
});

test("the agenda keeps asynchronous check-ins visible before their date", (t) => {
  const { db } = fixture(t);
  register(db, "pilot", "試行", []);
  for (const [item, question] of [
    ["review", { text: "配布できるか", owner: "担当者" }],
    ["delivery", undefined],
  ]) {
    applyEvents(db, [
      {
        ...events[0],
        item,
        event: item,
        changes: {
          title: item,
          status: "waiting",
          followUp: "2026-12-04",
          ...(question && { question }),
        },
      },
    ]);
  }
  const memo = agenda(workDesk(db, "pilot", "2026-12-01T01:00:00Z"));
  assert.match(memo, /## 確認事項\n/);
  assert.match(memo, /配布できるか.*確認先 · 担当者.*確認日 2026-12-04/);
  assert.match(memo, /delivery[^\n]*確認日 2026-12-04/);
  assert.match(
    memo,
    /確認日や確定期限を迎えた作業、案件未整理の作業はありません/,
  );
  assert.match(memo, /今後の会議時刻は未記録/);
});

test("a changed or missing priority or decision source cannot silently guide the next operator", (t) => {
  const { db, dir } = fixture(t);
  register(db, "pilot", "試行", [dir]);
  const note = join(dir, "meeting.md");
  writeFileSync(note, "Decision at the morning meeting.");
  const file = inspectSource(db, note, "pilot").file;
  applyEvents(db, [
    events[0],
    {
      ...events[0],
      event: "add-task",
      item: "second",
      changes: { title: "次の草案", status: "ready", nextAction: "作図する" },
    },
    {
      ...events[0],
      event: "prioritize",
      item: "second",
      base: 1,
      file,
      changes: { focusDate: "2026-12-01" },
    },
    {
      ...events[0],
      event: "ask-lead",
      item: "decision",
      file,
      changes: {
        title: "承認",
        status: "waiting",
        question: { text: "送付可否", owner: "リーダー" },
      },
    },
  ]);
  const state = () => workDesk(db, "pilot", "2026-12-01T00:00:00Z");
  assert.equal(state().next.title, "次の草案");
  writeFileSync(note, "Revised at lunch.");
  assert.equal(state().next.title, events[0].changes.title);
  assert.match(agenda(state()), /本日の優先指定を再確認/);
  assert.doesNotMatch(agenda(state()), /リーダー|送付可否/);
  rmSync(note);
  assert.match(agenda(state()), /参照できません/);
});

test("a portfolio check-in shows a bounded sample, explains ties and retains a complete agenda", (t) => {
  const { db } = fixture(t);
  register(db, "pilot", "試行", []);
  const entries = Array.from({ length: 8 }, (_, i) => ({
    ...events[0],
    event: `record-${i}`,
    item: `task-${i}`,
    changes: {
      title: `Task ${i}`,
      status: "ready",
      nextAction: "Start review",
      estimate: `Estimate ${i}`,
    },
  }));
  applyEvents(db, entries);
  const desk = workDesk(db, undefined, "2026-11-28T00:00:00Z");
  const short = agenda(desk),
    full = agenda(desk, true);
  assert.match(short, /同じ期限条件で着手できる作業が8件/);
  assert.match(short, /ほか5件/);
  assert.doesNotMatch(short, /Estimate 7/);
  assert.match(short, /agenda --all/);
  assert.match(full, /Estimate 7/);
  assert.match(full, /ほかに着手できる作業/);
  assert.doesNotMatch(full, /ほか5件/);
  applyEvents(db, [
    {
      ...entries[7],
      event: "commit-date",
      base: 1,
      changes: { dueDate: "2026-11-30" },
    },
  ]);
  assert.match(
    agenda(workDesk(db, undefined, "2026-11-28T00:00:00Z")),
    /期限が最も早い/,
  );
});

test("compact reminders surface the earliest missed check before newer deadlines and undated intake", (t) => {
  const { db } = fixture(t);
  register(db, "pilot", "Pilot", []);
  const plans = [
    ["a", { dueDate: "2026-12-16", followUp: "2026-11-28" }],
    ["b", { dueDate: "2026-11-28" }],
    ["c", { dueDate: "2026-11-28", followUp: "2026-11-27" }],
    ["z", { followUp: "2026-11-23" }],
  ];
  applyEvents(db, [
    ...plans.map(([item, dates]) => ({
      ...events[0],
      item,
      event: item,
      changes: { title: item, status: "waiting", ...dates },
    })),
    { ...events[1], changes: { title: "Undated intake", status: "waiting" } },
  ]);
  const desk = workDesk(db, undefined, "2026-11-28T00:00:00Z");
  const section = (full) =>
    agenda(desk, full).split("## 忘れそうな確認")[1].split("##")[0];
  const short = section(false);
  assert.deepEqual(
    [...short.matchAll(/\*\*(.*?)\*\*/g)].map((match) => match[1]),
    ["z", "c", "b"],
  );
  assert.match(short, /ほか2件/);
  assert.match(section(true), /\*\*a\*\*[\s\S]*\*\*Undated intake\*\*/);
});

test("private evidence can open an explicit permalink while the manager draft stays self-contained", (t) => {
  const { dir, db } = fixture(t);
  register(db, "pilot", "試行", [dir]);
  const file = join(dir, "private note.md");
  writeFileSync(file, "Source detail");
  const update = {
    ...events[0],
    file: inspectSource(db, file).file,
    permalink: "https://github.com/example/pilot/issues/12#issuecomment-3",
  };
  for (const permalink of [
    "local-note.md",
    "file:///example",
    "https://example:password@example.org/",
  ]) {
    assert.throws(
      () => applyEvents(db, [{ ...update, permalink }]),
      /permalink/,
    );
  }
  applyEvents(db, [update]);
  const desk = readFileSync(publishView(db, dir, "desk", "pilot"), "utf8");
  assert.ok(desk.includes(`href="${update.permalink}"`));
  assert.match(desk, /private note\.md/);
  const folder = join(dir, "Bundle");
  exportBundle(db, folder, "pilot");
  const concept = readFileSync(
    join(folder, "p-pilot_i-reader-test.md"),
    "utf8",
  );
  assert.ok(concept.includes(`resource: "${update.permalink}"`));
  assert.doesNotMatch(concept, /private note\.md/);
  assert.doesNotMatch(
    managerBrief(db, undefined, "2026-11-28T00:00:00Z"),
    /https?:|private note\.md|issuecomment/,
  );
});

test("late-arriving evidence can add independent details and preserves newer field decisions", (t) => {
  const { db } = fixture(t);
  register(db, "pilot", "試行", []);
  applyEvents(db, events);
  const current = {
    ...events[0],
    event: "cancel-commitment",
    base: 1,
    observed: "2026-11-28",
    changes: { dueDate: null },
  };
  applyEvents(db, [current]);
  const earlier = {
    ...current,
    event: "older-note",
    base: 2,
    observed: "2026-11-26",
    changes: { estimate: "One day", dueDate: "2026-12-01" },
  };
  assert.throws(() => applyEvents(db, [earlier]), /Later evidence.*dueDate/);
  applyEvents(db, [
    {
      ...earlier,
      changes: {
        hypothesis: "Ask whether the earlier audience still applies.",
      },
    },
  ]);
  const [result] = items(db, "pilot");
  assert.equal(result.dueDate, null);
  assert.equal(result.revision, 3);
  assert.equal(history(db, "pilot", result.item)[1].observed, "2026-11-28");
});

test("competing CLI sessions preserve one winning revision; output recovery can replay saved intake", async (t) => {
  const { dir, desk, db } = fixture(t);
  register(db, "pilot", "試行", []);
  const cli = fileURLToPath(new URL("../workspace/cli.mjs", import.meta.url));
  const inputs = [
    events[0],
    { ...events[0], event: "concurrent-observation" },
  ].map((event) => {
    const path = join(dir, `${event.event}.json`);
    writeFileSync(path, JSON.stringify([event]));
    return path;
  });
  const call = (...args) =>
    promisify(execFile)(process.execPath, [cli, desk, ...args], {
      encoding: "utf8",
    });
  mkdirSync(join(desk, "desk.html"));
  const result = await Promise.allSettled(
    inputs.map((file) => call("apply", file)),
  );
  const saved = result.find((entry) => entry.reason?.code === 2)?.reason;
  const stale = result.find((entry) => entry.reason?.code === 1)?.reason;
  assert.ok(saved);
  assert.match(saved.stderr, /Intake saved/);
  assert.match(stale.stderr, /current revision/);
  const [{ event }] = JSON.parse(saved.stdout).updates;
  assert.equal(history(db, "pilot", events[0].item).length, 1);
  renameSync(join(desk, "desk.html"), join(desk, "preserved-directory"));
  const retry = JSON.parse(
    (await call("apply", join(dir, `${event}.json`))).stdout,
  );
  assert.equal(retry.updates[0].replay, true);
  assert.ok(readFileSync(retry.desk, "utf8").includes(events[0].changes.title));
});

test("a replaced destination receives no new project pages and a recognizable legacy bundle upgrades in place", (t) => {
  const { dir, db } = fixture(t);
  register(db, "pilot", "試行", []);
  applyEvents(db, events);
  const target = join(dir, "bound");
  refreshBundle(db, target, "pilot");
  const marker = join(target, ".agentic-pm-bundle");
  assert.ok(readFileSync(marker, "utf8").length > 0);
  // A pre-identity workspace records generated baselines without a marker.
  db.exec("DROP TABLE vault_ids");
  rmSync(marker);
  assert.deepEqual(refreshBundle(db, target, "pilot").conflicts, []);
  assert.ok(readFileSync(marker, "utf8").length > 0);
  const page = readFileSync(join(target, "p-pilot_i-reader-test.md"), "utf8");
  assert.match(page, /x-agentic-pm-work-status: "ready"/);
  assert.match(page, /x-agentic-pm-due: "2026-12-02"/);
  assert.doesNotMatch(page, /x-agentic-pm-follow-up/);
  renameSync(target, join(dir, "original-bound"));
  mkdirSync(target);
  applyEvents(db, [{ ...events[0], event: "extra-item", item: "second" }]);
  assert.throws(() => refreshBundle(db, target, "pilot"), /identity changed/);
  assert.deepEqual(readdirSync(target), []);
});

test("a sourced proposal and agent forecast remain distinct from effort and a confirmed deadline", (t) => {
  const { db, dir } = fixture(t);
  register(db, "pilot", "試行", []);
  const forecast = {
    from: "2026-12-04",
    origin: "source",
    basis: "The slide proposes a date pending approval.",
  };
  const entry = {
    ...events[0],
    changes: {
      title: "Prepare distribution",
      status: "ready",
      estimate: "1.5 person-days if a reviewer is available.",
      forecast,
    },
  };
  applyEvents(db, [entry]);
  const at = "2026-12-01T00:00:00Z";
  const first = workDesk(db, "pilot", at);
  assert.equal(first.undated, 1);
  assert.equal(
    first.days.reduce((total, day) => total + day.count, 0),
    0,
  );
  assert.match(agenda(first), /資料上の案/);
  const next = {
    ...entry,
    event: "scenario",
    base: 1,
    changes: {
      forecast: {
        from: "2026-12-05",
        through: "2026-12-08",
        origin: "agent",
        basis: "One review slot assumed.",
      },
    },
  };
  assert.throws(
    () =>
      applyEvents(db, [
        {
          ...next,
          changes: { forecast: { ...forecast, through: "2026-12-03" } },
        },
      ]),
    /precedes/,
  );
  applyEvents(db, [next]);
  assert.match(
    agenda(workDesk(db, "pilot", at)),
    /AIの試算.*2026-12-05〜2026-12-08/,
  );
  const target = join(dir, "forecast");
  exportBundle(db, target, "pilot");
  const page = readFileSync(join(target, "p-pilot_i-reader-test.md"), "utf8");
  assert.match(page, /x-agentic-pm-forecast-from: "2026-12-05"/);
  assert.doesNotMatch(page, /x-agentic-pm-due:/);
  applyEvents(db, [
    {
      ...next,
      event: "committed",
      base: 2,
      changes: { dueDate: "2026-12-07", forecast: null },
    },
  ]);
  const final = workDesk(db, "pilot", at);
  assert.equal(final.undated, 0);
  assert.doesNotMatch(agenda(final), /仮の見通し/);
});

test("a scoped scan records completed readings atomically, including notes without tasks", (t) => {
  const { desk, dir, db } = fixture(t);
  const notes = join(dir, "日報"),
    inner = join(notes, "2026");
  mkdirSync(inner, { recursive: true });
  register(db, "pilot", "Pilot", [notes]);
  const source = join(inner, "日報.MD"),
    empty = join(notes, "empty.txt"),
    fact = join(notes, "keys.markdown");
  writeFileSync(source, "Initial draft. Room B has the key.");
  writeFileSync(empty, "");
  writeFileSync(fact, "See the note about the key.");
  writeFileSync(join(notes, "image.png"), "unused");
  mkdirSync(join(notes, ".obsidian"));
  writeFileSync(join(notes, ".obsidian", "hidden.md"), "private");
  const bound = join(notes, "Linked");
  refreshBundle(db, bound, "pilot");
  const snapshot = join(notes, "Snapshot");
  exportBundle(db, snapshot, "pilot");
  const scan = () => scanNotes(db, desk, notes);
  const queue = scan().pending;
  assert.equal(queue.length, 3);
  const reviewed = queue.map((entry) => entry.file);
  const file = reviewed.find((entry) => entry.path.endsWith("日報.MD"));
  const reference = {
    ...events[0],
    event: "room-key",
    item: "key",
    file,
    changes: {
      title: "Room key",
      status: "reference",
      summary: "Get the key from room B.",
    },
  };
  const entry = { ...events[0], file };
  assert.throws(
    () =>
      capture(db, desk, {
        events: [reference, { ...entry, base: 12 }],
        reviewed,
      }),
    /revision/,
  );
  assert.equal(scan().pending.length, 3);
  assert.equal(items(db).length, 0);
  const input = { events: [entry, reference], reviewed };
  const result = capture(db, desk, input);
  assert.deepEqual(result.problems, []);
  assert.match(
    readFileSync(join(bound, "p-pilot_i-key.md"), "utf8"),
    /type: Reference Note[\s\S]*Get the key from room B/,
  );
  assert.equal(workDesk(db, "pilot", new Date().toISOString()).tasks.length, 1);
  assert.ok(capture(db, desk, input).updates.every((update) => update.replay));
  assert.deepEqual(scan(), {
    pending: [],
    unchanged: 3,
    missing: [],
    unavailable: [],
  });
  writeFileSync(source, "The key moved.");
  rmSync(empty);
  const next = scan();
  assert.deepEqual(
    next.pending.map((entry) => entry.status),
    ["changed"],
  );
  assert.equal(next.missing.length, 1);
  assert.ok(next.missing[0].endsWith("empty.txt"));
  assert.throws(
    () => capture(db, desk, { events: [], reviewed: [file] }),
    /changed/,
  );
  assert.equal(scan().pending.length, 1);
  assert.throws(() => scanNotes(db, desk, bound), /generated/);
  assert.throws(() => scanNotes(db, desk, dir), /registered/);
  assert.equal(readFileSync(fact, "utf8"), "See the note about the key.");
});

test("confirm a reported move only after reviewing the same bytes and updating live citations", (t) => {
  const { dir, desk, db } = fixture(t);
  const folder = join(dir, "shared");
  mkdirSync(folder);
  register(db, "pilot", "Pilot", [folder]);
  const oldPath = join(folder, "draft.md"),
    newPath = join(folder, "final.md");
  writeFileSync(oldPath, "18 copies");
  const old = inspectSource(db, oldPath).file;
  capture(db, desk, { reviewed: [old], events: [{ ...events[0], file: old }] });
  renameSync(oldPath, newPath);
  const file = inspectSource(db, newPath).file;
  const confirm = () => confirmMove(db, old.path, file.path);
  assert.throws(confirm, /capture the current destination/);
  capture(db, desk, { reviewed: [file], events: [] });
  assert.throws(confirm, /fields still cite/);
  capture(db, desk, {
    reviewed: [],
    events: [{ ...events[0], base: 1, event: "relocated", file }],
  });
  writeFileSync(oldPath, "18 copies");
  assert.throws(confirm, /still exists/);
  rmSync(oldPath);
  writeFileSync(newPath, "19 copies");
  const changed = inspectSource(db, newPath).file;
  capture(db, desk, { reviewed: [changed], events: [] });
  assert.throws(confirm, /contents differ/);
  assert.deepEqual(scanNotes(db, desk, folder).missing, [old.path]);
  writeFileSync(newPath, "18 copies");
  capture(db, desk, { reviewed: [file], events: [] });
  assert.deepEqual(confirm(), { cleared: true });
  assert.deepEqual(confirm(), { cleared: false });
  assert.deepEqual(scanNotes(db, desk, folder).missing, []);
  assert.deepEqual(
    history(db, "pilot", events[0].item).map((e) => e.file.path),
    [old.path, file.path],
  );
  writeFileSync(oldPath, "New unrelated source at the old location.");
  assert.equal(scanNotes(db, desk, folder).pending[0].status, "new");
});

test("conversational capture updates a stable note and resumes unfinished output after restart", (t) => {
  const { dir, desk, db } = fixture(t);
  register(db, "pilot", "Pilot", []);
  const event = events[0],
    batch = { events: [event], reviewed: [] };
  const page = join(desk, "okf-pilot", "p-pilot_i-reader-test.md");
  assert.equal(capture(db, desk, batch).problems.length, 0);
  const original = readFileSync(page, "utf8");
  writeFileSync(page, original.replace(event.changes.title, "Private edit"));
  const correction = {
    ...event,
    event: "corrected",
    base: 1,
    changes: { managerUpdate: "Confirmed 60 copies." },
  };
  const result = capture(db, desk, { events: [correction], reviewed: [] });
  assert.equal(result.problems.length, 1);
  assert.equal(result.updates[0].revision, 2);
  assert.match(readFileSync(page, "utf8"), /Private edit/);
  const copy = join(dir, "Reopened");
  cpSync(desk, copy, { recursive: true });
  const restored = openWorkspace(copy);
  try {
    const local = join(copy, "okf-pilot", "p-pilot_i-reader-test.md");
    writeFileSync(local, `${original}\nMy handwritten appendix.\n`);
    assert.deepEqual(publishCaptured(restored, copy).problems, []);
    const newBody = readFileSync(local, "utf8");
    assert.match(newBody, /Confirmed 60 copies/);
    assert.match(newBody, /My handwritten appendix/);
    assert.match(readFileSync(page, "utf8"), /Private edit/);
    assert.deepEqual(publishCaptured(restored, copy).publications, []);
    assert.equal(history(restored, "pilot", event.item).length, 2);
  } finally {
    restored.close();
  }
});

test("scanning a legacy snapshot skips its generated pages and keeps adjacent personal notes", (t) => {
  const { dir, desk, db } = fixture(t);
  register(db, "pilot", "Pilot", [dir]);
  applyEvents(db, [events[0]]);
  const folder = join(dir, "Older export");
  exportBundle(db, folder, "pilot");
  rmSync(join(folder, ".agentic-pm-snapshot"));
  writeFileSync(join(folder, "Personal.md"), "My notes");
  const result = scanNotes(db, desk, folder);
  assert.deepEqual(
    result.pending.map((row) => row.file.path.split(/[\\/]/).at(-1)),
    ["Personal.md"],
  );
});

test("long-note changes use the accepted reading across commits, the index and working edits", (t) => {
  const { dir, desk, db } = fixture(t);
  const notes = join(dir, "Source repo");
  mkdirSync(notes);
  register(db, "pilot", "Pilot", [notes]);
  const source = join(notes, "受付 [draft].md");
  const git = (...args) => {
    const result = spawnSync(
      "git",
      [
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: notes, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  git("init", "-q");
  writeFileSync(source, "Committed earlier\n");
  git("add", "-A");
  git("commit", "-qm", "Initial");
  const baseline = "Initial owner\nTentative quantity\nRoom A\n";
  writeFileSync(source, baseline);
  const first = noteChanges(db, desk, source);
  assert.equal(first.mode, "read");
  capture(db, desk, { events: [], reviewed: [first.file] });
  writeFileSync(source, baseline.replace("Initial owner", "Reception owner"));
  git("add", "-A");
  git("commit", "-qm", "Owner");
  writeFileSync(source, "Reception owner\nConfirmed 60\nRoom A\n");
  git("add", "-A");
  writeFileSync(source, "Reception owner\nConfirmed 60\nRoom B\n");
  const index = git("ls-files", "--stage"),
    head = git("rev-parse", "HEAD");
  const result = noteChanges(db, desk, source);
  assert.equal(result.mode, "diff", result.reason);
  assert.equal(result.previousSha256, first.file.sha256);
  for (const line of [
    "-Initial owner",
    "-Tentative quantity",
    "-Room A",
    "+Reception owner",
    "+Confirmed 60",
    "+Room B",
  ])
    assert.ok(result.patch.includes(line), line);
  assert.doesNotMatch(result.patch, /Committed earlier/);
  assert.equal(git("ls-files", "--stage"), index);
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.throws(
    () =>
      capture(db, desk, {
        events: [{ ...events[0], base: 9 }],
        reviewed: [result.file],
      }),
    /revision/,
  );
  assert.deepEqual(noteChanges(db, desk, source), result);
  appendFileSync(source, "Late edit\n");
  assert.throws(
    () => capture(db, desk, { events: [], reviewed: [result.file] }),
    /changed/,
  );
  const latest = noteChanges(db, desk, source);
  capture(db, desk, { events: [], reviewed: [latest.file] });
  assert.equal(noteChanges(db, desk, source).mode, "unchanged");
});

test("plain notes support older receipts, CRLF, oversized diffs and a missing Git executable", (t) => {
  const { dir, desk, db } = fixture(t);
  register(db, "pilot", "Pilot", [dir]);
  const note = join(dir, "議事録.txt");
  writeFileSync(note, "first\n");
  const first = inspectSource(db, note).file;
  db.exec(
    "CREATE TABLE reviewed_notes(path TEXT PRIMARY KEY,sha256 TEXT NOT NULL)",
  );
  db.prepare("INSERT INTO reviewed_notes VALUES (?,?)").run(
    first.path,
    first.sha256,
  );
  writeFileSync(note, "second\n");
  const legacy = noteChanges(db, desk, note);
  assert.equal(legacy.mode, "read");
  capture(db, desk, { events: [], reviewed: [legacy.file] });
  writeFileSync(note, "second\r\n");
  const endings = noteChanges(db, desk, note);
  assert.equal(endings.mode, "line-endings", endings.reason);
  writeFileSync(note, "third\n");
  const cli = fileURLToPath(new URL("../workspace/cli.mjs", import.meta.url));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PATH"),
  );
  const fallback = spawnSync(process.execPath, [cli, desk, "changes", note], {
    env: { ...env, PATH: desk },
    encoding: "utf8",
  });
  assert.equal(fallback.status, 0, fallback.stderr);
  assert.equal(JSON.parse(fallback.stdout).mode, "read");
  writeFileSync(note, "x".repeat(150000));
  assert.equal(noteChanges(db, desk, note).mode, "read");
  writeFileSync(note, Buffer.from([0xff, 0x00, 0x02]));
  assert.equal(noteChanges(db, desk, note).mode, "read");
  assert.ok(readdirSync(desk).every((name) => !name.startsWith(".note-diff-")));
});

test("a correction identifies only live fields from the shared source across teams", (t) => {
  const { dir, desk, db } = fixture(t);
  for (const project of ["pilot", "venue"])
    register(db, project, project, [dir]);
  const path = join(dir, "Joint minutes.md");
  writeFileSync(path, "Confirmed 80 copies. Signs installed.\n");
  const { file } = inspectSource(db, path);
  const event = {
    ...events[0],
    file,
    changes: { title: "Print", status: "ready", managerUpdate: "80 copies." },
  };
  const other = {
    ...event,
    event: "signs",
    project: "venue",
    item: "signs",
    changes: { title: "Signs", status: "done", managerUpdate: "Installed." },
  };
  capture(db, desk, { events: [event, other], reviewed: [file] });
  applyEvents(db, [
    {
      ...events[0],
      event: "via-chat",
      base: 1,
      changes: { title: "Order printing", managerUpdate: null },
    },
  ]);
  writeFileSync(path, "Confirmed 60 copies. Signs installed.\n");
  assert.deepEqual(noteChanges(db, desk, path).citedBy, [
    { project: "pilot", item: event.item, fields: ["status"] },
    {
      project: "venue",
      item: "signs",
      fields: ["title", "status", "managerUpdate"],
    },
  ]);
});

test("nest board links once on an existing desk and keep the library independent", (t) => {
  const { db, dir } = fixture(t);
  const parent = "https://github.com/users/example/projects/1";
  const child = "https://github.com/orgs/other/projects/2";
  register(db, "delivery", "Delivery", []);
  register(db, "inbox", "未整理", [dir]);
  assert.deepEqual(linkedBoards(db), []);
  assert.throws(() => linkBoard(db, "absent", parent), /Register/);
  assert.throws(() => linkBoard(db, "delivery", child, parent), /parent/);
  linkBoard(db, "delivery", parent);
  linkBoard(db, "delivery", child, parent);
  linkBoard(
    db,
    "delivery",
    `${child.replace("other", "OTHER")}/views/3?pane=issue`,
    parent,
  );
  assert.equal(linkedBoards(db, "delivery").length, 2);
  assert.equal(
    linkedBoards(db).find((row) => row.url === child).parent,
    parent,
  );
  assert.throws(() => linkBoard(db, "delivery", parent, child), /elsewhere/);
  assert.throws(() => linkBoard(db, "inbox", child), /elsewhere/);
  assert.throws(
    () => linkBoard(db, "delivery", parent.replace("github.com", "other.test")),
    /URL/,
  );
  assert.throws(() => unlinkBoard(db, parent), /child/);
  assert.deepEqual(items(db), []);
  assert.deepEqual(locate(db, dir), ["inbox"]);
  assert.equal(unlinkBoard(db, child).removed, true);
  assert.equal(unlinkBoard(db, child).removed, false);
  assert.equal(unlinkBoard(db, parent).removed, true);
});

test("read live assignments, retain both memberships, and isolate an inaccessible board", async (t) => {
  const { db } = fixture(t);
  const root = "https://github.com/users/example/projects/1";
  const child = "https://github.com/orgs/another/projects/2";
  const offline = "https://github.com/users/example/projects/3";
  const issue = "https://github.com/example/demo/issues/1";
  register(db, "delivery", "Delivery", []);
  linkBoard(db, "delivery", root);
  linkBoard(db, "delivery", child, root);
  linkBoard(db, "delivery", offline, child);
  const boards = linkedBoards(db);
  let teamExpected = false;
  let done = false;
  const read = async (url, filter, _size, after) => {
    assert.equal(filter, teamExpected ? "is:open" : "is:open assignee:@me");
    if (url === offline) throw new Error("Private provider error text");
    const parent = url === root;
    const nodes = done
      ? []
      : after
        ? [{ id: "hidden", content: null }]
        : [
            {
              id: parent ? "A" : "B",
              content: { title: "Shared assignment", url: issue },
              fieldValueByName: { name: parent ? "In progress" : "Review" },
            },
          ];
    const next = !done && parent && !after;
    return {
      title: parent ? "Parent" : "Child",
      items: {
        totalCount: done ? 0 : parent ? 2 : 1,
        nodes,
        pageInfo: { hasNextPage: next, endCursor: next ? "second" : null },
      },
    };
  };
  const brief = await boardAgenda(boards, {}, read);
  assert.equal(brief.split(issue).length, 2);
  assert.match(brief, /In progress.*Review|Review.*In progress/);
  assert.match(brief, /取得 1 \/ 2/);
  assert.match(brief, /取得できなかった/);
  assert.doesNotMatch(brief, /Private provider error text/);
  teamExpected = true;
  const full = await boardAgenda(boards, { team: true, all: true }, read);
  assert.match(full, /チーム全体/);
  assert.match(full, /取得 2 \/ 2/);
  assert.match(full, /詳細を参照できない/);
  done = true;
  assert.doesNotMatch(
    await boardAgenda(boards, { team: true }, read),
    /Shared assignment/,
  );
  assert.equal(items(db).length, 0);
  assert.doesNotMatch(
    managerBrief(db, undefined, "2026-11-30T00:00:00Z"),
    /Shared assignment|Parent|Child/,
  );
});

test("look up a source across revisions and projects without conflating work", (t) => {
  const { db } = fixture(t);
  register(db, "pilot", "Pilot", []);
  register(db, "support", "Support", []);
  const original = { ...events[0], permalink: "https://example.org/mail/1" };
  const key = "calendar:pilot:occurrence-17";
  const correction = {
    ...original,
    event: "corrected",
    base: 1,
    source: "A later chat",
    changes: { status: "done" },
    sourceKey: key,
  };
  delete correction.permalink;
  applyEvents(db, [
    original,
    correction,
    { ...original, event: "also-support", project: "support", item: "other" },
    {
      ...original,
      event: "same-title",
      item: "different",
      permalink: "https://example.org/mail/2",
    },
  ]);
  assert.deepEqual(
    items(db, undefined, original.permalink).map((x) => [
      x.project,
      x.item,
      x.revision,
      x.status,
    ]),
    [
      ["pilot", original.item, 2, "done"],
      ["support", "other", 1, original.changes.status],
    ],
  );
  assert.equal(items(db, "pilot", key)[0].item, original.item);
  assert.deepEqual(items(db, "support", key), []);
  assert.deepEqual(items(db, undefined, "https://example.org/mail"), []);
  assert.throws(() => items(db, undefined, " "), /source key/);
  assert.ok(applyEvents(db, [correction])[0].replay);
});
