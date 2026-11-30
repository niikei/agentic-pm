import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { markdownText as md } from "../reports/writers/markdown.mjs";
import { transaction } from "./store.mjs";

const run = promisify(execFile);

function boardAddress(input) {
  const url = URL.canParse(input) && new URL(input);
  const match =
    url &&
    /^\/(users|orgs)\/([a-z\d-]+)\/projects\/([1-9]\d*)(?:\/views\/[1-9]\d*)?\/?$/i.exec(
      url.pathname,
    );
  if (
    !match ||
    url.origin !== "https://github.com" ||
    url.username ||
    url.password ||
    Number(match[3]) > 2147483647
  )
    throw new Error(
      "Supply an HTTPS GitHub.com user or organization Project URL.",
    );
  const [, kind, owner, number] = match;
  return {
    url: `https://github.com/${kind.toLowerCase()}/${owner.toLowerCase()}/projects/${number}`,
    owner,
    number,
    account: kind.toLowerCase() === "orgs" ? "organization" : "user",
  };
}

export function linkedBoards(db, project) {
  if (
    !db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='boards'",
      )
      .get()
  )
    return [];
  return db
    .prepare(
      "SELECT project,url,parent FROM boards WHERE (? IS NULL OR project=?) ORDER BY project,url",
    )
    .all(project ?? null, project ?? null);
}

export function linkBoard(db, project, input, parentInput) {
  const { url } = boardAddress(input);
  const parent = parentInput ? boardAddress(parentInput).url : null;
  return transaction(db, () => {
    db.exec(
      "CREATE TABLE IF NOT EXISTS boards(url TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), parent TEXT REFERENCES boards(url))",
    );
    if (!db.prepare("SELECT 1 FROM projects WHERE id=?").get(project))
      throw new Error("Register the local project first.");
    const get = db.prepare("SELECT project,parent FROM boards WHERE url=?");
    const prior = get.get(url);
    if (prior && (prior.project !== project || prior.parent !== parent))
      throw new Error(
        "Already linked elsewhere. Unlink the board before moving it.",
      );
    if (parent && get.get(parent)?.project !== project)
      throw new Error("Link the parent board in the same local project first.");
    if (!prior)
      db.prepare("INSERT INTO boards VALUES (?,?,?)").run(url, project, parent);
    return { project, url, parent };
  });
}

export function unlinkBoard(db, input) {
  const { url } = boardAddress(input);
  return transaction(db, () => {
    if (!linkedBoards(db).some((board) => board.url === url))
      return { removed: false };
    if (db.prepare("SELECT 1 FROM boards WHERE parent=?").get(url))
      throw new Error("Unlink its child boards first.");
    return {
      removed: Boolean(
        db.prepare("DELETE FROM boards WHERE url=?").run(url).changes,
      ),
    };
  });
}

async function readPage(url, filter, size, cursor) {
  const { account, owner, number } = boardAddress(url);
  const query = `query($owner:String!,$number:Int!,$filter:String!,$size:Int!,$after:String){
    account:${account}(login:$owner){projectV2(number:$number){title items(first:$size,after:$after,query:$filter,archivedStates:[NOT_ARCHIVED]){
      totalCount pageInfo{hasNextPage endCursor} nodes{id
        fieldValueByName(name:"Status"){...on ProjectV2ItemFieldSingleSelectValue{name}}
        content{__typename ...on Issue{title url} ...on PullRequest{title url} ...on DraftIssue{title}}
      }}}}}`;
  const args = [
    "api",
    "--hostname",
    "github.com",
    "graphql",
    "-f",
    `query=${query}`,
    "-f",
    `owner=${owner}`,
    "-F",
    `number=${number}`,
    "-f",
    `filter=${filter}`,
    "-F",
    `size=${size}`,
  ];
  if (cursor) args.push("-f", `after=${cursor}`);
  const { stdout } = await run("gh", args, {
    timeout: 15000,
    maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, GH_PROMPT_DISABLED: "1" },
  });
  const result = JSON.parse(stdout);
  if (result.errors || !result.data?.account?.projectV2)
    throw new Error("Board unavailable.");
  return result.data.account.projectV2;
}

async function readBoard(board, team, all, read) {
  const rows = new Map();
  const cursors = new Set();
  const filter = team ? "is:open" : "is:open assignee:@me";
  let title, total, cursor;
  try {
    do {
      const page = await read(board.url, filter, all ? 100 : 5, cursor);
      title = page.title;
      total = page.items.totalCount;
      for (const node of page.items.nodes) {
        if (!node?.id) continue;
        rows.set(node.id, node);
      }
      const info = page.items.pageInfo;
      if (!all || !info.hasNextPage) break;
      if (!info.endCursor || cursors.has(info.endCursor))
        throw new Error("Incomplete page.");
      cursor = info.endCursor;
      cursors.add(cursor);
    } while (cursor);
    return {
      ...board,
      title,
      rows: [...rows.values()],
      total,
      unavailable: Boolean(all && rows.size !== total),
    };
  } catch {
    return {
      ...board,
      title,
      rows: [...rows.values()],
      total,
      unavailable: true,
    };
  }
}

export async function boardAgenda(boards, { team, all }, read = readPage) {
  if (!boards.length) return "";
  const sources = [];
  for (let index = 0; index < boards.length; index += 4) {
    sources.push(
      ...(await Promise.all(
        boards
          .slice(index, index + 4)
          .map((board) => readBoard(board, team, all, read)),
      )),
    );
  }
  const byURL = new Map(sources.map((source) => [source.url, source]));
  const lines = [
    team
      ? "## GitHub Projects · チーム全体の未完了項目"
      : "## GitHub Projects · 自分に割り当てられた未完了項目",
    "",
  ];
  const records = new Map();
  for (const source of sources) {
    const name = md(source.title || source.url);
    const segments = [];
    for (let board = source; board; board = byURL.get(board.parent))
      segments.unshift(`[${md(board.title || board.url)}](${board.url})`);
    const path = [md(source.project), ...segments].join(" › ");
    const coverage = source.unavailable
      ? "取得できなかった範囲があります"
      : `取得 ${source.rows.length} / ${source.total} 件`;
    lines.push(`- ${path} · ${coverage}`);
    for (const row of source.rows) {
      const item = row.content;
      if (!item?.title) {
        lines.push("  - 詳細を参照できない項目");
        continue;
      }
      const key = item.url || row.id;
      const label = item.url
        ? `[${md(item.title)}](<${item.url}>)`
        : md(item.title);
      if (!records.has(key)) records.set(key, { label, memberships: [] });
      records
        .get(key)
        .memberships.push(
          `[${name}](${source.url}) · ${md(row.fieldValueByName?.name || "Status の記録なし")}`,
        );
    }
  }
  if (records.size)
    lines.push(
      "",
      ...Array.from(
        records.values(),
        (r) => `- ${r.label} （${r.memberships.join(" ／ ")}）`,
      ),
    );
  if (sources.some((s) => !s.unavailable && s.rows.length < s.total) && !all)
    lines.push("", "残りは同じ条件に --all を追加して確認できます。");
  if (!team)
    lines.push("", "案件全体を確認するときは agenda --team を使用します。");
  return `${lines.join("\n")}\n`;
}
