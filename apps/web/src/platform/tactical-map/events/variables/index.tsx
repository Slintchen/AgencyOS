import { useEffect, useRef, useState, type ReactNode } from "react";
import { Plus, Trash2, X } from "lucide-react";
import {
  newId,
  variableKey,
  variableRef,
  type Book,
  type Editor,
  type Selection,
  type ValueType,
  type Variable,
} from "../types";
import { editVariable, variableLimit, variableUsages } from "./definitions";
import { ValueInput, variableGroups } from "./inputs";
import {
  builtins,
  defaultValue,
  formatOffset,
  formatOffsetTime,
  parseOffset,
  typeLabels,
} from "./model";
import "./variables.css";

export { VariableSelect, ValueInput } from "./inputs";

const keyOf = (v: Variable) => variableKey(variableRef(v));

type FormProps = {
  book: Book;
  commit: (next: Book, selected: string, message: string) => void;
  children: ReactNode;
};

function BuiltinForm({
  builtin,
  book,
  commit,
  children,
}: FormProps & { builtin: (typeof builtins)[number] }) {
  const [text, setText] = useState(formatOffset(book.utcOffsetMinutes));
  const [now] = useState(Date.now);
  const offset = parseOffset(text);
  const clock = builtin.variable === "current_time";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!clock || offset === undefined) return;
        commit({ ...book, utcOffsetMinutes: offset }, builtin.variable, "UTC 偏移已保存");
        setText(formatOffset(offset));
      }}
    >
      <h3 tabIndex={-1}>
        {builtin.name} · {builtin.variable}
      </h3>
      <p>
        {typeLabels[builtin.type]} · {builtin.type} · 内置只读。
        {clock
          ? "当前时间按工程的 UTC 偏移生成，可用作条件比较。"
          : "试跑时读取当前回合数，可用作条件比较。"}
      </p>
      {clock && (
        <>
          <label>
            UTC 偏移（小时）
            <input
              required
              value={text}
              aria-invalid={offset === undefined}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <p>输入 −14 到 +14 之间的小时数，例如 +8、-3.5 或 +05:45，精确到分钟。</p>
          {offset === undefined ? (
            <span role="alert">请输入有效的 UTC 偏移。</span>
          ) : (
            <p>格式示例：{formatOffsetTime(now, offset)}</p>
          )}
        </>
      )}
      {children}
      {clock && (
        <div className="ev-var-actions">
          <button type="submit" disabled={offset === undefined}>
            保存偏移
          </button>
        </div>
      )}
    </form>
  );
}

function DefinitionForm({
  original,
  book,
  project,
  commit,
  children,
  locked,
}: FormProps & {
  original?: Variable;
  project: Editor["project"];
  locked: boolean;
}) {
  const [name, setName] = useState(original?.name ?? "");
  const [type, setType] = useState<ValueType>(original?.type ?? "boolean");
  const [initialValue, setValue] = useState(original?.initialValue ?? false);
  const [scene, setScene] = useState(original ? original.scene : project.active);
  const [error, setError] = useState("");
  function save(remove: boolean) {
    if (remove && !confirm(`删除变量“${original?.name}”？`)) return;
    try {
      const fields = { id: original?.id ?? newId(), name: name.trim(), type, initialValue };
      const variable: Variable =
        scene === undefined ? { ...fields, scope: "global" } : { ...fields, scope: "scene", scene };
      const next = editVariable(book, original, remove ? null : variable);
      setError("");
      setName(fields.name);
      commit(next, remove ? "" : keyOf(variable), remove ? "已删除变量" : "变量已保存");
    } catch (error) {
      setError(error instanceof Error ? error.message : "保存失败");
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save(false);
      }}
    >
      <h3 tabIndex={-1}>{original ? "编辑变量" : "新建变量"}</h3>
      <label>
        变量名称
        <input
          required
          maxLength={80}
          value={name}
          placeholder="例如：机关已打开"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <div className="ev-var-pair">
        <label>
          范围
          <select
            disabled={locked}
            value={scene ?? ""}
            onChange={(e) => setScene(e.target.value || undefined)}
          >
            <option value={project.active}>地图变量</option>
            <option value="">全局变量</option>
            {project.rooms
              .filter((r) => r.id !== project.active)
              .map((r) => (
                <option key={r.id} value={r.id}>
                  地图 · {r.history.scene.name}
                </option>
              ))}
            {scene !== undefined && !project.rooms.some((r) => r.id === scene) && (
              <option value={scene} disabled>
                场景缺失 · {scene}
              </option>
            )}
          </select>
        </label>
        <label>
          类型
          <select
            disabled={locked}
            value={type}
            onChange={(e) => {
              const next = e.target.value as ValueType;
              setType(next);
              setValue(defaultValue(next));
            }}
          >
            {Object.entries(typeLabels).map(([id, label]) => (
              <option key={id} value={id}>
                {label} · {id}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        初始值
        <ValueInput key={type} type={type} value={initialValue} onChange={setValue} />
      </label>
      <p>
        地图变量属于指定场景，全局变量由所有场景共享。每次试跑从初始值开始。
        {locked && "请先解除引用，再更改范围、类型或删除。"}
      </p>
      {children}
      {error && <span role="alert">{error}</span>}
      <div className="ev-var-actions">
        {original && (
          <button
            type="button"
            className="ev-var-delete"
            disabled={locked}
            onClick={() => save(true)}
          >
            <Trash2 />
            删除
          </button>
        )}
        <button type="submit">{original ? "保存修改" : "创建变量"}</button>
      </div>
    </form>
  );
}

export function Variables({ editor, close }: { editor: Editor; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dirty = useRef(false);
  const { book, project } = editor;
  const groups = variableGroups(editor);
  const first = groups[0].variables[0] ?? groups[1].variables[0];
  const [key, setKey] = useState(() => (first ? keyOf(first) : ""));
  const [status, setStatus] = useState("");
  const original = book.variables.find((v) => keyOf(v) === key);
  const builtin = builtins.find((b) => b.variable === key);
  const ref = original ? variableRef(original) : builtin;
  const usages = ref ? variableUsages(book.events, ref) : [];
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  useEffect(() => {
    const node = dialog.current!;
    node.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
    node.querySelector<HTMLElement>(key ? ".ev-var-detail h3" : ".ev-var-detail input")?.focus();
  }, [key]);

  function discard() {
    return !dirty.current || confirm("尚有未保存的变量修改，放弃这些修改吗？");
  }
  function select(next: string) {
    if (key === next) {
      dialog.current?.querySelector<HTMLInputElement>(".ev-var-detail input")?.focus();
      return;
    }
    if (!discard()) return;
    dirty.current = false;
    setStatus("");
    setKey(next);
  }
  function commit(next: Book, selected: string, message: string) {
    if (book.variables !== next.variables || book.utcOffsetMinutes !== next.utcOffsetMinutes) {
      editor.change(next);
    }
    dirty.current = false;
    setKey(selected);
    setStatus(message);
  }
  function locate(selection: Selection) {
    if (!discard()) return;
    dialog.current?.close();
    editor.select(selection, true);
  }
  const references = usages.length > 0 && (
    <>
      <span>使用它的节点 · {usages.length}</span>
      <div className="ev-var-links">
        {usages.map(({ label, eventId, stepId }) => (
          <button
            key={`${eventId}/${stepId ?? ""}`}
            type="button"
            title={label}
            onClick={() => locate({ eventId, stepId })}
          >
            <span>{label}</span>
          </button>
        ))}
      </div>
    </>
  );
  return (
    <dialog
      ref={dialog}
      className="ev-variables"
      aria-label="变量编辑"
      onClose={close}
      onCancel={(e) => {
        if (!discard()) e.preventDefault();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="ev-var-heading">
        <h2>变量编辑</h2>
        <span role="status">{status}</span>
        <button
          type="button"
          aria-label="关闭变量编辑"
          onClick={() => {
            if (discard()) dialog.current?.close();
          }}
        >
          <X />
        </button>
      </div>
      <div className="ev-var-layout">
        <div className="ev-var-list" role="group" aria-label="变量列表">
          <button
            type="button"
            className="ev-var-new"
            disabled={book.variables.length >= variableLimit}
            onClick={() => select("")}
          >
            <Plus />
            {book.variables.length >= variableLimit ? "已达 256 个变量" : "新建变量"}
          </button>
          {groups.map(({ label, scene, variables }) => (
            <div key={scene === undefined ? "global" : `scene/${scene}`}>
              <h3 title={label}>{label}</h3>
              {variables.map((v) => (
                <button
                  type="button"
                  key={keyOf(v)}
                  aria-current={keyOf(v) === key}
                  title={`${v.name} · ${typeLabels[v.type]} · ${v.initialValue}`}
                  onClick={() => select(keyOf(v))}
                >
                  <span>{v.name}</span>
                  <span>{String(v.initialValue)}</span>
                </button>
              ))}
            </div>
          ))}
          <h3>内置变量 · 只读</h3>
          {builtins.map((b) => (
            <button
              type="button"
              key={b.variable}
              aria-current={key === b.variable}
              onClick={() => select(b.variable)}
            >
              <span>{b.name}</span>
              <span>
                {b.variable === "current_time"
                  ? `UTC${formatOffset(book.utcOffsetMinutes)}`
                  : b.variable}
              </span>
            </button>
          ))}
        </div>
        <div
          key={key}
          className="ev-var-detail"
          onChange={() => {
            dirty.current = true;
            setStatus("");
          }}
        >
          {builtin ? (
            <BuiltinForm builtin={builtin} book={book} commit={commit}>
              {references}
            </BuiltinForm>
          ) : (
            <DefinitionForm
              original={original}
              project={project}
              book={book}
              commit={commit}
              locked={usages.length > 0}
            >
              {references}
            </DefinitionForm>
          )}
        </div>
      </div>
    </dialog>
  );
}
