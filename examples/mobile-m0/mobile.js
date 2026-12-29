/* global document, history, requestAnimationFrame, window */
// M0 is intentionally offline. Each slot uses fixtures, never the current account.
const tables = [
  {
    art: "bell",
    name: "第七声雾钟",
    rule: "CoC7",
    venue: "雾港钟楼",
    player: "伊莱恩",
    job: "记者",
    gm: "守秘人",
    stats: [
      ["HP", 10, 12],
      ["SAN", 56, 99],
      ["MP", 9, 13],
    ],
    skills: { 侦查: 65, 聆听: 50, 图书馆使用: 70, 闪避: 42, 理智: 56, 幸运: 45 },
    die: "1D100",
    intro: "海雾涌上石阶。你们抵达钟楼时，挂钟的指针正指向六点。",
    reply: "等一下，刚才是不是响了七声？",
    paper: "守钟人的便笺",
    clue: "「若听到第七声，不要回头。」\n\n纸角有一枚湿漉漉的蓝色指印。",
    chapters: [
      [
        "雾港钟楼",
        "铜门没有上锁。推开它，潮水声从脚下传来。",
        "留意调查员是否数过钟声。暂时不要解释第七声。",
        "发条盒底的照片",
        "照片背面写着：1932 年 4 月，水下钟室。",
      ],
      [
        "水下钟室",
        "灯光照进水面，一道石阶延伸到水下。",
        "倒影中多出的身影只有站在岸边的人能看见。",
        "潮汐表",
        "今晚六时退潮。第七声后，水位将再次上升。",
      ],
    ],
  },
  {
    art: "agency",
    name: "第十三层",
    rule: "三角机构",
    venue: "外勤电梯",
    player: "陆沉",
    job: "外勤特工",
    gm: "总经理",
    stats: [
      ["混沌", 3, 9],
      ["嘉奖", 2, 6],
      ["申诫", 1, 3],
    ],
    skills: { 调查: 0, 沟通: 0, 行动: 0, 异常: 0 },
    die: "6D4",
    intro: "外勤简报 013：大厦只有十二层。昨晚，所有电梯同时停在了十三层。",
    reply: "前台已经连续三次问我今天是星期几。",
    paper: "内部通告 № 013",
    clue: "如遇非工作日，请勿按下不存在的按钮。\n\n行政部 · 周八",
    chapters: [
      [
        "外勤电梯",
        "电梯门打开了。里面的你，正准备按下关门键。",
        "观察谁先开口。镜像会重复上一句指令。",
        "访客登记",
        "签离时间比签到时间早七分钟。",
      ],
      [
        "复印室",
        "复印机开始打印你们明天的考勤记录。",
        "不要直接揭露委托人。",
        "考勤表",
        "本部门今日出勤人数：负一人。",
      ],
    ],
  },
  {
    art: "spire",
    name: "星陨尖塔",
    rule: "D&D",
    venue: "北境山道",
    player: "莱娅",
    job: "游侠 · Lv.4",
    gm: "地下城主",
    stats: [
      ["HP", 24, 32],
      ["AC", 16],
      ["等级", 4],
    ],
    skills: { 察觉: 5, 隐匿: 6, 求生: 5, 运动: 2, 先攻: 4, 长弓: 6 },
    die: "1D20",
    intro: "群星落下的时候，雪山上的尖塔亮起了第一盏灯。",
    reply: "我想绕过守卫，从冰桥下面过去。",
    paper: "残缺的星图",
    clue: "三颗星排成一线，延长线正好穿过塔尖。",
    chapters: [
      [
        "北境山道",
        "雪里只留下一行通往山顶的足迹。",
        "守卫惧怕火光。",
        "守望者的徽记",
        "背面刻着一把断剑。",
      ],
      [
        "尖塔顶层",
        "一颗星悬在石桌上方，发出微弱的嗡鸣。",
        "触碰石桌会惊醒守望者。",
        "石桌铭文",
        "日出之前，请将它送回夜空。",
      ],
    ],
  },
];
const paths = {
  expand: "M3 9V3h6M15 3h6v6M3 15v6h6M15 21h6v-6",
  shrink: "M9 3v6H3m18 0h-6V3M3 15h6v6m6 0v-6h6",
  home: "M3 10 12 3l9 7v10H15v-7H9v7H3Z",
  tables: "M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4",
  role: "M4 3h16v18H4zM8 17c0-4 8-4 8 0M15 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  book: "M12 6Q8 3 2 5v15q6-2 10 1 4-3 10-1V5q-6-2-10 1v15",
  dice: "M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10M7 12v.4m1 3v.4m8-.5v.4m-4-9v.3",
  chat: "M20 14a3 3 0 0 1-3 3h-6l-6 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM7 9h8M7 12h5",
  next: "m9 6 6 6-6 6",
  back: "m15 5-7 7 7 7",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  close: "m6 6 12 12M6 18 18 6",
  send: "M12 20V4m-7 7 7-7 7 7",
  paper: "M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h4",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 15v2",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6M12 7v.5",
};
const icon = (key) => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[key]}"/></svg>`;
const btn = (action, label, css = "", title = "") =>
  `<button type="button" data-do="${action}" class="${css}" ${title ? `aria-label="${title}"` : ""}>${label}</button>`;
const esc = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const art = (t) => `art/${t.art}.svg`;
const app = document.querySelector("#app"),
  sheet = document.querySelector("#sheet");
const fresh = () =>
  tables.map(() => ({ messages: [], draft: "", chapter: 0, skill: 0, scroll: null }));
let states = fresh(),
  last = 0,
  filter = "全部";
const cache = "agencyos:offline:m0:1";
try {
  const saved = JSON.parse(sessionStorage.getItem(cache));
  if (saved) ({ states, last } = saved);
} catch {
  /* Storage may be unavailable in an Android file viewer. */
}
function save() {
  try {
    sessionStorage.setItem(cache, JSON.stringify({ states, last }));
  } catch {
    /* in-memory only */
  }
}
let route = history.state || { page: "home", id: 0 };
const table = () => tables[route.id],
  state = () => states[route.id];
const scrollBox = () => document.querySelector(".feed");
function remember() {
  const el = scrollBox();
  if (el)
    state().scroll = el.scrollHeight - el.scrollTop - el.clientHeight < 8 ? null : el.scrollTop;
  save();
}
function go(next, replace = false) {
  remember();
  history[replace ? "replaceState" : "pushState"](next, "");
  show(next);
}
function panel(name, more = {}) {
  go({ ...route, panel: name, ...more }, !!route.panel);
}
function exit() {
  history.back();
}
function screenButton() {
  return document.fullscreenEnabled
    ? btn("fullscreen", icon(document.fullscreenElement ? "shrink" : "expand"), "", "切换全屏")
    : btn("help", icon("info"), "", "原型说明");
}
document.onfullscreenchange = () => {
  document
    .querySelectorAll('[data-do="fullscreen"]')
    .forEach((b) => (b.outerHTML = screenButton()));
  requestAnimationFrame(viewport);
};
function title(label, sub) {
  return `<header>${btn("back", icon("back"), "", "返回")}<div><b>${label}</b><small>${sub}</small></div>${screenButton()}</header>`;
}
function nav(items, active) {
  return `<nav>${items.map(([key, label, act]) => btn(act || key, `${icon(key)}${label}`, active === key ? "selected" : "")).join("")}</nav>`;
}
function listRow(t, i, role = false) {
  return btn(
    `${role ? "card" : "room"}:${i}`,
    `<img src="${art(t)}" alt=""><span><b>${role ? t.player : t.name}</b><small>${t.rule}　·　${role ? t.job : t.venue}</small></span>${icon("next")}`,
    "row",
  );
}
function lobby(page) {
  const home = page === "home",
    cards = page === "role",
    t = tables[last];
  const headline = home
    ? `<div class="brand"><img src="../../apps/web/src/assets/run/logo.webp" alt="" width="40" height="35"> AgencyOS ${btn("help", "<em>M0 ⓘ</em>", "", "原型说明")}${screenButton()}</div>`
    : title(cards ? "角色簿" : "我的团桌", "本机演示 · 03");
  const hero = `<section class="hero" style="background-image:linear-gradient(0deg,#060f10ef,transparent 80%),url(${art(t)})">
      <div class="live"><i></i> 进行中　/　${t.rule}</div>
      <div class="heroText"><h1>${t.name}</h1><p>${t.player}　·　${t.venue}</p></div>
      ${btn(`room:${last}`, `继续跑团 ${icon("arrow")}`, "primary")}</section>`;
  const filters = ["全部", ...tables.map((x) => x.rule)]
    .map((text) => btn("filter:" + text, text, filter === text ? "selected" : ""))
    .join("");
  return `${headline}<div class="scroll lobby">${home ? `${hero}<div class="heading"><h2>我的团桌</h2>${btn("tables", "全部 " + icon("next"))}</div>` : cards ? "" : `<div class="filters">${filters}</div>`}
    ${tables.map((x, i) => (home || cards || filter === "全部" || x.rule === filter ? listRow(x, i, cards) : "")).join("")}
    <div class="foot">MOBILE ALPHA　 /　离线体验 · 模拟数据</div></div>
    ${nav(
      [
        ["home", "首页"],
        ["tables", "团桌"],
        ["role", "角色簿"],
      ],
      page,
    )}`;
}
function resources(t) {
  return t.stats
    .map(
      ([label, n, max]) => `<span>${label} <strong>${n}</strong>${max ? ` / ${max}` : ""}</span>`,
    )
    .join("");
}
function message(m, t) {
  if (m.type === "clue")
    return btn(
      "paper:" + m.id,
      `${icon("paper")}<span><small>公开线索</small>${m.id < 0 ? t.paper : t.chapters[m.id][3]}</span>${icon("next")}`,
      "clue",
    );
  if (m.type === "roll")
    return `<div class="result">${icon("dice")}<div><small>${t.player} · ${m.skill}</small><b>${m.value}</b></div><strong>${m.outcome}</strong></div>`;
  const mine = m.type === "me";
  return `<article class="${mine ? "me" : ""}"><div class="portrait">${mine ? t.player[0] : t.gm[0]}</div><div><small>${mine ? t.player : t.gm}</small><p>${esc(m.text)}</p></div></article>`;
}
function room() {
  const t = table(),
    s = state();
  const feed = [
    { text: t.intro },
    { type: "me", text: t.reply },
    { type: "clue", id: -1 },
    ...s.messages,
  ];
  return `${title(t.name, t.rule + " · 本机模拟")}${btn("rolePanel", resources(t), "resources", "查看角色卡")}
    <div class="scroll feed"><div class="scene" style="background-image:linear-gradient(90deg,#081718de,transparent),url(${art(t)})"><small>SCENE　01</small>${t.venue}</div>
    ${feed.map((m) => message(m, t)).join("")}</div>
    <form>${btn("roll", icon("dice"), "dice", "快捷检定")}<input type="text" maxlength="500" enterkeyhint="send" aria-label="消息" placeholder="以${t.player}发言…" autocomplete="off"><button type="submit" aria-label="发送" class="primary">${icon("send")}</button></form>
    ${nav(
      [
        ["chat", t.art === "agency" ? "通讯" : "聊天", "latest"],
        ["role", t.art === "agency" ? "特工档案" : "角色", "rolePanel"],
        ["paper", "线索", "clues"],
        ["book", "主持预览", "book"],
      ],
      "chat",
    )}`;
}
function drawer() {
  const t = table(),
    s = state(),
    ch = t.chapters[s.chapter];
  const skills = Object.entries(t.skills)
    .map(([k, n], i) =>
      btn(
        "pick:" + i,
        `${k}<b>${t.art === "agency" ? "" : (t.art === "spire" ? "+" : "") + n}</b>`,
        i === s.skill ? "selected" : "",
      ),
    )
    .join("");
  const key = Object.keys(t.skills)[s.skill];
  switch (route.panel) {
    case "help":
      return [
        "关于本次体验",
        `<p>这是独立的 M0 交互样稿。三个团桌使用模拟数据，不登录、不联网、不影响真实角色。</p><p>点骰子进行模拟检定，点状态栏查看角色。主持预览可演练公开发放，所有人名、结果和资料均为示例。</p><p>同一标签页内暂存最近 100 条操作和草稿。请勿输入真实隐私信息。</p>${btn("back", "知道了", "primary wide")}`,
      ];
    case "rolePanel":
      return [
        t.art === "agency" ? "特工档案" : "角色卡",
        `<div class="identity" style="background-image:linear-gradient(90deg,#071414ef,transparent),url(${art(t)})"><b>${t.player}</b><p>${t.job}　/　${t.rule}</p></div><div class="resources">${resources(t)}</div><h3>选择动作</h3><div class="grid">${skills}</div>${btn("roll", `检定 · ${key} ${icon("dice")}`, "primary wide")}`,
      ];
    case "roll":
      return [
        "快捷检定",
        `<small>${t.player}　/　${t.die} · 仅演示交互</small><div class="grid">${skills}</div>${btn("throw", `${icon("dice")} 掷骰 · ${key}`, "primary wide")}`,
      ];
    case "clues":
      return [
        "公开线索",
        Array.from(new Set([-1, ...s.messages.filter((m) => m.type === "clue").map((m) => m.id)]))
          .map((id) => message({ type: "clue", id }, t))
          .join(""),
      ];
    case "paper":
      return [
        "线索详情",
        `<div class="note"><small>HANDOUT　/　公开</small><h2>${route.clue < 0 ? t.paper : t.chapters[route.clue][3]}</h2><p>${route.clue < 0 ? t.clue : t.chapters[route.clue][4]}</p></div>`,
      ];
    case "book":
      return [
        "主持手册 · 模拟身份",
        `<div class="filters">${t.chapters.map(([label], i) => btn("chapter:" + i, `0${i + 1} ${label}`, i === s.chapter ? "selected" : "")).join("")}</div>
      <h3>朗读文本</h3><p>${ch[1]}</p><aside>${icon("lock")} 仅主持可见<p>${ch[2]}</p></aside>
      <h3>线索 · ${ch[3]}</h3><div class="grid">${btn("preview:read", "预览朗读")}${btn("preview:clue", "预览线索")}</div>`,
      ];
    case "preview":
      return [
        "确认公开内容",
        `<small>仅发送到本机模拟桌 · ${t.name}</small><div class="note">${route.kind === "read" ? ch[1] : `<b>${ch[3]}</b><p>${ch[4]}</p>`}</div><div class="grid">${btn("book", "取消")}${btn("publish", "确认公开", "primary")}</div>`,
      ];
  }
}
function show(next) {
  const change = next.page !== route.page || next.id !== route.id || !app.firstChild;
  route = next;
  document.body.dataset.theme =
    route.page === "room" || route.panel === "rolePanel" || route.panel === "roll"
      ? table().art
      : "bell";
  if (change) {
    app.innerHTML = route.page === "room" ? room() : lobby(route.page);
    if (scrollBox()) {
      const el = scrollBox();
      el.scrollTop = state().scroll ?? el.scrollHeight;
      const input = app.querySelector("input");
      input.value = state().draft;
      // Keep the composer anchored between touch-down and click, even when the IME is open.
      input.form.onmousedown = (e) => {
        if (document.activeElement === input && e.target.closest("button")) e.preventDefault();
      };
      input.oninput = () => {
        state().draft = input.value;
        save();
      };
      input.onkeydown = (e) => {
        if (e.key === "Enter" && e.isComposing) e.preventDefault();
      };
      input.form.onsubmit = (e) => {
        e.preventDefault();
        if (!input.value.trim()) return;
        post({ type: "me", text: input.value.trim() });
        state().draft = input.value = "";
        save();
      };
    }
  }
  if (route.panel) {
    if (document.activeElement === app.querySelector("input")) document.activeElement?.blur();
    const [label, body] = drawer();
    const was = sheet.querySelector(":focus")?.dataset.do,
      y = sheet.scrollTop;
    sheet.innerHTML = `<div class="heading"><h2 id="panel">${label}</h2>${btn("back", icon("close"), "", "关闭")}</div>${body}`;
    if (!sheet.open) sheet.showModal();
    if (was?.startsWith("pick:")) {
      sheet.querySelector(`[data-do="${was}"]`)?.focus({ preventScroll: true });
      sheet.scrollTop = y;
    } else sheet.scrollTop = 0;
  } else if (sheet.open) sheet.close();
}
function post(m) {
  state().messages.push(m);
  const el = scrollBox();
  el.insertAdjacentHTML("beforeend", message(m, table()));
  if (state().messages.length > 100) {
    state().messages.shift();
    el.children[4].remove();
  }
  el.scrollTop = el.scrollHeight;
  state().scroll = null;
  save();
}
function roll() {
  const t = table(),
    [skill, n] = Object.entries(t.skills)[state().skill];
  const die = (sides) => 1 + Math.floor(Math.random() * sides);
  if (t.art === "agency")
    return {
      type: "roll",
      skill,
      value: Array.from({ length: 6 }, () => die(4)).join(" · "),
      outcome: "模拟 6D4",
    };
  if (t.art === "spire") {
    const d = die(20);
    return { type: "roll", skill, value: `${d} + ${n}`, outcome: `合计 ${d + n}` };
  }
  const d = die(100);
  const outcome =
    d === 1
      ? "大成功"
      : d === 100 || (n < 50 && d >= 96)
        ? "大失败"
        : d <= n / 5
          ? "极难成功"
          : d <= n / 2
            ? "困难成功"
            : d <= n
              ? "成功"
              : "失败";
  return { type: "roll", skill, value: `${d} / ${n}`, outcome };
}
sheet.oncancel = (e) => {
  e.preventDefault();
  exit();
};
sheet.onclick = (e) => {
  if (e.target === sheet && e.clientY < sheet.getBoundingClientRect().top) exit();
};
document.onclick = (e) => {
  const button = e.target.closest("[data-do]");
  if (!button) return;
  const [action, x] = button.dataset.do.split(":");
  switch (action) {
    case "fullscreen":
      (document.fullscreenElement
        ? document.exitFullscreen()
        : document.documentElement.requestFullscreen()
      ).catch(() => panel("help"));
      break;
    case "back":
      exit();
      break;
    case "home":
    case "role":
    case "tables":
      if (route.page !== action) {
        filter = "全部";
        go({ page: action, id: last });
      }
      break;
    case "filter":
      filter = x;
      app.innerHTML = lobby("tables");
      break;
    case "room":
      last = Number(x);
      go({ page: "room", id: last });
      break;
    case "card":
      go({ ...route, id: Number(x), panel: "rolePanel" });
      break;
    case "latest":
      scrollBox().scrollTop = scrollBox().scrollHeight;
      break;
    case "pick":
      state().skill = Number(x);
      save();
      show(route);
      break;
    case "paper":
      panel("paper", { clue: Number(x) });
      break;
    case "chapter":
      state().chapter = Number(x);
      save();
      show(route);
      break;
    case "preview":
      panel("preview", { kind: x });
      break;
    case "publish":
      post(
        route.kind === "read"
          ? { text: table().chapters[state().chapter][1] }
          : { type: "clue", id: state().chapter },
      );
      exit();
      break;
    case "throw":
      if (route.page !== "room") {
        last = route.id;
        go({ page: "room", id: last }, true);
        post(roll());
      } else {
        post(roll());
        exit();
      }
      break;
    default:
      panel(action);
  }
};
history.replaceState(route, "");
window.onpopstate = (e) => {
  remember();
  show(e.state || { page: "home", id: last });
};
window.addEventListener("pagehide", remember);
function viewport() {
  const v = window.visualViewport;
  if (!v || v.scale !== 1) return;
  const el = scrollBox(),
    end = el && el.scrollHeight - el.clientHeight - el.scrollTop < 10;
  app.style.height = `${v.height}px`;
  app.style.top = `${v.offsetTop}px`;
  if (end) el.scrollTop = el.scrollHeight;
}
window.visualViewport?.addEventListener("resize", viewport);
window.visualViewport?.addEventListener("scroll", viewport);
viewport();
show(route);
