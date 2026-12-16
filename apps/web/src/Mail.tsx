import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { Mail, Send, RefreshCw, ArrowLeft, ArrowRight, PenLine, Reply } from "lucide-react";
import { api, post, patch, dateTime } from "./api";
import { useEmployee } from "./Company";
import { Empty } from "./agency/Empty";
import { clearDraft, useDraftBusy, useDraftRef, useDraftScope, useDraftState } from "./drafts";
import { DraftNotice, Modal, Notice } from "./ui";
import { onNotification } from "./Notifications";

type Contact = { id: string; displayName: string; role: "player" | "gm" };
type Letter = {
  id: string;
  sender: Contact;
  recipients: Contact[];
  audience: "selected" | "all";
  subject: string;
  body?: string;
  createdAt: string;
  isRead: boolean;
};
type Mailbox = { items: Letter[]; total: number; unreadCount: number };
export function InternalMail() {
  const { user } = useEmployee();
  const [searchParams] = useSearchParams();
  const requestedMail = searchParams.get("mail") ?? "";
  const [box, setBox] = useState<"inbox" | "sent">("inbox");
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [list, setList] = useState<Mailbox | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [selected, setSelected] = useState("");
  const [detail, setDetail] = useState<Letter | null>(null);
  const [detailError, setDetailError] = useState("");
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactsError, setContactsError] = useState("");
  const [compose, setCompose] = useState<ComposeTarget | null>(null);
  useEffect(() => {
    if (!requestedMail) return;
    setBox("inbox");
    setOffset(0);
    setSelected(requestedMail);
  }, [requestedMail]);
  useEffect(() => {
    let live = true;
    api<Contact[]>("/mail/contacts")
      .then((v) => {
        if (live) {
          setContacts(v);
          setContactsError("");
        }
      })
      .catch((e) => {
        if (live) setContactsError(e.message);
      });
    return () => {
      live = false;
    };
  }, [refresh]);
  useEffect(() => {
    let live = true;
    setError("");
    api<Mailbox>(`/mail?box=${box}&offset=${offset}&limit=20`)
      .then((v) => {
        if (live) setList(v);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [box, offset, refresh]);
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") setRefresh((n) => n + 1);
    }, 30000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => onNotification("mail", () => setRefresh((n) => n + 1)), []);
  useEffect(() => {
    setDetail(null);
    setDetailError("");
    if (!selected) return;
    let live = true;
    (box === "inbox"
      ? patch<Letter>(`/mail/${selected}/read`, {})
      : api<Letter>(`/mail/${selected}`)
    )
      .then((v) => {
        if (live) {
          setDetail(v);
          setRefresh((n) => n + 1);
        }
      })
      .catch((e) => {
        if (live) setDetailError(e.message);
      });
    return () => {
      live = false;
    };
  }, [selected, box]);
  function switchBox(next: "inbox" | "sent") {
    setBox(next);
    setOffset(0);
    setSelected("");
    setList(null);
  }
  return (
    <>
      <div className="mail-heading">
        <div>
          <span className="eyebrow">机构内部通讯</span>
          <h1>内部邮件</h1>
          <p className="muted">保持联系，让每一份工作得到妥善传达。</p>
        </div>
        <button
          className="button primary"
          onClick={() => setCompose({ name: "mail:new", to: "", title: "" })}
        >
          <PenLine size={18} />
          撰写邮件
        </button>
      </div>
      {success && <Notice kind="success">{success}</Notice>}
      {error && <Notice>{error}</Notice>}
      <div className="mail-toolbar">
        <div role="group" aria-label="邮件文件夹">
          <button
            className={`button ${box === "inbox" ? "primary" : "secondary"}`}
            onClick={() => switchBox("inbox")}
          >
            <Mail size={16} />
            收件箱{list && <span> · {list.unreadCount} 未读</span>}
          </button>
          <button
            className={`button ${box === "sent" ? "primary" : "secondary"}`}
            onClick={() => switchBox("sent")}
          >
            <Send size={16} />
            已发送
          </button>
        </div>
        <button className="button secondary small" onClick={() => setRefresh((n) => n + 1)}>
          <RefreshCw size={15} />
          刷新
        </button>
      </div>
      <div className="mail-layout">
        <section
          className="mail-list panel"
          aria-label={box === "inbox" ? "收件列表" : "已发送列表"}
        >
          <div className="mail-list-title">
            <b>{box === "inbox" ? "收到的信件" : "寄出的信件"}</b>
            <span>{list?.total ?? 0} 封</span>
          </div>
          {!list && !error ? (
            <p className="mail-padding" role="status">
              正在整理信件…
            </p>
          ) : list?.items.length ? (
            list.items.map((m) => (
              <button
                key={m.id}
                className={`mail-row ${selected === m.id ? "selected" : ""} ${box === "inbox" && !m.isRead ? "unread" : ""}`}
                onClick={() => setSelected(m.id)}
              >
                <span className="mail-row-top">
                  <b>
                    {box === "inbox"
                      ? m.sender.displayName
                      : m.audience === "all"
                        ? "全体员工"
                        : m.recipients.map((r) => r.displayName).join("、")}
                  </b>
                  <small>{dateTime(m.createdAt)}</small>
                </span>
                <span>
                  {box === "inbox" && !m.isRead && <i className="mail-unread-dot" />}
                  {m.subject}
                </span>
                {m.audience === "all" && (
                  <small className="mail-broadcast">管理层 · 全员邮件</small>
                )}
              </button>
            ))
          ) : (
            <Empty title={box === "inbox" ? "暂无来信" : "尚未寄出信件"}>
              您的通信记录将在此归档。
            </Empty>
          )}
          {!!list?.total && (
            <div className="mail-pagination">
              <button
                className="icon-button"
                aria-label="上一页邮件"
                disabled={offset === 0}
                onClick={() => {
                  setOffset((n) => Math.max(0, n - 20));
                  setSelected("");
                }}
              >
                <ArrowLeft size={16} />
              </button>
              <span>
                {Math.floor(offset / 20) + 1} / {Math.ceil(list.total / 20)}
              </span>
              <button
                className="icon-button"
                aria-label="下一页邮件"
                disabled={offset + 20 >= list.total}
                onClick={() => {
                  setOffset((n) => n + 20);
                  setSelected("");
                }}
              >
                <ArrowRight size={16} />
              </button>
            </div>
          )}
        </section>
        <section className="panel mail-detail" aria-label="邮件正文">
          {detailError ? (
            <Notice>{detailError}</Notice>
          ) : detail ? (
            <>
              <span className="eyebrow">
                {detail.audience === "all" ? "管理层通函" : "内部便笺"}
              </span>
              <h2>{detail.subject}</h2>
              <dl>
                <div>
                  <dt>发件人</dt>
                  <dd>
                    {detail.sender.displayName}
                    {detail.sender.role === "gm" ? " · 总经理" : ""}
                  </dd>
                </div>
                <div>
                  <dt>收件人</dt>
                  <dd>
                    {detail.audience === "all"
                      ? `全体员工（${detail.recipients.length} 人）`
                      : detail.recipients.map((r) => r.displayName).join("、")}
                  </dd>
                </div>
                <div>
                  <dt>发送时间</dt>
                  <dd>{dateTime(detail.createdAt)}</dd>
                </div>
              </dl>
              <div className="mail-body">{detail.body}</div>
              {detail.sender.id !== user?.id && (
                <button
                  className="button secondary"
                  onClick={() =>
                    setCompose({
                      name: `mail:reply:${detail.id}`,
                      to: detail.sender.id,
                      title: detail.subject.startsWith("回复：")
                        ? detail.subject
                        : `回复：${detail.subject}`.slice(0, 160),
                    })
                  }
                >
                  <Reply size={16} />
                  回复发件人
                </button>
              )}
            </>
          ) : (
            <Empty title={selected ? "正在打开信件…" : "请选择一封信件"}>
              内部邮件仅限发件人与收件人阅读。
            </Empty>
          )}
        </section>
      </div>
      {compose && (
        <ComposeMail
          {...compose}
          contacts={contacts}
          contactsError={contactsError}
          onClose={() => setCompose(null)}
          onSent={(all) => {
            setCompose(null);
            setSuccess(all ? "全员邮件已发送。" : "邮件已发送。");
            switchBox("sent");
            setRefresh((n) => n + 1);
          }}
        />
      )}
    </>
  );
}

type ComposeTarget = { name: string; to: string; title: string };
function ComposeMail({
  name,
  to,
  title,
  contacts,
  contactsError,
  onClose,
  onSent,
}: ComposeTarget & {
  contacts: Contact[];
  contactsError: string;
  onClose: () => void;
  onSent: (all: boolean) => void;
}) {
  const { user } = useEmployee();
  const gm = user?.role === "gm";
  const scope = useDraftScope(name);
  const [recipient, setRecipient] = useDraftState(scope, "recipient", to);
  const [all, setAll] = useDraftState(scope, "all", false);
  const [subject, setSubject] = useDraftState(scope, "subject", title);
  const [body, setBody] = useDraftState(scope, "body", "");
  const operation = useDraftRef(scope, "operation", { id: "", content: "" });
  const [sendError, setSendError] = useState("");
  const [busy, setBusy] = useDraftBusy(scope);
  async function send(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setSendError("");
    const payload = {
      audience: all ? "all" : "selected",
      recipientIds: all ? [] : [recipient],
      subject,
      body,
    };
    const content = JSON.stringify(payload);
    if (content !== operation.current.content)
      operation.current = { id: crypto.randomUUID(), content };
    try {
      await post("/mail", { ...payload, operationId: operation.current.id });
      clearDraft(scope);
      onSent(all);
    } catch (e) {
      setSendError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="撰写内部邮件"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form className="mail-compose" onSubmit={send}>
        <DraftNotice scope={scope} locked={busy} />
        <fieldset disabled={busy}>
          {gm && (
            <label className="mail-check">
              <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
              发送给本公司全体员工
            </label>
          )}
          {all ? (
            <Notice kind="info">
              仅投递给发送时已入职的本公司员工。后来加入的人不会收到这封邮件。
            </Notice>
          ) : (
            <label>
              收件人
              <select required value={recipient} onChange={(e) => setRecipient(e.target.value)}>
                <option value="">选择本公司同事</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.displayName}
                    {c.role === "gm" ? " · 总经理" : ""}
                    {c.id === user?.id ? "（自己）" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          {contactsError && <Notice>{contactsError} 可关闭后点击刷新重试。</Notice>}
          <label>
            主题
            <input
              required
              maxLength={160}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </label>
          <label>
            正文
            <textarea
              required
              rows={10}
              maxLength={20000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="请清晰传达您的工作事项。"
            />
          </label>
        </fieldset>
        {sendError && <Notice>{sendError}</Notice>}
        <div className="form-actions">
          <button type="button" className="button secondary" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button className="button primary" disabled={busy || (!all && !recipient)}>
            <Send size={16} />
            {busy ? "正在投递…" : all ? "发送全员邮件" : "发送邮件"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
