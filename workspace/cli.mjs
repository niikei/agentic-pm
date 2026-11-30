import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  boardAgenda,
  linkBoard,
  linkedBoards,
  unlinkBoard,
} from "./boards.mjs";
import { confirmMove, noteChanges } from "./changes.mjs";
import { writeGuide } from "./guide.mjs";
import { capture, publishCaptured, scanNotes } from "./intake.mjs";
import { exportBundle } from "./okf.mjs";
import { inspectSource, locate, reviewSources } from "./sources.mjs";
import {
  applyEvents,
  history,
  init,
  items,
  openWorkspace,
  projects,
  register,
} from "./store.mjs";
import { bundles, refreshBundle } from "./vault.mjs";
import { agenda, publishView, workDesk } from "./views.mjs";

const usage = `node workspace/cli.mjs WORKSPACE COMMAND [arguments]
  init
  guide
  register PROJECT NAME [ABSOLUTE_DIRECTORY ...]
  shared ABSOLUTE_DIRECTORY [...]
  projects
  link-board PROJECT PROJECT_URL [PARENT_PROJECT_URL]
  unlink-board PROJECT_URL
  boards [PROJECT]
  locate FILE
  inspect ABSOLUTE_FILE
  review [PROJECT]
  confirm-move OLD_ABSOLUTE_NOTE NEW_ABSOLUTE_NOTE
  changes ABSOLUTE_NOTE
  scan ABSOLUTE_NOTES_DIRECTORY
  capture [BATCH_FILE]
  apply UPDATE_FILE
  items [PROJECT]
  history PROJECT ITEM
  lookup SOURCE_KEY_OR_PERMALINK [PROJECT]
  okf NEW_DIRECTORY [PROJECT]
  okf-refresh DIRECTORY PROJECT
  bundles
  desk [PROJECT]
  agenda [PROJECT] [--all] [--team]
  manager [PROJECT]

Optional capture fields in changes:
  focusDate: "YYYY-MM-DD" for an explicitly selected day's priority
  question: a string, {"text":"...","owner":"..."} for a named contact, or null to clear`;
const [directory, command, ...args] = process.argv.slice(2);
async function run() {
  if (directory === "--help") return usage;
  if (!directory || !command) throw new Error(usage);
  if (command === "init" && !args.length) {
    init(directory);
    return writeGuide(directory);
  }
  const db = openWorkspace(directory);
  try {
    switch (command) {
      case "guide":
        if (!args.length) return writeGuide(directory);
        break;
      case "register":
        if (args.length >= 2) {
          register(db, args[0], args[1], args.slice(2));
          return projects(db);
        }
        break;
      case "shared":
        if (args.length) {
          register(db, "inbox", "未整理", args);
          return projects(db);
        }
        break;
      case "link-board":
        if (args.length === 2 || args.length === 3)
          return linkBoard(db, ...args);
        break;
      case "unlink-board":
        if (args.length === 1) return unlinkBoard(db, args[0]);
        break;
      case "boards":
        if (args.length <= 1) return linkedBoards(db, args[0]);
        break;
      case "projects":
        if (!args.length) return projects(db);
        break;
      case "inspect":
        if (args.length === 1) return inspectSource(db, args[0]);
        break;
      case "review":
        if (args.length <= 1) return reviewSources(db, args[0]);
        break;
      case "locate":
        if (args.length === 1) return locate(db, args[0]);
        break;
      case "confirm-move":
        if (args.length === 2) return confirmMove(db, ...args);
        break;
      case "changes":
        if (args.length === 1) return noteChanges(db, directory, args[0]);
        break;
      case "scan":
        if (args.length === 1) return scanNotes(db, directory, args[0]);
        break;
      case "capture":
        if (args.length <= 1) {
          const batch = args.length
            ? JSON.parse(readFileSync(args[0], "utf8").replace(/^\uFEFF/, ""))
            : undefined;
          const result = args.length
            ? capture(db, directory, batch)
            : publishCaptured(db, directory);
          if (result.problems.length) process.exitCode = 2;
          return result;
        }
        break;
      case "apply":
        if (args.length === 1) {
          const updates = applyEvents(
            db,
            JSON.parse(readFileSync(args[0], "utf8").replace(/^\uFEFF/, "")),
          );
          try {
            const desk = publishView(db, directory, "desk");
            return { updates, desk };
          } catch (error) {
            process.exitCode = 2;
            console.error(
              "Intake saved. Resolve the output problem and run desk to refresh the view.",
            );
            return {
              updates,
              desk: null,
              refreshError: error.code ?? "unavailable",
            };
          }
        }
        break;
      case "lookup":
        if (args.length === 1 || args.length === 2)
          return items(db, args[1], args[0]);
        break;
      case "items":
        if (args.length <= 1) return items(db, args[0]);
        break;
      case "desk":
      case "manager":
        if (args.length <= 1)
          return publishView(
            db,
            directory,
            command,
            args[0],
            undefined,
            ({ project, item, reason }) =>
              console.error(
                `Withheld ${project}/${item} (${reason}). Review its evidence before sharing.`,
              ),
          );
        break;
      case "agenda": {
        const { values, positionals } = parseArgs({
          args,
          allowPositionals: true,
          options: { all: { type: "boolean" }, team: { type: "boolean" } },
        });
        if (positionals.length <= 1) {
          const boards = linkedBoards(db, positionals[0]);
          const local = agenda(
            workDesk(db, positionals[0], new Date().toISOString()),
            values.all,
            boards.length > 0,
          );
          const linked = await boardAgenda(boards, values);
          return linked ? `${local}\n${linked}` : local;
        }
        break;
      }
      case "bundles":
        if (!args.length) return bundles(db);
        break;
      case "okf-refresh":
        if (args.length === 2) {
          const result = refreshBundle(db, ...args);
          if (result.conflicts.length) process.exitCode = 2;
          return result;
        }
        break;
      case "okf":
        if (args.length === 1 || args.length === 2)
          return exportBundle(db, ...args);
        break;
      case "history":
        if (args.length === 2) return history(db, ...args);
        break;
    }
    throw new Error(usage);
  } finally {
    db.close();
  }
}

try {
  const result = await run();
  console.log(
    typeof result === "string" ? result : JSON.stringify(result, null, 2),
  );
} catch (error) {
  console.error(
    error instanceof SyntaxError ? "Invalid JSON input." : error.message,
  );
  process.exitCode = 1;
}
