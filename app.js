"use strict";

const $ = (id) => document.getElementById(id);
const SERVER = location.hostname === "localhost" ? "http://localhost:8787" : document.querySelector('meta[name="memoire-server"]').content;
const STORE = "memoire.viewer.code";
const KIND = { preference: "偏好", fact: "事实", decision: "决策", procedure: "做法", insight: "洞察" };
const SOURCE = { user_stated: "用户所说", agent_inferred: "agent 推断", external: "外部来源" };

let code = null;
let data = null;
let project = null; // null: every project, "": global
let loadedAt = 0;
let session = 0; // bumped on sign-out, so a late response cannot show memories again

/** Accepts lower case, spaces, a missing prefix and look-alike characters. Returns null when the length is wrong. */
function normalizeCode(input) {
  let chars = input.toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (chars.length === 28 && chars.startsWith("MMR")) chars = chars.slice(3);
  chars = chars.replace(/O/g, "0").replace(/[IL]/g, "1");
  return /^[0-9A-HJKMNP-TV-Z]{25}$/.test(chars) ? `MMR-${chars.match(/.{5}/g).join("-")}` : null;
}

class LoadError extends Error {
  constructor(message, denied = false) {
    super(message);
    this.denied = denied;
  }
}

async function load(withCode) {
  let response;
  try {
    response = await fetch(`${SERVER}/view`, {
      headers: { authorization: `Bearer ${withCode}` },
      cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new LoadError("连不上记忆服务，请检查网络后重试。");
  }
  if (response.status === 401 || response.status === 403) throw new LoadError("协议码不对，或者已经更换。", true);
  if (!response.ok) throw new LoadError(`记忆服务出错（${response.status}），请稍后重试。`);
  try {
    return await response.json();
  } catch {
    throw new LoadError("没有收到完整的数据，请重试。");
  }
}

// Storage can be blocked by the browser; signing in must still work then
const stores = () => ["sessionStorage", "localStorage"].flatMap((name) => { try { return [window[name]]; } catch { return []; } });
const recall = () => stores().map((store) => store.getItem(STORE)).find(Boolean) ?? null;
const forget = () => stores().forEach((store) => store.removeItem(STORE));
function keep(value, remember) {
  forget();
  try { (remember ? localStorage : sessionStorage).setItem(STORE, value); } catch { /* signed in until the page is closed */ }
}

function showGate(message = "") {
  session++;
  code = data = project = null;
  for (const id of ["projects", "notes", "memories", "dream"]) $(id).replaceChildren();
  $("query").value = $("code").value = "";
  $("app").hidden = true;
  $("gate").hidden = false;
  $("login-error").textContent = message;
  $("code").focus();
}

function showData(next) {
  data = next;
  loadedAt = Date.now();
  if (project !== null && ![...data.notes, ...data.memories].some((item) => item.project === project)) project = null;
  $("gate").hidden = true;
  $("app").hidden = false;
  render();
}

$("login").addEventListener("submit", async (event) => {
  event.preventDefault();
  const entered = normalizeCode($("code").value);
  if (!entered) {
    $("login-error").textContent = "协议码是 MMR- 加 25 位字母和数字，请检查有没有漏掉。";
    return;
  }
  $("submit").disabled = true;
  $("login-error").textContent = "";
  try {
    const result = await load(entered);
    code = entered;
    keep(entered, $("remember").checked);
    $("code").value = "";
    showData(result);
  } catch (error) {
    $("login-error").textContent = error.message;
  } finally {
    $("submit").disabled = false;
  }
});

$("reveal").addEventListener("click", () => {
  const show = $("code").type === "password";
  $("code").type = show ? "text" : "password";
  $("reveal").textContent = show ? "隐藏" : "显示";
  $("reveal").setAttribute("aria-pressed", String(show));
});

async function refresh() {
  if (!code || $("refresh").disabled) return;
  const current = session;
  $("refresh").disabled = true;
  try {
    const result = await load(code);
    if (current === session) showData(result);
  } catch (error) {
    if (current !== session) return;
    if (error.denied) {
      forget();
      showGate(error.message);
    } else {
      setStatus(data ? `${error.message}下面是 ${clock(loadedAt)} 读到的内容。` : error.message, true);
    }
  } finally {
    $("refresh").disabled = false;
  }
}

$("refresh").addEventListener("click", refresh);
$("query").addEventListener("input", render);
$("lock").addEventListener("click", () => {
  forget();
  showGate();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && Date.now() - loadedAt > 60000) refresh();
});

/** Content may come from outside sources. It is only ever set as text, and characters that can disguise it are dropped. */
const clean = (text) => String(text).replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, "");
const day = (ms) => new Date(ms).toLocaleDateString("sv-SE");
const clock = (ms) => new Date(ms).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
const daysAgo = (ms) => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86400000);
const friendlyDay = (ms) => ["今天", "昨天"][daysAgo(ms)] ?? day(ms);
const projectName = (name) => clean(name) || "全局";

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setStatus(text, bad = false) {
  $("status").textContent = text;
  $("status").classList.toggle("bad", bad);
}

function timeLeft(ms) {
  const hours = Math.ceil((ms - Date.now()) / 3600000);
  return hours <= 0 ? "已过期" : hours < 48 ? `${hours} 小时后过期` : `${Math.floor(hours / 24)} 天后过期`;
}

/** How much of a note's life is left, so the ones about to disappear stand out. */
function lifeBar(note) {
  const left = Math.min(1, Math.max(0, (note.expires_at - Date.now()) / (note.expires_at - note.created_at)));
  const bar = element("span", "life");
  const fill = element("span");
  fill.style.width = `${Math.max(left * 100, 4)}%`;
  bar.setAttribute("aria-hidden", "true");
  bar.append(fill);
  const label = element("span", left < 0.2 ? "expiry soon" : "expiry");
  label.append(bar, timeLeft(note.expires_at));
  return label;
}

function itemRow(item, { badges = [], tags = [], extra }) {
  const row = element("li");
  const head = element("div", "head");
  if (project === null) head.append(element("span", "project", projectName(item.project)));
  for (const badge of badges) if (badge) head.append(element("span", "badge", clean(badge)));
  if (extra) head.append(extra);
  const meta = element("div", "meta");
  for (const tag of tags) if (tag) meta.append(element("span", "", clean(tag)));
  meta.append(element("span", "id", item.id));
  if (head.childNodes.length) row.append(head);
  row.append(element("div", "text", clean(item.content)), meta);
  return row;
}

function render() {
  if (!data) return;
  const all = [...data.notes, ...data.memories];
  const words = $("query").value.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (item) => {
    const text = `${item.content}\n${projectName(item.project)}\n${item.id}\n${item.client}`.toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const found = all.filter(matches);

  const names = [...new Set(all.map((item) => item.project))].sort();
  const choices = [[null, "全部", found.length], ...names.map((name) => [name, projectName(name), found.filter((item) => item.project === name).length])];
  $("projects").hidden = !all.length;
  $("projects").replaceChildren(...choices.map(([value, label, count]) => {
    const button = element("button");
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-pressed", String(value === project));
    button.append(element("span", "", label), element("span", "", String(count)));
    button.addEventListener("click", () => {
      project = value;
      render();
      $("projects").querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    });
    return button;
  }));

  const shown = (items) => items.filter((item) => (project === null || item.project === project) && matches(item));
  const notes = shown(data.notes);
  const memories = shown(data.memories);
  $("notes").replaceChildren(...notes.map((note) => itemRow(note, {
    badges: [note.keep === "ephemeral" && "临时"],
    tags: [note.client, SOURCE[note.source_kind] ?? note.source_kind, `${friendlyDay(note.created_at)} ${clock(note.created_at)}`],
    extra: lifeBar(note),
  })));
  $("memories").replaceChildren(...memories.map((memory) => itemRow(memory, {
    badges: [KIND[memory.kind] ?? memory.kind, memory.pinned && "置顶"],
    tags: [memory.client, SOURCE[memory.source_kind] ?? memory.source_kind, `${friendlyDay(memory.updated_at)} 更新`, memory.revision > 1 && `第 ${memory.revision} 版`],
  })));
  $("notes-count").textContent = notes.length;
  $("memories-count").textContent = memories.length;
  $("notes-section").hidden = !notes.length;
  // Before the first dream there are only notes; say so instead of leaving the section out
  const waiting = notes.length > 0 && !data.memories.length;
  $("memories-hint").hidden = !waiting;
  $("memories").hidden = !memories.length;
  $("memories-section").hidden = !memories.length && !waiting;

  const { dream } = data;
  $("dream").hidden = !dream;
  $("dream").classList.toggle("held", dream?.state === "held");
  if (dream) $("dream").textContent = dream.state === "held"
    ? `有一场改动较大的梦在等你确认，在电脑上运行 pnpm dream:apply ${dream.id}`
    : `最近一次整理（${day(dream.finished_at)}）：${clean(dream.summary ?? "没有摘要")}`;

  $("empty").hidden = notes.length + memories.length > 0;
  $("empty").textContent = all.length ? "没有符合条件的记忆，换个词或换个项目试试。" : "还没有任何记忆。agent 写入后，点“刷新”就能看到。";
  setStatus(`${clock(loadedAt)} 更新`);
}

code = recall();
if (code) {
  $("app").hidden = false;
  $("projects").hidden = $("notes-section").hidden = $("memories-section").hidden = true;
  setStatus("正在读取记忆……");
  refresh();
} else {
  showGate();
}
