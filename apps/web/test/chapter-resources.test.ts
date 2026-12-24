import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChapterContent, chapterView } from "../src/platform/chapter-resources";

const clue = { id: "key", kind: "线索", name: "铜钥匙", detail: "刻着数字 7。" };
const chapter = { id: "cell", title: "牢房", text: "月光照进铁窗。" };
const guard = { id: "npc", kind: "人物", name: "看守", detail: "收了贿赂。" };
const map = { id: "dungeon", kind: "地图", name: "地牢", detail: "有两层。" };
const progress = {
  version: 4,
  chapter: { ...chapter, resources: [map, clue] },
  release: {
    chapters: [
      { id: "next", title: "门外", hostNotes: "下一章笔记", resources: ["npc", "trap"] },
      {
        ...chapter,
        hostNotes: "等玩家交谈后触发。",
        resources: ["dungeon", "npc", "key"],
        publicResources: ["dungeon", "key"],
      },
    ],
    library: [
      guard,
      { ...map, setup: { scenes: [{}, {}], events: ["暗门事件"], slots: [{}, {}] } },
      { ...clue, id: "trap", name: "下一章陷阱" },
      clue,
    ],
  },
};

test("玩家视图只保留服务端当前章节的公开文字和资源字段，不读取主持发布版", () => {
  const view = chapterView(
    {
      version: 4,
      chapter: {
        ...chapter,
        hostNotes: "秘密",
        resources: [{ ...clue, setup: { events: ["秘密"] }, requires: ["秘密"], image: "秘密" }],
      },
      get release() {
        throw new Error("玩家无需读取私有发布版");
      },
    },
    false,
  );
  assert.deepEqual(view, { ...chapter, resources: [clue] });
});

test("主持按当前章编号区分公开与秘密，保留切章所需目录但不缓存整个发布版", () => {
  const view = chapterView(progress, true);
  assert.deepEqual(view.resources, [map, clue]);
  assert.deepEqual(view.host, {
    notes: "等玩家交谈后触发。",
    secrets: [guard],
    maps: [{ id: "dungeon", name: "地牢", scenes: 2, events: 1, slots: 2 }],
    version: 4,
    chapters: [
      { id: "next", title: "门外" },
      { id: "cell", title: "牢房" },
    ],
  });
});

test("玩家只看到本章正文和公开资源，即使传入主持响应也不挂载秘密或地图操作", () => {
  const html = renderToStaticMarkup(
    createElement(ChapterContent, { current: chapterView(progress, false), status: "active" }),
  );
  assert.match(html, /月光照进铁窗。/);
  assert.match(html, /地牢/);
  assert.match(html, /铜钥匙/);
  assert.match(html, /刻着数字 7。/);
  assert.doesNotMatch(html, /主持|看守|贿赂|下一章|交谈|暗门|沙盘|事件|<select/);
});

test("切章后的本桌固定版本仍为发布时的标题与修订号，只有主持可见", () => {
  const data = {
    ...progress,
    release: { ...progress.release, title: "密室旧稿", revision: 1 },
  };
  const render = (host: boolean) =>
    renderToStaticMarkup(
      createElement(ChapterContent, { current: chapterView(data, host), status: "active" }),
    );
  assert.match(render(true), /仅主持可见.*本桌固定版本：密室旧稿 · r1/s);
  assert.doesNotMatch(render(false), /固定版本|密室旧稿|r1/);
});

test("招募中主持能区分可见线索、私有笔记与秘密，并看到地图需要的玩家角色和手动入口", () => {
  const html = renderToStaticMarkup(
    createElement(ChapterContent, {
      current: chapterView(progress, true),
      status: "recruiting",
      openMap: () => {},
    }),
  );
  assert.match(html, /玩家可见.*铜钥匙.*仅主持可见.*等玩家交谈后触发。.*看守.*收了贿赂。/s);
  assert.match(html, /地牢.*2 个场景.*1 个事件.*2 张.*角色卡/s);
  assert.match(html, /招募.*发布地图与事件.*当前章节.*切换侧栏/);
  assert.match(html, /<button.*打开地图侧栏/);
  assert.doesNotMatch(html, /下一章|暗门|<select/);
});

test("缺少载入能力时不展示地图入口，保留本章地图信息和原因", () => {
  const html = renderToStaticMarkup(
    createElement(ChapterContent, { current: chapterView(progress, true), status: "recruiting" }),
  );
  assert.match(html, /地牢.*当前环境不支持/s);
  assert.doesNotMatch(html, /打开地图侧栏|发布地图与事件/);
});

test("只有进行中的主持能选择其他章节，切换前说明公开范围且不暴露其他章节内容", () => {
  function render(host: boolean, status: "recruiting" | "active" | "ended") {
    return renderToStaticMarkup(
      createElement(ChapterContent, {
        current: chapterView(progress, host),
        status,
        change: () => {},
        openMap: () => {},
      }),
    );
  }
  const html = render(true, "active");
  assert.match(html, /<select.*name="chapterId".*value="next".*门外.*切换章节/s);
  assert.match(html, /玩家将看到.*公开资源/);
  assert.match(html, /不会替换.*地图/);
  assert.doesNotMatch(html, /下一章|value="cell"|发布地图与事件|打开地图侧栏/);
  for (const other of [
    render(false, "active"),
    render(true, "ended"),
    render(true, "recruiting"),
  ]) {
    assert.doesNotMatch(other, /<select|门外/);
  }
});

test("旧版章节只展示正文与笔记，主持权限移交后的响应立即降级到玩家视图", () => {
  const old = {
    version: 0,
    chapter,
    release: { chapters: [{ ...chapter, hostNotes: "主持专属" }] },
  };
  const view = chapterView(old, true);
  assert.equal(view.host?.notes, "主持专属");
  assert.deepEqual(view.host?.secrets, []);
  assert.deepEqual(view.host?.maps, []);
  assert.deepEqual(chapterView({ chapter, version: 0 }, true), { ...chapter, resources: [] });
  assert.throws(() => chapterView({ chapter: { ...chapter, resources: [null] } }, false));
});
