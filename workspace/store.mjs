import {
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import Ajv from "ajv";
import { sourceUrl } from "../reports/writers/shared.mjs";
import { inspectSource } from "./sources.mjs";

const text = { type: "string", minLength: 1, pattern: "\\S" };
const id = { type: "string", pattern: "^[a-z][a-z0-9-]{0,47}$" };
const date = { type: "string", format: "date" };
const instant = { type: "string", format: "instant" };
const fields = {
  forecast: {
    type: "object",
    required: ["from", "origin", "basis"],
    additionalProperties: false,
    properties: {
      from: date,
      through: date,
      origin: { enum: ["source", "agent"] },
      basis: text,
    },
  },
  meeting: {
    type: "object",
    required: ["start"],
    additionalProperties: false,
    properties: { start: instant, end: instant },
  },
  title: text,
  status: {
    enum: ["backlog", "ready", "active", "waiting", "done", "reference"],
  },
  summary: text,
  nextAction: text,
  focusDate: date,
  question: {
    anyOf: [
      text,
      {
        type: "object",
        required: ["text", "owner"],
        additionalProperties: false,
        properties: { text, owner: text },
      },
    ],
  },
  estimate: text,
  hypothesis: text,
  dueDate: date,
  followUp: date,
  managerUpdate: text,
};
const validDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().startsWith(value);
};
const ajv = new Ajv({
  formats: {
    date: validDate,
    permalink: (value) => Boolean(sourceUrl(value)),
    instant: (value) =>
      /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
        value,
      ) &&
      validDate(value.slice(0, 10)) &&
      Number.isFinite(Date.parse(value)),
  },
});
const validateId = ajv.compile(id);
const validateEvent = ajv.compile({
  type: "object",
  additionalProperties: false,
  required: [
    "event",
    "project",
    "item",
    "base",
    "observed",
    "source",
    "changes",
  ],
  properties: {
    event: id,
    project: id,
    item: id,
    base: { type: "integer", minimum: 0 },
    observed: { type: "string", format: "date" },
    source: text,
    permalink: { type: "string", format: "permalink" },
    sourceKey: text,
    file: {
      type: "object",
      required: ["path", "sha256"],
      additionalProperties: false,
      properties: {
        path: text,
        sha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
      },
    },
    changes: {
      type: "object",
      minProperties: 1,
      additionalProperties: false,
      properties: Object.fromEntries(
        Object.entries(fields).map(([key, definition]) => [
          key,
          ["title", "status"].includes(key)
            ? definition
            : { anyOf: [definition, { type: "null" }] },
        ]),
      ),
    },
  },
});

const database = "workdesk.sqlite";
export function init(directory) {
  // Resolve the parent before checking boundaries, including directory junctions.
  const parent = realpathSync(dirname(resolve(directory)));
  for (let path = parent; ; path = dirname(path)) {
    if (existsSync(join(path, ".git")))
      throw new Error("Choose a private workspace outside a Git checkout.");
    if (dirname(path) === path) break;
  }
  // Exclusive creation keeps existing notes and other workspaces intact.
  mkdirSync(directory, { mode: 0o700 });
  const file = join(directory, database);
  writeFileSync(file, "", { flag: "wx", mode: 0o600 });
  const db = new DatabaseSync(file);
  try {
    db.exec(`
      BEGIN;
      CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE roots(project TEXT REFERENCES projects(id), path TEXT NOT NULL, PRIMARY KEY(project,path));
      CREATE TABLE events(seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, project TEXT REFERENCES projects(id), item TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL, state TEXT NOT NULL, UNIQUE(project,item,revision));
      INSERT INTO projects VALUES ('inbox','未整理');
      PRAGMA user_version = 1;
      COMMIT;
    `);
  } finally {
    db.close();
  }
}

export function openWorkspace(directory) {
  const file = join(directory, database);
  if (!lstatSync(file).isFile())
    throw new Error("Expected a private workspace database.");
  const db = new DatabaseSync(file, { timeout: 5000 });
  if (db.prepare("PRAGMA user_version").get().user_version === 1) return db;
  db.close();
  throw new Error("Unknown workspace version.");
}

export function transaction(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function register(db, project, name, paths) {
  if (
    !validateId(project) ||
    (project === "inbox" && name !== "未整理") ||
    !name?.trim()
  )
    throw new Error("Supply a project ID and a display name.");
  const roots = paths.map((path) => {
    if (!isAbsolute(path) || !statSync(path).isDirectory())
      throw new Error("Register an existing absolute directory.");
    return realpathSync(path);
  });
  transaction(db, () => {
    db.prepare(
      "INSERT INTO projects VALUES (?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name",
    ).run(project, name);
    const add = db.prepare("INSERT OR IGNORE INTO roots VALUES (?,?)");
    for (const root of roots) add.run(project, root);
  });
}

export function projects(db) {
  return db
    .prepare("SELECT * FROM projects ORDER BY id")
    .all()
    .map((project) => ({
      ...project,
      roots: db
        .prepare("SELECT path FROM roots WHERE project=? ORDER BY path")
        .all(project.id)
        .map((row) => row.path),
    }));
}

export function fieldSources(events) {
  const sources = new Map();
  for (const event of events) {
    for (const key of Object.keys(event.changes)) sources.set(key, event);
  }
  return sources;
}

export function applyEvents(db, events) {
  if (!Array.isArray(events) || !events.length)
    throw new Error("Expected a nonempty JSON array of updates.");
  return transaction(db, () => recordEvents(db, events));
}

// The caller owns the transaction, including any note review receipts.
export function recordEvents(db, events) {
  return events.map((event) => {
    if (!validateEvent(event))
      throw new Error(ajv.errorsText(validateEvent.errors));
    const forecast = event.changes.forecast;
    if (forecast?.through && forecast.through < forecast.from)
      throw new Error("Forecast end precedes its start.");
    const meeting = event.changes.meeting;
    if (meeting?.end && Date.parse(meeting.end) <= Date.parse(meeting.start))
      throw new Error("Meeting end must follow its start.");
    const prior = db
      .prepare("SELECT payload,revision FROM events WHERE id=?")
      .get(event.event);
    if (prior) {
      if (!isDeepStrictEqual(JSON.parse(prior.payload), event))
        throw new Error(`Event ID already used: ${event.event}`);
      return { event: event.event, revision: prior.revision, replay: true };
    }
    if (event.file) {
      const { file } = inspectSource(db, event.file.path, event.project);
      if (!isDeepStrictEqual(file, event.file))
        throw new Error(
          "Source changed since selection. Read it again before applying.",
        );
    }
    const current = db
      .prepare(
        "SELECT revision,state FROM events WHERE project=? AND item=? ORDER BY revision DESC LIMIT 1",
      )
      .get(event.project, event.item);
    if ((current?.revision ?? 0) !== event.base)
      throw new Error(
        `Read the current revision of ${event.project}/${event.item} and reconcile the update.`,
      );
    if (current) {
      const sources = fieldSources(history(db, event.project, event.item));
      const older = Object.keys(event.changes).filter(
        (key) => sources.get(key)?.observed > event.observed,
      );
      if (older.length)
        throw new Error(
          `Later evidence exists for ${event.project}/${event.item}: ${older.join(", ")}. Reconcile the source dates.`,
        );
    }
    const state = {
      ...(current ? JSON.parse(current.state) : {}),
      ...event.changes,
    };
    if (!state.title || !state.status)
      throw new Error("New items need a title and a status.");
    const revision = event.base + 1;
    db.prepare(
      "INSERT INTO events(id,project,item,revision,payload,state) VALUES (?,?,?,?,?,?)",
    ).run(
      event.event,
      event.project,
      event.item,
      revision,
      JSON.stringify(event),
      JSON.stringify(state),
    );
    return { event: event.event, revision, replay: false };
  });
}

export function items(db, project, sourceIdentifier) {
  if (project && !db.prepare("SELECT 1 FROM projects WHERE id=?").get(project))
    throw new Error("Unknown project.");
  const args = [project ?? null, project ?? null];
  let sourceFilter = "";
  if (sourceIdentifier !== undefined) {
    if (!sourceIdentifier.trim())
      throw new Error("Supply a source key or permalink.");
    sourceFilter = `AND (project, item) IN (
      SELECT project, item FROM events
      WHERE json_extract(payload, '$.sourceKey') = ?
         OR json_extract(payload, '$.permalink') = ?
    )`;
    args.push(sourceIdentifier, sourceIdentifier);
  }
  const rows = db
    .prepare(
      `SELECT project,item,revision,payload,state FROM events AS e
       WHERE (? IS NULL OR project=?) ${sourceFilter}
         AND NOT EXISTS (SELECT 1 FROM events newer WHERE newer.project=e.project AND newer.item=e.item AND newer.revision>e.revision)
       ORDER BY project,item`,
    )
    .all(...args);
  return rows.map((row) => {
    const { source, observed } = JSON.parse(row.payload);
    return {
      project: row.project,
      item: row.item,
      revision: row.revision,
      source,
      observed,
      ...JSON.parse(row.state),
    };
  });
}

export function history(db, project, item) {
  return db
    .prepare(
      "SELECT payload FROM events WHERE project=? AND item=? ORDER BY revision",
    )
    .all(project, item)
    .map((row) => JSON.parse(row.payload));
}
