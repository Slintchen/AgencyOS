"""A frozen three-chapter source shared by two independent CoC7 tables."""
START = "11cbf2ca-8680-48ad-91b9-73d4ae90d060"
LETTER = "8c3748db-ba03-48cc-a60a-66020cdc9a59"
WELL = "2386798e-ed91-43ee-97c1-8a60f4fd13af"
GUARD = "d48bd01f-761a-437b-b305-841fe1e7480a"
PILOT = "419389ee-5b89-4f48-9288-314bebe02390"
KEY = "82ea0fe2-1cc1-49ed-8927-2f77c0dc869f"
PAIR = "2bc10237-d434-47e8-a144-103c7873b8c2"
TABLE = "9104cd7b-16bd-4709-bfb5-160da03e9d1c"
NOTICE = "46c726fb-5b58-4cf9-ba54-1d20115dcad8"
GUARD_NAME = "看守严灯"
HANDOUTS = {
    KEY: ("铜钥匙", "【SOLO-73】第三枚齿是活的，向左扳才开锁。"),
    PAIR: ("双人值班条", "【PAIR-26】两处手印相隔一刻钟。"),
    TABLE: ("停航旗语", "【ALL-58】两面白旗示意今夜停航。"),
}


def project():
    assets = [
        (GUARD, "人物", GUARD_NAME, "【KP-GUARD】他剪断了警铃的绳子。"),
        (PILOT, "人物", "引航员方岑", "【KP-PILOT】她知道假海图的来历。"),
        *((rid, "线索", *text) for rid, text in HANDOUTS.items()),
        (NOTICE, "线索", "渡口告示", "【NOTICE】夜间过渡请自备灯火。"),
    ]

    def chapter(cid, title, description, line, note, cue, branches):
        blocks = [
            {"kind": "公开描述", "text": description},
            {"kind": "主持笔记", "text": "【KP-NOTE】" + note},
            {"kind": "人物对白", "text": line},
            {"kind": "演出提示", "text": "【KP-CUE】" + cue},
        ]
        for label, target in branches:
            blocks.append({"kind": "分支选择", "text": label, "target": target})
        return {
            "id": cid, "title": title,
            "blocks": [{"id": f"{cid}-{i}", **block} for i, block in enumerate(blocks)],
            "resources": [GUARD, PILOT, KEY, PAIR, TABLE, NOTICE] if cid != WELL else [GUARD],
            **({"publicResources": [NOTICE]} if cid == START else {}),
        }

    return {
        "title": "逆潮值夜簿·KP-TITLE",
        "outline": "【KP-OUTLINE】查清每夜倒流的潮水。",
        "appendix": "【KP-APPENDIX】暗号是第七声短哨。",
        "library": [{"id": rid, "kind": kind, "name": name, "detail": detail}
                    for rid, kind, name, detail in assets],
        "chapters": [
            chapter(START, "牢房醒来", "铁窗外有一只纸船逆水而行。你手里攥着一封湿信，脚边传来水声。",
                    "“别踩水，那不是倒影。”", "信封的夹层里藏有证词。", "用指节轻叩桌沿。",
                    [("拆开蜡封", LETTER), ("沿水声下行", WELL)]),
            chapter(LETTER, "灯塔来信", "信纸上浮出一枚倒置的邮戳。",
                    "“字要对着灯看。”", "寄信人从未离港。", "压低声音。",
                    [("顺着锈迹前行", WELL), ("折返来处", START)]),
            chapter(WELL, "潮汐井", "井沿的苔痕比昨夜高了一寸。",
                    "“听，潮声在墙里。”", "墙后藏有另一条水道。", "停顿三拍。",
                    [("回去核对邮戳", LETTER), ("回到起点", START)]),
        ],
    }


def public_text(chapter):
    # Neither title, target IDs nor resource descriptions belong in the spoken message.
    return "\n\n".join(b["text"] for b in chapter["blocks"]
                       if b["kind"] in ("公开描述", "人物对白", "分支选择"))


def check_release(edition, expected):
    assert (edition["module"], edition["revision"]) == ("coc7", 1)
    for key in ("title", "outline", "appendix", "library"):
        assert edition[key] == expected[key], key
    assert len(edition["chapters"]) == len(expected["chapters"])
    for actual, original in zip(edition["chapters"], expected["chapters"]):
        for key in ("id", "title", "blocks", "resources"):
            assert actual[key] == original[key], (original["title"], key)
        assert actual.get("publicResources", []) == original.get("publicResources", [])
        assert actual["text"] == public_text(original)
